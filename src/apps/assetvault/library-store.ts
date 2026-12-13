/**
 * 本地索引与业务动作。
 *
 * 源应用里这一层是 `LibraryController`（ChangeNotifier）+ SQLite 仓储。移植版：
 *
 * - `runQuery` 复刻 `AssetRepository.query` 的过滤、排序、分页语义；
 * - 所有写动作与 `LibraryController` 同名同义（`trashAssets`、`moveProject`…）；
 * - `subscribe` / `getSnapshot` 适配 React 的 `useSyncExternalStore`；
 * - **桌面宿主里索引落盘到 `<root>/assetvault-library.json`**（Rust 原子写，
 *   见 `tauri-bridge.loadLibrary/saveLibrary`），变更 250ms 防抖后写一次；
 *   普通浏览器里退回 localStorage（键 `forui.assetvault.library.v1`）；
 * - 打开库时若磁盘上已有索引，则**一次性**把旧 localStorage 迁移过去并清空它；
 * - 导入、回收站、彻底删除在桌面宿主里是真实文件操作（spec B/D）。
 */

import * as React from "react";

import { LEGACY_DEFAULT_LIBRARY_ROOT, resolveHostLibraryRoot } from "./install-root";
import { createMockLibrary } from "./mock-data";
import {
  bridgeAvailable,
  defaultLibraryRoot,
  deleteDuplicates,
  deletePaths,
  exportLibrary,
  findDuplicates,
  importLibrary,
  importPaths as bridgeImportPaths,
  loadLibrary,
  movePath,
  readFileMetadata,
  rebuildThumbnails as bridgeRebuildThumbnails,
  saveLibrary,
  trashPaths,
  type DuplicateGroup,
  type ImportProgress,
  type LibraryExportReport,
  type LibraryImportReport,
  type ThumbRebuildReport,
} from "./tauri-bridge";
import { clearThumbnailCache } from "./use-thumbnail";
import {
  matchesSearch,
  normalizeTags,
  RECENT_WINDOW_MS,
  type Asset,
  type AssetPage,
  type AssetQuery,
  type AssetRole,
  type ImportFailure,
  type ImportRequest,
  type ImportResult,
  type LibrarySettings,
  type LibrarySnapshot,
  type LibraryViewState,
  type LoadState,
  type Project,
  type ProjectNode,
  type ScanProgress,
  type ThumbnailRef,
  type TrashOptions,
} from "./types";

const STORAGE_KEY = "forui.assetvault.library.v1";
const STORAGE_VERSION = 1;
const PAGE_SIZE = 200;
/** 变更合并窗口：连续操作只写一次盘。 */
const SAVE_DEBOUNCE_MS = 250;

/**
 * 路径是否落在 `<root>\trash\` 之下（即回收站真移动的副本）。
 *
 * 清空回收站 / 彻底删除只允许删这些副本：外部原路径（导入时的源文件）绝不删。
 * Windows 路径不区分大小写，统一反斜杠 + 小写后比较。
 */
