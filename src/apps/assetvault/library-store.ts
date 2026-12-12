/**
 * 本地索引与业务动作。
 *
 * 源应用里这一层是 `LibraryController`（ChangeNotifier）+ SQLite 仓储。移植版把
 * 「打开库 / 查询 / 写入 / 扫描进度 / 索引状态」原样搬到前端内存 + localStorage：
 *
 * - `runQuery` 复刻 `AssetRepository.query` 的过滤、排序、分页语义；
 * - 所有写动作与 `LibraryController` 同名同义（`trashAssets`、`moveProject`…）；
 * - `subscribe` / `getSnapshot` 适配 React 的 `useSyncExternalStore`；
 * - 真正的磁盘扫描、缩略图生成、文件监听在 `tauri-bridge.ts` 里留了接口，
 *   这里默认跑 mock 实现（见该文件顶部说明）。
 *
 * 持久化键：`forui.assetvault.library.v1`。换 Rust 后端后应改为「启动时读 index，
 * 变更时写 index」，本文件的读取/写入边界已经按这个形状分好。
 */

import * as React from "react";

import { createMockLibrary } from "./mock-data";
import {
  matchesSearch,
  normalizeTags,
  RECENT_WINDOW_MS,
  type Asset,
  type AssetPage,
  type AssetQuery,
  type AssetRole,
  type ImportRequest,
  type ImportResult,
  type LibrarySettings,
  type LibrarySnapshot,
  type LoadState,
  type Project,
  type ProjectNode,
  type ScanProgress,
  type ThumbnailRef,
} from "./types";

const STORAGE_KEY = "forui.assetvault.library.v1";
const STORAGE_VERSION = 1;
const PAGE_SIZE = 200;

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

const DEFAULT_SETTINGS: LibrarySettings = {
  root: "D:\\AssetVault\\Library",
  ignoreRules: [".git", "node_modules", "*.tmp"],
  thumbnailSize: 512,
  watchFolders: true,
  importMode: "reference",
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
  };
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

function readPersisted(): PersistedLibrary | null {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<PersistedLibrary>;
    if (parsed.version !== STORAGE_VERSION) return null;
    if (!Array.isArray(parsed.projects) || !Array.isArray(parsed.assets)) {
      return null;
    }
    return {
      version: STORAGE_VERSION,
      settings: { ...DEFAULT_SETTINGS, ...(parsed.settings ?? {}) },
      projects: parsed.projects,
      assets: parsed.assets,
      thumbnails: parsed.thumbnails ?? {},
      lastIndexedAt: parsed.lastIndexedAt ?? null,
      revision: parsed.revision ?? 0,
    };
  } catch {
    return null;
  }
}

function writePersisted(snapshot: LibrarySnapshot): void {
  try {
    const payload: PersistedLibrary = {
      version: STORAGE_VERSION,
      settings: snapshot.settings,
      projects: snapshot.projects,
      assets: snapshot.assets,
      thumbnails: snapshot.thumbnails,
      lastIndexedAt: snapshot.lastIndexedAt,
      revision: snapshot.revision,
    };
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(payload));
  } catch {
    /* 存储被禁用（隐私模式）时退化为纯内存，不打断使用。 */
  }
}

export class AssetVaultStore {
  private snapshot: LibrarySnapshot = emptySnapshot();
  private readonly listeners = new Set<() => void>();
  private readonly timers = new Set<number>();
  private opened = false;

  getSnapshot = (): LibrarySnapshot => this.snapshot;

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };

  /* ---------------- 内部 ---------------- */

  private emit(): void {
    for (const listener of this.listeners) listener();
  }

  private commit(patch: Partial<LibrarySnapshot>, persist = true): void {
    this.snapshot = { ...this.snapshot, ...patch };
    if (persist) writePersisted(this.snapshot);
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
    this.commit({ status: "loading", error: null }, false);
    this.later(() => {
      try {
        const persisted = readPersisted();
        if (persisted) {
          this.commit({
            status: "ready",
            error: null,
            settings: persisted.settings,
            projects: persisted.projects,
            assets: persisted.assets,
            thumbnails: persisted.thumbnails,
            lastIndexedAt: persisted.lastIndexedAt,
            revision: persisted.revision + 1,
            scan: EMPTY_SCAN,
          });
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
            error: error instanceof Error ? error.message : String(error),
          },
          false,
        );
      }
    }, 240);
  }

  /** 重建索引：把演示库恢复成初始状态（真实实现应重扫所有绑定文件夹）。 */
  rebuildIndex(): void {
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

  /* ---------------- 设置 ---------------- */

  updateSettings(patch: Partial<LibrarySettings>): void {
    this.mutate((snapshot) => ({
      settings: { ...snapshot.settings, ...patch },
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

  deleteAssetsForever(ids: readonly string[]): number {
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

  /* ---------------- 导入 / 扫描 ---------------- */

  /**
   * 导入一批路径。
   *
   * mock 语义：把路径当文件名解析出类型与大小，已登记过的路径计入 skipped，
   * 忽略规则命中的计入 ignored；真实实现改为 `tauri-bridge.scanDirectory` +
   * `readFileMetadata`。
   */
  importPaths(
    request: ImportRequest,
    options: { ignoreRules?: readonly string[] } = {},
  ): ImportResult {
    this.assertReady();
    const ignoreRules = options.ignoreRules ?? this.snapshot.settings.ignoreRules;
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

  /** 扫描绑定文件夹：先跑一段可观察的进度，再走 importPaths。 */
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
        const result = this.importPaths({
          paths,
          projectId,
          role: "material",
          mode: this.snapshot.settings.importMode,
        });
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