function isInsideTrash(root: string, path: string): boolean {
  const normalize = (value: string) =>
    value
      .replace(/\//g, "\\")
      .replace(/\\+/g, "\\")
      .replace(/\\$/, "")
      .toLowerCase();
  const base = normalize(`${root.replace(/[\\/]+$/, "")}\\trash`);
  const target = normalize(path);
  return target === base || target.startsWith(`${base}\\`);
}

/* ------------------------------------------------------------------ */
/* 初始状态                                                            */
/* ------------------------------------------------------------------ */

const EMPTY_SCAN: ScanProgress = {
  running: false,
  scanned: 0,
  found: 0,
  imported: 0,
  skipped: 0,
  currentPath: null,
  error: null,
};

/**
 * oot 的哨兵空值：库里没存过根就保持空，hydrateFromHost 才知道要按
 * 「安装盘默认根」新建（见 install-root.ts），而不是把旧默认值当成用户选择。
 */
const DEFAULT_SETTINGS: LibrarySettings = {
  root: "",
  ignoreRules: [".git", "node_modules", "*.tmp"],
  thumbnailSize: 512,
  watchFolders: true,
  importMode: "reference",
  lastView: null,
  trashOptions: null,
};

interface PersistedLibrary {
  version: number;
  settings: LibrarySettings;
  projects: Project[];
  assets: Asset[];
  thumbnails: Record<string, ThumbnailRef>;
  lastIndexedAt: number | null;
  revision: number;
}

function emptySnapshot(): LibrarySnapshot {
  return {
    status: "idle",
    error: null,
    settings: DEFAULT_SETTINGS,
    projects: [],
    assets: [],
    thumbnails: {},
    scan: EMPTY_SCAN,
    lastIndexedAt: null,
    revision: 0,
    persistError: null,
    lastSavedAt: null,
  };
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/* ------------------------------------------------------------------ */
/* 纯函数：查询与派生                                                   */
/* ------------------------------------------------------------------ */

/** 某项目及其全部子孙项目 id（源 `ProjectRepository.descendantIds`）。 */
export function collectProjectIds(
  projects: readonly Project[],
  rootId: string,
): string[] {
  const childrenOf = new Map<string | null, Project[]>();
  for (const project of projects) {
    const bucket = childrenOf.get(project.parentId) ?? [];
    bucket.push(project);
    childrenOf.set(project.parentId, bucket);
  }
  const result: string[] = [];
  const walk = (id: string) => {
    result.push(id);
    for (const child of childrenOf.get(id) ?? []) walk(child.id);
  };
  walk(rootId);
  return result;
}

/** 项目树（源 `ProjectRepository.tree`）：置顶优先、再按 sortOrder、再按名称。 */
export function buildProjectTree(projects: readonly Project[]): ProjectNode[] {
  const active = projects.filter((project) => !project.isDeleted);
  const byParent = new Map<string | null, Project[]>();
  for (const project of active) {
    const bucket = byParent.get(project.parentId) ?? [];
    bucket.push(project);
    byParent.set(project.parentId, bucket);
  }
  const sortProjects = (items: Project[]): Project[] =>
    [...items].sort((left, right) => {
      if (left.isPinned !== right.isPinned) return left.isPinned ? -1 : 1;
      if (left.sortOrder !== right.sortOrder) {
        return left.sortOrder - right.sortOrder;
      }
      return left.name.localeCompare(right.name, "zh-Hans-CN");
    });
  const walk = (parentId: string | null, depth: number): ProjectNode[] =>
    sortProjects(byParent.get(parentId) ?? []).map((project) => ({
      project,
      depth,
      children: walk(project.id, depth + 1),
    }));
  return walk(null, 0);
}

/** 树 → 扁平列表，带缩进深度，供列表渲染。 */
export function flattenTree(
  nodes: readonly ProjectNode[],
  expanded: ReadonlySet<string>,
): ProjectNode[] {
  const result: ProjectNode[] = [];
  const walk = (items: readonly ProjectNode[]) => {
    for (const node of items) {
      result.push(node);
      if (node.children.length > 0 && expanded.has(node.project.id)) {
        walk(node.children);
      }
    }
  };
  walk(nodes);
  return result;
}

/** 项目层级深度（根为 0），用于「层级过深」提示。 */
export function projectDepth(
  projects: readonly Project[],
  projectId: string,
): number {
  let depth = 0;
  let cursor = projects.find((project) => project.id === projectId);
  while (cursor?.parentId) {
    depth += 1;
    const parentId: string = cursor.parentId;
    cursor = projects.find((project) => project.id === parentId);
    if (depth > 64) break;
  }
  return depth;
}

/** 目标位置是否等于自身或自身的子孙（移动防环，源 `isSelfOrDescendant`）。 */
export function isSelfOrDescendant(
  projects: readonly Project[],
  projectId: string,
  targetId: string | null,
): boolean {
  if (targetId === null) return false;
  return collectProjectIds(projects, projectId).includes(targetId);
}

function compareAssets(
  left: Asset,
  right: Asset,
  field: AssetQuery["sortField"],
): number {
  switch (field) {
    case "size":
      return left.size - right.size;
    case "modifiedAt":
      return left.modifiedAt - right.modifiedAt;
    case "addedAt":
      return left.addedAt - right.addedAt;
    case "name":
    default: {
      const leftName = (left.alias ?? left.originalName).toLowerCase();
      const rightName = (right.alias ?? right.originalName).toLowerCase();
      return leftName.localeCompare(rightName, "zh-Hans-CN");
    }
  }
}

/**
 * 复刻 `AssetRepository.query`：智能视图 / 项目（含子孙） / 收藏项目集合 /
 * 最近 N 天 / 关键词 / 类型 / 角色 / 回收站 / 排序 / 分页。
 */
export function runQuery(
  state: Pick<LibrarySnapshot, "assets" | "projects">,
  query: AssetQuery = {},
): AssetPage {
  const {
    projectId = null,
    includeDescendants = true,
    projectIds = null,
    addedAfter = null,
    smartView = null,
    search = "",
    type = null,
    role = null,
    sortField = "addedAt",
    ascending = false,
    trashOnly = false,
    offset = 0,
    limit = PAGE_SIZE,
  } = query;

  let scopedProjects: ReadonlySet<string> | null = null;
  if (smartView === "favorites") {
    const favorites = state.projects.filter(
      (project) => project.isFavorite && !project.isDeleted,
    );
    scopedProjects = new Set(
      favorites.flatMap((project) => collectProjectIds(state.projects, project.id)),
    );
  } else if (projectIds && projectIds.length > 0) {
    scopedProjects = new Set(
      projectIds.flatMap((id) => collectProjectIds(state.projects, id)),
    );
  } else if (projectId) {
    scopedProjects = new Set(
      includeDescendants
        ? collectProjectIds(state.projects, projectId)
        : [projectId],
    );
  }

  const trashView = trashOnly || smartView === "trash";
  const filtered = state.assets.filter((asset) => {
    if (trashView) {
      if (!asset.isDeleted) return false;
    } else if (asset.isDeleted) {
      return false;
    }
    if (smartView === "uncategorized" && asset.projectId) return false;
    if (smartView === "recent" && asset.addedAt < Date.now() - RECENT_WINDOW_MS) {
      return false;
    }
    if (scopedProjects) {
      if (!asset.projectId || !scopedProjects.has(asset.projectId)) return false;
    }
    if (addedAfter !== null && asset.addedAt < addedAfter) return false;
    if (type && asset.type !== type) return false;
    if (role && asset.role !== role) return false;
    if (!matchesSearch(asset, search)) return false;
    return true;
  });

  filtered.sort((left, right) => {
    const delta = compareAssets(left, right, sortField);
    return ascending ? delta : -delta;
  });

  const total = filtered.length;
  const items = filtered.slice(offset, offset + limit);
  return { items, total, hasMore: items.length < total };
}

/** 未归类数量（源 `countUncategorized`）。 */
export function countUncategorized(assets: readonly Asset[]): number {
  return assets.filter((asset) => !asset.isDeleted && !asset.projectId).length;
}

/** 回收站数量。 */
export function countTrashed(assets: readonly Asset[]): number {
  return assets.filter((asset) => asset.isDeleted).length;
}

/** 使用中的标签（去重排序），供标签筛选与联想。 */
export function tagsInUse(assets: readonly Asset[]): string[] {
  const seen = new Map<string, string>();
  for (const asset of assets) {
    if (asset.isDeleted) continue;
    for (const tag of asset.tags) {
      const key = tag.toLowerCase();
      if (!seen.has(key)) seen.set(key, tag);
    }
  }
  return [...seen.values()].sort((left, right) =>
    left.localeCompare(right, "zh-Hans-CN"),
  );
}

/* ------------------------------------------------------------------ */
/* Store                                                               */
/* ------------------------------------------------------------------ */

let sequence = 0;

function nextId(prefix: string): string {
  sequence += 1;
  return `${prefix}-${Date.now().toString(36)}-${sequence.toString(36)}`;
}

/** 归一化任意（磁盘 / 旧 localStorage）JSON，字段缺失时退回默认值。 */
function shapePersisted(raw: unknown): PersistedLibrary | null {
  if (!raw || typeof raw !== "object") return null;
  const parsed = raw as Partial<PersistedLibrary>;
  if (!Array.isArray(parsed.projects) || !Array.isArray(parsed.assets)) {
    return null;
  }
  return {
    version: STORAGE_VERSION,
    // 老库文件若缺 settings.root，仍按旧默认根理解（历史数据只有 D: 一种）。
    settings: { ...DEFAULT_SETTINGS, root: LEGACY_DEFAULT_LIBRARY_ROOT, ...(parsed.settings ?? {}) },
    projects: parsed.projects,
    assets: parsed.assets,
    thumbnails: parsed.thumbnails ?? {},
    lastIndexedAt: parsed.lastIndexedAt ?? null,
    revision: parsed.revision ?? 0,
  };
}

function persistedPayload(snapshot: LibrarySnapshot): PersistedLibrary {
  return {
    version: STORAGE_VERSION,
    settings: snapshot.settings,
    projects: snapshot.projects,
    assets: snapshot.assets,
    thumbnails: snapshot.thumbnails,
    lastIndexedAt: snapshot.lastIndexedAt,
    revision: snapshot.revision,
  };
}

/** 旧版（localStorage）索引；迁移完成后立即删除，避免两份真值打架。 */
function readLegacyPersisted(): PersistedLibrary | null {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<PersistedLibrary>;
    if (parsed.version !== STORAGE_VERSION) return null;
    return shapePersisted(parsed);
  } catch {
    return null;
  }
}

function clearLegacyPersisted(): void {
  try {
    window.localStorage.removeItem(STORAGE_KEY);
  } catch {
    /* 存储被禁用时无所谓：反正也没写进去。 */
  }
}

function writeLegacyPersisted(snapshot: LibrarySnapshot): void {
  try {
    window.localStorage.setItem(
      STORAGE_KEY,
      JSON.stringify(persistedPayload(snapshot)),
    );
  } catch {
    /* 隐私模式下退化为纯内存。 */
  }
}

/** 从 Rust `ImportedFile` 映射成索引里的 `Asset`。 */
function assetFromImported(
  imported: Awaited<ReturnType<typeof bridgeImportPaths>>["data"]["items"][number],
  request: ImportRequest,
  addedAt: number,
): Asset {
  return {
    id: imported.assetId,
    projectId: request.projectId,
    path: imported.path,
    originalName: imported.name,
    alias: null,
    note: null,
    tags: [],
    type: assetTypeForPath(imported.path),
    role: request.role,
    size: imported.size,
    modifiedAt: imported.modifiedAt,
    addedAt,
    width: imported.width,
    height: imported.height,
    durationMs: imported.durationMs,
    thumbPath: imported.thumbPath,
    isMissing: false,
    isDeleted: false,
    deletedAt: null,
  };
}

export class AssetVaultStore {
  private snapshot: LibrarySnapshot = emptySnapshot();
  private readonly listeners = new Set<() => void>();
  private readonly timers = new Set<number>();
  private opened = false;
  /** 桌面宿主：索引写 `<root>/assetvault-library.json`，导入/删除是真的。 */
  private hostMode = false;
  private saveTimer: number | null = null;
  private saving = false;
  private saveQueued = false;

  getSnapshot = (): LibrarySnapshot => this.snapshot;

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };

  /** 当前是否跑在桌面宿主（页面据此标注「演示数据 / 真实磁盘」）。 */
  isHostMode(): boolean {
    return this.hostMode;
  }

  /* ---------------- 内部 ---------------- */

  private emit(): void {
    for (const listener of this.listeners) listener();
  }

  private commit(patch: Partial<LibrarySnapshot>, persist = true): void {
    this.snapshot = { ...this.snapshot, ...patch };
    if (persist) this.scheduleSave();
    this.emit();
  }

  private mutate(
    produce: (snapshot: LibrarySnapshot) => Partial<LibrarySnapshot>,
  ): void {
    this.commit({
      ...produce(this.snapshot),
      revision: this.snapshot.revision + 1,
    });
  }

  /* ---------------- 持久化（A） ---------------- */

  private scheduleSave(): void {
    if (!this.hostMode) {
      writeLegacyPersisted(this.snapshot);
      return;
    }
    if (this.saveTimer !== null) window.clearTimeout(this.saveTimer);
    this.saveTimer = window.setTimeout(() => {
      this.saveTimer = null;
      void this.flushSave();
    }, SAVE_DEBOUNCE_MS);
  }

  /** 立即写盘；并发调用会排队，不会丢最后一次变更。 */
  async flushSave(): Promise<void> {
    if (!this.hostMode) return;
    if (this.saving) {
      this.saveQueued = true;
      return;
    }
    this.saving = true;
    try {
      const root = this.snapshot.settings.root;
      const json = JSON.stringify(persistedPayload(this.snapshot));
      const ok = await saveLibrary(root, json);
      if (!ok) {
        this.commit(
          { persistError: "库文件写入失败：桌面宿主不可用" },
          false,
        );
        return;
      }
      this.commit(
        { persistError: null, lastSavedAt: Date.now() },
        false,
      );
    } catch (error) {
      this.commit(
        { persistError: `库文件写入失败：${errorMessage(error)}` },
        false,
      );
    } finally {
      this.saving = false;
      if (this.saveQueued) {
        this.saveQueued = false;
        this.scheduleSave();
      }
    }
  }

  private applyPersisted(persisted: PersistedLibrary): void {
    this.commit(
      {
        status: "ready" satisfies LoadState,
        error: null,
        settings: persisted.settings,
        projects: persisted.projects,
        assets: persisted.assets,
        thumbnails: persisted.thumbnails,
        lastIndexedAt: persisted.lastIndexedAt,
        revision: persisted.revision + 1,
        scan: EMPTY_SCAN,
      },
      false,
    );
  }

  private later(callback: () => void, delayMs: number): void {
    const id = window.setTimeout(() => {
      this.timers.delete(id);
      callback();
    }, delayMs);
    this.timers.add(id);
  }

  private assertReady(): LibrarySnapshot {
    if (this.snapshot.status !== "ready") {
      throw new Error("素材库尚未就绪");
    }
    return this.snapshot;
  }

  /* ---------------- 打开 / 关闭 ---------------- */

  open(): void {
    if (this.opened && this.snapshot.status !== "error") return;
    this.opened = true;
    this.hostMode = bridgeAvailable();
    this.commit({ status: "loading", error: null }, false);
    if (this.hostMode) {
      void this.hydrateFromHost();
      return;
    }
    this.later(() => {
      try {
        const persisted = readLegacyPersisted();
        if (persisted) {
          this.applyPersisted(persisted);
          return;
        }
        const mock = createMockLibrary();
        this.commit({
          status: "ready",
          error: null,
          settings: mock.settings,
          projects: mock.projects,
          assets: mock.assets,
          thumbnails: mock.thumbnails,
          lastIndexedAt: Date.now(),
          revision: 1,
          scan: EMPTY_SCAN,
        });
      } catch (error) {
        this.commit(
          {
            status: "error" satisfies LoadState,
            error: errorMessage(error),
          },
          false,
        );
      }
    }, 240);
  }

  /** 桌面宿主：读 `<root>/assetvault-library.json`；首次打开做一次 localStorage 迁移。 */
  private async hydrateFromHost(): Promise<void> {
    // 空串 = 从未保存过库根（新建库），不能拿它当地址去读盘。
    const storedRoot = this.snapshot.settings.root;
    try {
      let raw = storedRoot ? await loadLibrary(storedRoot) : null;
      // 老用户：库文件还写在旧默认根（D:\AssetVault\Library）。默认值换盘后
      // 必须先认领这份数据，否则会被当成“全新库”覆盖成空索引。
      if (!raw && (!storedRoot || storedRoot === LEGACY_DEFAULT_LIBRARY_ROOT)) {
        raw = await loadLibrary(LEGACY_DEFAULT_LIBRARY_ROOT);
      }
      const disk = raw ? shapePersisted(JSON.parse(raw)) : null;
      if (disk) {
        this.applyPersisted(disk);
        // 磁盘已是唯一真值：旧 localStorage 索引清掉，避免下次再被读到。
        clearLegacyPersisted();
        this.commit({ lastSavedAt: Date.now() }, false);
        return;
      }
      const legacy = readLegacyPersisted();
      if (legacy) {
        this.applyPersisted(legacy);
        clearLegacyPersisted();
        this.scheduleSave();
        return;
      }
      // 全新库：默认根跟随安装盘（用户显式存过根则沿用），再落一份文件让目录真实存在。
      const installDefaultRoot = await defaultLibraryRoot();
      const root = resolveHostLibraryRoot({
        storedRoot: storedRoot || null,
        installDefaultRoot,
        legacyRootExists: false,
      });
      console.info(`[assetvault] 新建库默认根：${root}（安装盘默认：${installDefaultRoot ?? "未知"}）`);
      this.commit(
        {
          status: "ready",
          error: null,
          settings: { ...DEFAULT_SETTINGS, root },
          projects: [],
          assets: [],
          thumbnails: {},
          lastIndexedAt: null,
          revision: 1,
          scan: EMPTY_SCAN,
        },
        false,
      );
      this.scheduleSave();
    } catch (error) {
      this.commit(
        {
          status: "error" satisfies LoadState,
          error: `读取库文件失败：${errorMessage(error)}`,
          persistError: `读取库文件失败：${errorMessage(error)}`,
        },
        false,
      );
    }
  }

  /** 重建索引：桌面宿主里重新读盘；浏览器里把演示库恢复成初始状态。 */
  rebuildIndex(): void {
    if (this.hostMode) {
      this.opened = false;
      this.open();
      return;
    }
    this.commit({ status: "loading", error: null }, false);
    this.later(() => {
      const mock = createMockLibrary();
      this.commit({
        status: "ready",
        error: null,
        settings: { ...this.snapshot.settings, ignoreRules: mock.settings.ignoreRules },
        projects: mock.projects,
        assets: mock.assets,
        thumbnails: mock.thumbnails,
        lastIndexedAt: Date.now(),
        revision: this.snapshot.revision + 1,
        scan: EMPTY_SCAN,
      });
    }, 420);
  }

  dispose(): void {
    for (const id of this.timers) window.clearTimeout(id);
    this.timers.clear();
    this.listeners.clear();
  }

  /* ---------------- Phase 3：缩略图全库重建 ---------------- */

  /**
   * 全库缩略图重建（spec 3.3）：桌面宿主里调 Rust `assetvault_rebuild_thumbnails`，
   * 由它补齐缺失的 `thumbs/<id>.webp` 并回写库 JSON；随后重新读盘刷新索引，
   * 让前端拿到新的 `thumbPath`。浏览器里没有真实文件，直接返回 skipped。
   */
  async rebuildThumbnails(): Promise<ThumbRebuildReport> {
    this.assertReady();
    if (!this.hostMode) {
      return {
        scanned: 0,
        rebuilt: 0,
        skipped: 0,
        failed: 0,
        details: ["浏览器环境没有真实缩略图，未做任何事。"],
      };
    }
    const root = this.snapshot.settings.root;
    // 先落盘最新索引，避免 Rust 读到旧 JSON 后覆盖掉未保存的改动。
    await this.flushSave();
    const report = (await bridgeRebuildThumbnails(root)).data;
    if (report.rebuilt > 0 || report.failed > 0) {
      const latest = await loadLibrary(root);
      if (latest) this.adoptLibraryJson(latest);
      clearThumbnailCache();
    }
    return report;
  }

  /* ---------------- 设置 ---------------- */

  updateSettings(patch: Partial<LibrarySettings>): void {
    this.mutate((snapshot) => ({
      settings: { ...snapshot.settings, ...patch },
    }));
  }

  /** spec E：视图状态落盘（重开窗口原样恢复）。 */
  updateViewState(view: LibraryViewState): void {
    this.mutate((snapshot) => ({
      settings: { ...snapshot.settings, lastView: view },
    }));
  }

  setTrashOptions(options: TrashOptions): void {
    this.mutate((snapshot) => ({
      settings: { ...snapshot.settings, trashOptions: options },
    }));
  }

  /* ---------------- 资产写入 ---------------- */

  updateAssetMetadata(
    ids: readonly string[],
    patch: { alias?: string | null; note?: string | null; tags?: readonly string[] },
  ): number {
    const target = new Set(ids);
    let changed = 0;
    this.mutate((snapshot) => ({
      assets: snapshot.assets.map((asset) => {
        if (!target.has(asset.id)) return asset;
        changed += 1;
        return {
          ...asset,
          alias:
            patch.alias === undefined
              ? asset.alias
              : patch.alias && patch.alias.trim().length > 0
                ? patch.alias.trim()
                : null,
          note:
            patch.note === undefined
              ? asset.note
              : patch.note && patch.note.trim().length > 0
                ? patch.note.trim()
                : null,
          tags: patch.tags === undefined ? asset.tags : normalizeTags(patch.tags),
        };
      }),
    }));
    return changed;
  }

  setAssetsRole(ids: readonly string[], role: AssetRole): number {
    const target = new Set(ids);
    let changed = 0;
    this.mutate((snapshot) => ({
      assets: snapshot.assets.map((asset) => {
        if (!target.has(asset.id)) return asset;
        changed += 1;
        return { ...asset, role };
      }),
    }));
    return changed;
  }

  setAssetsProject(ids: readonly string[], projectId: string | null): number {
    const target = new Set(ids);
    let changed = 0;
    this.mutate((snapshot) => ({
      assets: snapshot.assets.map((asset) => {
        if (!target.has(asset.id)) return asset;
        changed += 1;
        return { ...asset, projectId };
      }),
    }));
    return changed;
  }

  addTagsToAssets(ids: readonly string[], tags: readonly string[]): number {
    const target = new Set(ids);
    const extra = normalizeTags(tags);
    let changed = 0;
    this.mutate((snapshot) => ({
      assets: snapshot.assets.map((asset) => {
        if (!target.has(asset.id)) return asset;
        changed += 1;
        return { ...asset, tags: normalizeTags([...asset.tags, ...extra]) };
      }),
    }));
    return changed;
  }

  trashAssets(ids: readonly string[]): number {
    const target = new Set(ids);
    const now = Date.now();
    let changed = 0;
    this.mutate((snapshot) => ({
      assets: snapshot.assets.map((asset) => {
        if (!target.has(asset.id) || asset.isDeleted) return asset;
        changed += 1;
        return { ...asset, isDeleted: true, deletedAt: now };
      }),
    }));
    return changed;
  }

  restoreAssets(ids: readonly string[]): number {
    const target = new Set(ids);
    let changed = 0;
    this.mutate((snapshot) => ({
      assets: snapshot.assets.map((asset) => {
        if (!target.has(asset.id) || !asset.isDeleted) return asset;
        changed += 1;
        return { ...asset, isDeleted: false, deletedAt: null };
      }),
    }));
    return changed;
  }

  /** 只从索引里移除（不动文件）；真实删除的收尾步骤。 */
  private removeAssetsFromIndex(ids: readonly string[]): number {
    const target = new Set(ids);
    const removed = this.snapshot.assets.filter((asset) => target.has(asset.id));
    if (removed.length === 0) return 0;
    this.mutate((snapshot) => ({
      assets: snapshot.assets.filter((asset) => !target.has(asset.id)),
      thumbnails: Object.fromEntries(
        Object.entries(snapshot.thumbnails).filter(([id]) => !target.has(id)),
      ),
      projects: snapshot.projects.map((project) =>
        project.coverAssetId && target.has(project.coverAssetId)
          ? { ...project, coverAssetId: null }
          : project,
      ),
    }));
    return removed.length;
  }

  /* ---------------- Phase 2：重复项 / 库导出导入 ---------------- */

  /**
   * 采样哈希找重复项（Phase 2）：头/中/尾各 64KB + FNV-1a 128bit，Rust 侧计算。
   * 返回前先 flush，避免 Rust 读到旧索引。
   */
  async findDuplicateGroups(): Promise<DuplicateGroup[]> {
    const snapshot = this.assertReady();
    await this.flushSave();
    const result = await findDuplicates(snapshot.settings.root);
    return result.data;
  }

  /**
   * 清理重复项（Phase 2）：只从索引移除，磁盘文件保留。
   * Rust 返回清理后的完整库 JSON，这里直接 adopt，避免读盘竞态。
   * 宿主不可用时退化为内存删除。
   */
  async deleteDuplicateAssets(
    keep: readonly string[],
    remove: readonly string[],
  ): Promise<{ removed: number; kept: number; mocked: boolean }> {
    const snapshot = this.assertReady();
    await this.flushSave();
    const result = await deleteDuplicates(
      snapshot.settings.root,
      keep,
      remove,
    );
    if (!result.data) {
      return {
        removed: this.removeAssetsFromIndex(remove),
        kept: keep.length,
        mocked: true,
      };
    }
    if (!this.adoptLibraryJson(result.data.libraryJson)) {
      throw new Error("已清理重复项，但前端刷新索引失败，请重新打开素材库");
    }
    return {
      removed: result.data.removed,
      kept: result.data.kept,
      mocked: false,
    };
  }

  /** 导出库 JSON + 缩略图到目标目录（Phase 2）。 */
  async exportLibraryTo(destDir: string): Promise<LibraryExportReport> {
    const snapshot = this.assertReady();
    await this.flushSave();
    const result = await exportLibrary(snapshot.settings.root, destDir);
    if (!result.data) {
      throw new Error("桌面宿主不可用，导出的库不会包含缩略图");
    }
    return result.data;
  }

  /**
   * 从导出的库 JSON 导入（Phase 2）。
   * `merge`：并集去重（path+size+mtime）；`replace`：先备份旧库再整体替换。
   */
  async importLibraryFrom(
    srcJson: string,
    mode: "merge" | "replace",
  ): Promise<LibraryImportReport> {
    const snapshot = this.assertReady();
    await this.flushSave();
    const result = await importLibrary(
      snapshot.settings.root,
      srcJson,
      mode,
    );
    if (!result.data) {
      throw new Error("桌面宿主不可用，无法导入库文件");
    }
    if (!this.adoptLibraryJson(result.data.libraryJson)) {
      throw new Error("库已导入，但前端刷新索引失败，请重新打开素材库");
    }
    return result.data;
  }

  private adoptLibraryJson(json: string): boolean {
    try {
      const persisted = shapePersisted(JSON.parse(json));
      if (!persisted) return false;
      this.applyPersisted(persisted);
      return true;
    } catch {
      return false;
    }
  }

  /* ---------------- D：真实文件移动 / 删除 ---------------- */

  /**
   * 移入回收站（spec D）：桌面宿主里把文件**真的**移到 `<root>/trash/<批次>/`，
   * 并改写索引里的登记路径（原路径记在 `previousPath`，还原时移回去）。
   * 宿主不可用 / 用户显式选 index 模式时退化为「只改索引」。
   */
  async trashAssetsWithFiles(
    ids: readonly string[],
    options: { moveFiles?: boolean } = {},
  ): Promise<{ indexed: number; moved: number; failed: number }> {
    const mode = this.snapshot.settings.trashOptions?.mode ?? "move";
    const moveFiles = options.moveFiles ?? mode === "move";
    const targets = this.snapshot.assets.filter(
      (asset) =>
        ids.includes(asset.id) && !asset.isDeleted && !asset.isMissing,
    );
    const indexed = this.trashAssets(ids);
    if (!this.hostMode || !moveFiles || targets.length === 0) {
      return { indexed, moved: 0, failed: 0 };
    }
    const report = await trashPaths(
      this.snapshot.settings.root,
      targets.map((asset) => asset.path),
    );
    const movedByFrom = new Map(
      report.data.moved.map((move) => [move.from, move.to]),
    );
    if (movedByFrom.size > 0) {
      this.mutate((snapshot) => ({
        assets: snapshot.assets.map((asset) => {
          const next = movedByFrom.get(asset.path);
          if (!next) return asset;
          return {
            ...asset,
            previousPath: asset.path,
            path: next,
            isMissing: false,
          };
        }),
      }));
    }
    return {
      indexed,
      moved: report.data.moved.length,
      failed: report.data.failed.length,
    };
  }

  /**
   * 批量重命名文件（磁盘 + 索引）：同目录内按「前缀 + 递增序号 + 原扩展名」改名。
   *
   * 目标已存在同名文件时底层移动会失败，该条计入 `failures`，绝不覆盖别人的文件；
   * 别名（alias）保持不变，所以展示名不会变，只是磁盘文件名与索引路径变了。
   */
  async renameAssetsWithFiles(
    ids: readonly string[],
    options: {
      prefix: string;
      start: number;
      pad: number;
      /** original = 按原始文件名排序；list = 按当前列表/选择顺序。 */
      order?: "original" | "list";
    },
  ): Promise<{ renamed: number; failures: string[] }> {
    const orderIndex = new Map(ids.map((id, index) => [id, index]));
    const selected = this.snapshot.assets.filter(
      (asset) => ids.includes(asset.id) && !asset.isDeleted,
    );
    const targets =
      options.order === "list"
        ? selected
            .slice()
            .sort(
              (a, b) =>
                (orderIndex.get(a.id) ?? 0) - (orderIndex.get(b.id) ?? 0),
            )
        : selected
            .slice()
            .sort((a, b) =>
              a.originalName.localeCompare(b.originalName, "zh-Hans-CN"),
            );
    const prefix = options.prefix;
    const pad = Math.min(Math.max(Math.trunc(options.pad), 1), 6);
    let seq = Math.max(Math.trunc(options.start), 0);
    const mapped = new Map<string, { path: string; originalName: string }>();
    const failures: string[] = [];
    for (const asset of targets) {
      const dir = asset.path.replace(/[\\/][^\\/]+$/, "");
      const ext = /(\.[^./\\]+)$/.exec(asset.path)?.[1] ?? "";
      const originalName = `${prefix}${String(seq).padStart(pad, "0")}${ext}`;
      seq += 1;
      const nextPath = `${dir}\\${originalName}`;
      if (nextPath === asset.path) continue;
      try {
        if (this.hostMode) {
          const result = await movePath(asset.path, nextPath);
          mapped.set(asset.id, { path: result.data ?? nextPath, originalName });
        } else {
          mapped.set(asset.id, { path: nextPath, originalName });
        }
      } catch (error) {
        failures.push(
          `${asset.originalName}：${error instanceof Error ? error.message : String(error)}`,
        );
      }
    }
    if (mapped.size > 0) {
      this.mutate((snapshot) => ({
        assets: snapshot.assets.map((asset) => {
          const next = mapped.get(asset.id);
          return next
            ? { ...asset, path: next.path, originalName: next.originalName }
            : asset;
        }),
      }));
    }
    return { renamed: mapped.size, failures };
  }

  /** 从回收站还原：有 `previousPath` 的（真移动过的）文件先移回原位置。 */
  async restoreAssetsWithFiles(
    ids: readonly string[],
  ): Promise<{ indexed: number; movedBack: number; failed: number }> {
    const targets = this.snapshot.assets.filter(
      (asset) => ids.includes(asset.id) && asset.isDeleted && asset.previousPath,
    );
    let movedBack = 0;
    let failed = 0;
    const restored = new Map<string, string>();
    if (this.hostMode) {
      for (const asset of targets) {
        try {
          const result = await movePath(asset.path, asset.previousPath!);
          const finalPath = result.data ?? asset.previousPath!;
          restored.set(asset.id, finalPath);
          movedBack += 1;
        } catch {
          failed += 1;
        }
      }
    }
    const indexed = this.restoreAssets(ids);
    if (restored.size > 0) {
      this.mutate((snapshot) => ({
        assets: snapshot.assets.map((asset) => {
          const next = restored.get(asset.id);
          return next ? { ...asset, path: next, previousPath: null } : asset;
        }),
      }));
    }
    return { indexed, movedBack, failed };
  }

  /**
   * 彻底删除（spec D）：桌面宿主里连文件一起删。
   *
   * Phase 3 收紧：只删除 `<root>\trash\` 下的移动副本 —— 外部原路径（导入源文件）
   * 即使 deleteFiles 为真也绝不删；这类资产只从索引移除（计入 `keptFiles`）。
   * Rust 侧另有盘符根 / 系统目录护栏。
   */
  async deleteAssetsForever(
    ids: readonly string[],
    options: { deleteFiles?: boolean } = {},
  ): Promise<{ removed: number; deleted: number; failed: number; keptFiles: number }> {
    const deleteFiles =
      options.deleteFiles ??
      (this.snapshot.settings.trashOptions?.deleteFilesOnPurge ?? true);
    const targets = this.snapshot.assets.filter((asset) =>
      ids.includes(asset.id),
    );
    const root = this.snapshot.settings.root;
    const deletable = targets.filter((asset) => isInsideTrash(root, asset.path));
    const keptFiles = targets.length - deletable.length;
    let deleted = 0;
    let failed = 0;
    if (this.hostMode && deleteFiles && deletable.length > 0) {
      const report = await deletePaths(deletable.map((asset) => asset.path));
      deleted = Number(report.data.deleted);
      failed = report.data.failed.length;
    }
    const removed = this.removeAssetsFromIndex(ids);
    return { removed, deleted, failed, keptFiles };
  }

  /** 桌面宿主：重新读盘 stat；文件不在或读不到时标记丢失。 */
  async refreshAssetFileFromDisk(
    assetId: string,
  ): Promise<{ missing: boolean; error: string | null }> {
    const asset = this.snapshot.assets.find(
      (candidate) => candidate.id === assetId,
    );
    if (!asset) return { missing: true, error: null };
    if (!this.hostMode) {
      return { ...this.refreshAssetFile(assetId), error: null };
    }
    try {
      const metadata = (await readFileMetadata(asset.path)).data;
      this.mutate((snapshot) => ({
        assets: snapshot.assets.map((candidate) =>
          candidate.id !== assetId
            ? candidate
            : {
                ...candidate,
                isMissing: false,
                size: metadata.size || candidate.size,
                modifiedAt: metadata.modifiedAt || candidate.modifiedAt,
                width: metadata.width ?? candidate.width,
                height: metadata.height ?? candidate.height,
                durationMs: metadata.durationMs ?? candidate.durationMs,
              },
        ),
      }));
      return { missing: false, error: null };
    } catch (error) {
      this.mutate((snapshot) => ({
        assets: snapshot.assets.map((candidate) =>
          candidate.id === assetId
            ? { ...candidate, isMissing: true }
            : candidate,
        ),
      }));
      return { missing: true, error: errorMessage(error) };
    }
  }

  setProjectCover(projectId: string, assetId: string | null): void {
    this.mutate((snapshot) => ({
      projects: snapshot.projects.map((project) =>
        project.id === projectId
          ? { ...project, coverAssetId: assetId, updatedAt: Date.now() }
          : project,
      ),
    }));
  }

  /** 重新探测单个文件。真实实现走 `tauri-bridge.readFileMetadata`。 */
  refreshAssetFile(assetId: string): { missing: boolean } {
    const asset = this.snapshot.assets.find((candidate) => candidate.id === assetId);
    if (!asset) return { missing: true };
    const missing = asset.path.toLowerCase().includes("\\offline\\");
    this.mutate((snapshot) => ({
      assets: snapshot.assets.map((candidate) => {
        if (candidate.id !== assetId) return candidate;
        if (missing) return { ...candidate, isMissing: true };
        return {
          ...candidate,
          isMissing: false,
          modifiedAt: Date.now(),
          addedAt: candidate.addedAt,
        };
      }),
    }));
    return { missing };
  }

  /* ---------------- 项目写入 ---------------- */

  createProject(input: {
    parentId: string | null;
    name: string;
    description?: string | null;
    folderPath?: string | null;
  }): Project {
    const now = Date.now();
    const siblings = this.snapshot.projects.filter(
      (project) => project.parentId === input.parentId,
    );
    const project: Project = {
      id: nextId("prj"),
      parentId: input.parentId,
      name: input.name.trim(),
      description: input.description?.trim() || null,
      coverAssetId: null,
      folderPath: input.folderPath?.trim() || null,
      isFavorite: false,
      isPinned: false,
      isDeleted: false,
      deletedAt: null,
      sortOrder: siblings.length,
      createdAt: now,
      updatedAt: now,
    };
    this.mutate((snapshot) => ({ projects: [...snapshot.projects, project] }));
    return project;
  }

  renameProject(projectId: string, name: string): boolean {
    const next = name.trim();
    if (!next) return false;
    this.mutate((snapshot) => ({
      projects: snapshot.projects.map((project) =>
        project.id === projectId
          ? { ...project, name: next, updatedAt: Date.now() }
          : project,
      ),
    }));
    return true;
  }

  updateProjectDescription(projectId: string, description: string | null): void {
    this.mutate((snapshot) => ({
      projects: snapshot.projects.map((project) =>
        project.id === projectId
          ? {
              ...project,
              description: description?.trim() || null,
              updatedAt: Date.now(),
            }
          : project,
      ),
    }));
  }

  bindProjectFolder(projectId: string, folderPath: string | null): void {
    this.mutate((snapshot) => ({
      projects: snapshot.projects.map((project) =>
        project.id === projectId
          ? {
              ...project,
              folderPath: folderPath?.trim() || null,
              updatedAt: Date.now(),
            }
          : project,
      ),
    }));
  }

  setProjectFavorite(projectId: string, favorite: boolean): void {
    this.mutate((snapshot) => ({
      projects: snapshot.projects.map((project) =>
        project.id === projectId
          ? { ...project, isFavorite: favorite, updatedAt: Date.now() }
          : project,
      ),
    }));
  }

  setProjectPinned(projectId: string, pinned: boolean): void {
    this.mutate((snapshot) => ({
      projects: snapshot.projects.map((project) =>
        project.id === projectId
          ? { ...project, isPinned: pinned, updatedAt: Date.now() }
          : project,
      ),
    }));
  }

  /** 移动项目；目标是自身或子孙时拒绝（源 `moveProject` 的防环）。 */
  moveProject(projectId: string, targetParentId: string | null): boolean {
    if (projectId === targetParentId) return false;
    if (isSelfOrDescendant(this.snapshot.projects, projectId, targetParentId)) {
      return false;
    }
    const siblings = this.snapshot.projects.filter(
      (project) =>
        project.parentId === targetParentId && project.id !== projectId,
    );
    this.mutate((snapshot) => ({
      projects: snapshot.projects.map((project) =>
        project.id === projectId
          ? {
              ...project,
              parentId: targetParentId,
              sortOrder: siblings.length,
              updatedAt: Date.now(),
            }
          : project,
      ),
    }));
    return true;
  }

  /** 项目软删除：项目 + 子孙项目 + 其资产一起进回收站。 */
  trashProject(projectId: string): number {
    const ids = new Set(collectProjectIds(this.snapshot.projects, projectId));
    const now = Date.now();
    let moved = 0;
    this.mutate((snapshot) => ({
      projects: snapshot.projects.map((project) =>
        ids.has(project.id) && !project.isDeleted
          ? { ...project, isDeleted: true, deletedAt: now }
          : project,
      ),
      assets: snapshot.assets.map((asset) => {
        if (!asset.projectId || !ids.has(asset.projectId) || asset.isDeleted) {
          return asset;
        }
        moved += 1;
        return { ...asset, isDeleted: true, deletedAt: now };
      }),
    }));
    return moved;
  }

  restoreProject(projectId: string): void {
    const ids = new Set(collectProjectIds(this.snapshot.projects, projectId));
    this.mutate((snapshot) => ({
      projects: snapshot.projects.map((project) =>
        ids.has(project.id) && project.isDeleted
          ? { ...project, isDeleted: false, deletedAt: null }
          : project,
      ),
    }));
  }

  deleteProjectForever(projectId: string): number {
    const ids = new Set(collectProjectIds(this.snapshot.projects, projectId));
    const removedAssets = this.snapshot.assets.filter(
      (asset) => asset.projectId && ids.has(asset.projectId),
    ).length;
    this.mutate((snapshot) => ({
      projects: snapshot.projects.filter((project) => !ids.has(project.id)),
      assets: snapshot.assets.filter(
        (asset) => !asset.projectId || !ids.has(asset.projectId),
      ),
    }));
    return removedAssets;
  }

  /** 清空回收站：删除全部软删的项目与资产（源文件不动）。 */
  purgeTrash(): { projects: number; assets: number } {
    const trashedProjects = new Set(
      this.snapshot.projects
        .filter((project) => project.isDeleted)
        .map((project) => project.id),
    );
    const trashedAssets = this.snapshot.assets.filter(
      (asset) => asset.isDeleted,
    ).length;
    this.mutate((snapshot) => ({
      projects: snapshot.projects.filter(
        (project) => !trashedProjects.has(project.id),
      ),
      assets: snapshot.assets.filter((asset) => !asset.isDeleted),
      thumbnails: Object.fromEntries(
        Object.entries(snapshot.thumbnails).filter(([id]) => {
          const asset = snapshot.assets.find((candidate) => candidate.id === id);
          return asset ? !asset.isDeleted : false;
        }),
      ),
    }));
    return { projects: trashedProjects.size, assets: trashedAssets };
  }

  /**
   * 清空回收站（spec D + Phase 3）：删索引入口，并只删除 `<root>\trash\` 下
   * 由回收站真移动产生的副本；外部原路径文件绝不删（未移动过的资产只清索引，
   * 计入 `keptFiles`）。浏览器里只清索引。
   */
  async purgeTrashWithFiles(options: {
    deleteFiles?: boolean;
  } = {}): Promise<{
    projects: number;
    assets: number;
    deleted: number;
    failed: number;
    keptFiles: number;
  }> {
    const deleteFiles =
      options.deleteFiles ??
      (this.snapshot.settings.trashOptions?.deleteFilesOnPurge ?? true);
    const root = this.snapshot.settings.root;
    const trashedAssets = this.snapshot.assets.filter((asset) => asset.isDeleted);
    const deletable = trashedAssets.filter((asset) =>
      isInsideTrash(root, asset.path),
    );
    const keptFiles = trashedAssets.length - deletable.length;
    let deleted = 0;
    let failed = 0;
    if (this.hostMode && deleteFiles && deletable.length > 0) {
      const report = await deletePaths(deletable.map((asset) => asset.path));
      deleted = Number(report.data.deleted);
      failed = report.data.failed.length;
    }
    const purged = this.purgeTrash();
    return {
      projects: purged.projects,
      assets: purged.assets,
      deleted,
      failed,
      keptFiles,
    };
  }

  /* ---------------- 导入 / 扫描 ---------------- */

  /**
   * 导入一批路径（目录会递归展开）。
   *
   * - 桌面宿主（spec B）：Rust `assetvault_import_paths` 做递归展开 / stat /
   *   缩略图生成 / copy 复制，进度经 `assetvault://import-progress` 回推；
   * - 浏览器：退回本地 mock 语义（只把路径登记进索引）。
   */
  async importPaths(
    request: ImportRequest,
    options: { ignoreRules?: readonly string[] } = {},
  ): Promise<ImportResult> {
    this.assertReady();
    const ignoreRules = [
      ...(options.ignoreRules ?? this.snapshot.settings.ignoreRules),
    ];
    if (this.hostMode) return this.importPathsFromHost(request, ignoreRules);
    return this.importPathsMock(request, ignoreRules);
  }

  private importPathsMock(
    request: ImportRequest,
    ignoreRules: readonly string[],
  ): ImportResult {
    const existing = new Set(this.snapshot.assets.map((asset) => asset.path));
    const now = Date.now();
    const created: Asset[] = [];
    const thumbnails: Record<string, ThumbnailRef> = {};
    let skipped = 0;
    let ignored = 0;
    let failed = 0;

    for (const rawPath of request.paths) {
      const path = rawPath.trim();
      if (!path) {
        failed += 1;
        continue;
      }
      const name = path.split(/[\\/]/).pop() ?? path;
      if (matchesIgnoreRule(name, ignoreRules)) {
        ignored += 1;
        continue;
      }
      if (existing.has(path)) {
        skipped += 1;
        continue;
      }
      existing.add(path);
      const id = nextId("ast");
      const type = assetTypeForPath(path);
      const asset: Asset = {
        id,
        projectId: request.projectId,
        path,
        originalName: name,
        alias: null,
        note: null,
        tags: [],
        type,
        role: request.role,
        size: 256 * 1024 + ((name.length * 7919) % (9 * 1024 * 1024)),
        modifiedAt: now,
        addedAt: now,
        width: type === "image" ? 1920 : null,
        height: type === "image" ? 1080 : null,
        durationMs: type === "video" ? 18_000 : null,
        thumbPath: null,
        isMissing: false,
        isDeleted: false,
        deletedAt: null,
      };
      created.push(asset);
      if (type !== "other") {
        thumbnails[id] = {
          assetId: id,
          path: `thumbs/${id}.webp`,
          width: 512,
          height: type === "audio" ? 512 : 288,
          generatedAt: now,
        };
      }
    }

    this.commit({
      ...this.snapshot,
      assets: [...created, ...this.snapshot.assets],
      thumbnails: { ...this.snapshot.thumbnails, ...thumbnails },
      settings: {
        ...this.snapshot.settings,
        importMode: request.mode,
      },
      scan: {
        running: false,
        scanned: request.paths.length,
        found: created.length + skipped,
        imported: created.length,
        skipped,
        currentPath: null,
        error: null,
      },
      lastIndexedAt: now,
      revision: this.snapshot.revision + 1,
    });

    return { imported: created.length, skipped, failed, ignored };
  }

  /** 桌面宿主：真实递归导入（spec B）+ 进度回推。 */
  private async importPathsFromHost(
    request: ImportRequest,
    ignoreRules: readonly string[],
  ): Promise<ImportResult> {
    const root = this.snapshot.settings.root;
    const existingIds = new Set(this.snapshot.assets.map((asset) => asset.id));
    const now = Date.now();
    const started = performance.now();
    const failures: ImportFailure[] = [];
    const created: Asset[] = [];
    const thumbnails: Record<string, ThumbnailRef> = {};
    let skipped = 0;

    this.commit(
      {
        scan: {
          running: true,
          scanned: 0,
          found: 0,
          imported: 0,
          skipped: 0,
          currentPath: request.paths[0] ?? null,
          error: null,
        },
      },
      false,
    );

    const onProgress = (progress: ImportProgress) => {
      this.commit(
        {
          scan: {
            running: true,
            scanned: progress.done,
            found: progress.total,
            imported: progress.imported,
            skipped: 0,
            currentPath: progress.current,
            error: null,
          },
        },
        false,
      );
    };

    try {
      const result = await bridgeImportPaths(
        {
          root,
          paths: request.paths,
          projectId: request.projectId,
          copy: request.mode === "copy",
          ignore: ignoreRules,
        },
        onProgress,
      );
      const summary = result.data;
      for (const imported of summary.items) {
        if (existingIds.has(imported.assetId)) {
          skipped += 1;
          continue;
        }
        existingIds.add(imported.assetId);
        const asset = assetFromImported(imported, request, now);
        created.push(asset);
        if (imported.thumbPath) {
          thumbnails[asset.id] = {
            assetId: asset.id,
            path: imported.thumbPath,
            width: imported.thumbWidth ?? 0,
            height: imported.thumbHeight ?? 0,
            generatedAt: now,
          };
        }
      }
      failures.push(...summary.failed);

      this.commit({
        assets: [...created, ...this.snapshot.assets],
        thumbnails: { ...this.snapshot.thumbnails, ...thumbnails },
        settings: { ...this.snapshot.settings, importMode: request.mode },
        scan: {
          running: false,
          scanned: summary.items.length + failures.length,
          found: summary.items.length + failures.length + summary.ignored,
          imported: created.length,
          skipped,
          currentPath: null,
          error:
            failures.length > 0 ? `${failures.length} 个文件导入失败` : null,
        },
        lastIndexedAt: now,
        revision: this.snapshot.revision + 1,
      });

      return {
        imported: created.length,
        skipped,
        failed: failures.length,
        ignored: Number(summary.ignored),
        failures,
        totalBytes: Number(summary.totalBytes),
        thumbnails: Number(summary.thumbnails),
        copied: Number(summary.copied),
        tookMs: Math.round(performance.now() - started),
      };
    } catch (error) {
      const message = errorMessage(error);
      this.commit(
        {
          scan: { ...EMPTY_SCAN, error: `导入失败：${message}` },
          persistError: `导入失败：${message}`,
        },
        false,
      );
      return {
        imported: 0,
        skipped: 0,
        failed: request.paths.length,
        ignored: 0,
        failures: request.paths.map((path) => ({ path, error: message })),
      };
    }
  }

  /** 扫描绑定文件夹：桌面宿主里是真实递归导入；浏览器里跑一段演示进度。 */
  scanProjectFolder(projectId: string): void {
    const project = this.snapshot.projects.find(
      (candidate) => candidate.id === projectId,
    );
    const folder = project?.folderPath;
    if (!folder) {
      this.commit(
        {
          scan: {
            ...EMPTY_SCAN,
            error: "该项目还没有绑定文件夹",
          },
        },
        false,
      );
      return;
    }
    if (this.hostMode) {
      void this.importPaths({
        paths: [folder],
        projectId,
        role: "material",
        mode: this.snapshot.settings.importMode,
      }).catch((error: unknown) => {
        this.commit(
          { scan: { ...EMPTY_SCAN, error: `扫描失败：${errorMessage(error)}` } },
          false,
        );
      });
      return;
    }
    this.commit({
      scan: {
        running: true,
        scanned: 0,
        found: 0,
        imported: 0,
        skipped: 0,
        currentPath: folder,
        error: null,
      },
    });

    const total = 18;
    let step = 0;
    const tick = () => {
      step += 1;
      const scanned = Math.round((total * step) / 4);
      this.commit(
        {
          scan: {
            running: step < 4,
            scanned,
            found: Math.round(scanned * 0.6),
            imported: 0,
            skipped: 0,
            currentPath: `${folder}\\${mockFolderEntry(step)}`,
            error: null,
          },
        },
        false,
      );
      if (step >= 4) {
        const paths = Array.from({ length: 6 }, (_, index) =>
          `${folder}\\${mockFolderEntry(index + 1)}`,
        );
        void this.importPaths({
          paths,
          projectId,
          role: "material",
          mode: this.snapshot.settings.importMode,
        }).then((result) => {
          this.commit(
            {
              scan: {
                running: false,
                scanned: total,
                found: result.imported + result.skipped,
                imported: result.imported,
                skipped: result.skipped,
                currentPath: null,
                error: null,
              },
            },
            false,
          );
        });
        return;
      }
      this.later(tick, 220);
    };
    this.later(tick, 220);
  }

  /** 索引状态（库设置页展示）。 */
  indexStatus(): {
    assets: number;
    projects: number;
    trashed: number;
    missing: number;
    tags: number;
    thumbnails: number;
    lastIndexedAt: number | null;
    revision: number;
    watchedFolders: number;
  } {
    const { assets, projects, thumbnails, settings, lastIndexedAt, revision } =
      this.snapshot;
    return {
      assets: assets.filter((asset) => !asset.isDeleted).length,
      projects: projects.filter((project) => !project.isDeleted).length,
      trashed: countTrashed(assets),
      missing: assets.filter((asset) => asset.isMissing && !asset.isDeleted)
        .length,
      tags: tagsInUse(assets).length,
      thumbnails: Object.keys(thumbnails).length,
      lastIndexedAt,
      revision,
      watchedFolders: settings.watchFolders
        ? projects.filter((project) => project.folderPath && !project.isDeleted)
            .length
        : 0,
    };
  }
}

/* ------------------------------------------------------------------ */
/* 忽略规则                                                            */
/* ------------------------------------------------------------------ */

/** 通配规则：`*` 与 `?`，其余按字面比较，大小写不敏感。 */
export function matchesIgnoreRule(name: string, rules: readonly string[]): boolean {
  const target = name.toLowerCase();
  return rules.some((rule) => {
    const pattern = rule.trim().toLowerCase();
    if (!pattern) return false;
    if (!pattern.includes("*") && !pattern.includes("?")) {
      return target === pattern;
    }
    const escaped = pattern
      .replace(/[.+^${}()|[\]\\]/g, "\\$&")
      .replace(/\*/g, ".*")
      .replace(/\?/g, ".");
    return new RegExp(`^${escaped}$`).test(target);
  });
}

function assetTypeForPath(path: string): Asset["type"] {
  const dot = path.lastIndexOf(".");
  if (dot < 0) return "other";
  const extension = path.slice(dot + 1).toLowerCase();
  if (["mp4", "mov", "mkv", "avi", "webm"].includes(extension)) return "video";
  if (["png", "jpg", "jpeg", "gif", "webp", "svg", "psd"].includes(extension)) {
    return "image";
  }
  if (["wav", "mp3", "flac", "aac", "ogg"].includes(extension)) return "audio";
  if (["pdf", "docx", "xlsx", "pptx", "md", "txt", "csv"].includes(extension)) {
    return "document";
  }
  return "other";
}

const MOCK_FOLDER_ENTRIES = [
  "主视觉-v3.psd",
  "片头-16s.mp4",
  "旁白-国语.wav",
  "评审纪要.docx",
  "色彩规范.png",
  "素材包.zip",
] as const;

function mockFolderEntry(index: number): string {
  return MOCK_FOLDER_ENTRIES[index % MOCK_FOLDER_ENTRIES.length];
}

/* ------------------------------------------------------------------ */
/* 单例与 hooks                                                        */
/* ------------------------------------------------------------------ */

export const assetVaultStore = new AssetVaultStore();

/** 订阅整个库快照（组件会在任意写入后重渲染）。 */
export function useLibrary(): LibrarySnapshot {
  return React.useSyncExternalStore(
    assetVaultStore.subscribe,
    assetVaultStore.getSnapshot,
    assetVaultStore.getSnapshot,
  );
}

/** 订阅库快照并执行查询；依赖变化才重算。 */
export function useAssetQuery(query: AssetQuery): AssetPage {
  const snapshot = useLibrary();
  return React.useMemo(
    () => runQuery(snapshot, query),
    // 查询对象每次渲染都是新引用，按字段展开做依赖，避免无谓重算。
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [
      snapshot,
      query.projectId,
      query.smartView,
      query.search,
      query.type,
      query.role,
      query.sortField,
      query.ascending,
      query.offset,
      query.limit,
      query.trashOnly,
      query.projectIds?.join("|"),
    ],
  );
}
