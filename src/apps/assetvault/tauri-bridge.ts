/**
 * 桌面端能力的唯一出口（**待 lead 接 Rust**）。
 *
 * 源应用靠 Flutter 侧直接碰磁盘：`file_scanner.dart`（递归扫描 + 忽略规则）、
 * `media_probe.dart`（尺寸/时长）、`thumbnail_service.dart`（缩略图落盘）、
 * `folder_watcher.dart`（监听增量）、`file_ops.dart`（打开/定位）。
 * Tauri 里这些必须是 Rust 命令，所以本文件：
 *
 * 1. 把每个能力定义成**一个**具体命令 + 具体入参/返回结构（下方 JSDoc 给签名的
 *    Rust 侧形状），页面只调这里的函数，不直接 `invoke`；
 * 2. 不在桌面宿主里（普通浏览器 / `vite dev`）时自动退回 mock，保证页面可跑；
 * 3. 返回值一律「已归一化」的类型，页面不需要知道 Rust 的 serde 命名。
 *
 * 命令名与参数（Rust 侧用 `#[tauri::command]`，参数名 snake_case，
 * Tauri 会自动把 JS 的 camelCase 转成 snake_case）：
 *
 * - `assetvault_pick_directory() -> Option<String>`
 * - `assetvault_pick_files() -> Vec<String>`
 * - `assetvault_scan_directory(root: String, recursive: bool, ignore: Vec<String>)
 *    -> Vec<ScannedEntry>`
 * - `assetvault_read_file_metadata(path: String) -> FileMetadata`
 * - `assetvault_generate_thumbnail(asset_id: String, path: String, kind: String,
 *    max_edge: u32) -> Option<ThumbnailMeta>`
 * - `assetvault_watch_library(roots: Vec<String>, ignore: Vec<String>) -> u64`
 * - `assetvault_unwatch_library(watch_id: u64) -> ()`
 * - `assetvault_open_path(path: String) -> ()`
 * - `assetvault_reveal_path(path: String) -> ()`
 *
 * 监听事件名：`assetvault://watch`，payload 为 `WatchEvent`（见下）。
 */

import { isTauriHost } from "@/lib/tauri-host";

import type { HostInstallLocation } from "./install-root";
import { assetTypeOf, type AssetType } from "./types";

/* ------------------------------------------------------------------ */
/* 命令名表（页面与 lead 对齐用）                                      */
/* ------------------------------------------------------------------ */

export const ASSETVAULT_COMMANDS = {
  pickDirectory: "assetvault_pick_directory",
  pickFiles: "assetvault_pick_files",
  scanDirectory: "assetvault_scan_directory",
  readFileMetadata: "assetvault_read_file_metadata",
  generateThumbnail: "assetvault_generate_thumbnail",
  watchLibrary: "assetvault_watch_library",
  unwatchLibrary: "assetvault_unwatch_library",
  openPath: "assetvault_open_path",
  revealPath: "assetvault_reveal_path",
  // Phase 1 新增（spec A–D）
  loadLibrary: "assetvault_load_library",
  saveLibrary: "assetvault_save_library",
  importPaths: "assetvault_import_paths",
  thumbDataUrl: "assetvault_thumb_data_url",
  mediaDataUrl: "assetvault_media_data_url",
  trashPaths: "assetvault_trash_paths",
  deletePaths: "assetvault_delete_paths",
  movePath: "assetvault_move_path",
  // Phase 2 新增（去重 / 库导出导入）
  findDuplicates: "assetvault_find_duplicates",
  deleteDuplicates: "assetvault_delete_duplicates",
  exportLibrary: "assetvault_export_library",
  importLibrary: "assetvault_import_library",
  // Phase 3 新增（全库缩略图重建）
  rebuildThumbnails: "assetvault_rebuild_thumbnails",
  // 安装位置（新库默认根跟随安装盘，见 install-root.ts）
  installLocation: "install_location",
} as const;

export const ASSETVAULT_WATCH_EVENT = "assetvault://watch";
/** 导入进度事件；payload 见 `ImportProgress`。 */
export const ASSETVAULT_IMPORT_PROGRESS_EVENT = "assetvault://import-progress";

/** 宿主是否提供真实实现；false 时全部走 mock。 */
export function bridgeAvailable(): boolean {
  return isTauriHost();
}

/* ------------------------------------------------------------------ */
/* 类型：与 Rust 结构体逐字段对应                                      */
/* ------------------------------------------------------------------ */

export interface ScanDirectoryArgs {
  root: string;
  recursive?: boolean;
  /** 忽略规则：目录名 / 通配（`*.tmp`）。 */
  ignore?: readonly string[];
}

export interface ScannedEntry {
  path: string;
  /** 文件名（含扩展名）。 */
  name: string;
  /** 字节；目录为 0。 */
  size: number;
  /** epoch ms。 */
  modifiedAt: number;
  isDirectory: boolean;
}

export interface FileMetadata {
  path: string;
  name: string;
  size: number;
  modifiedAt: number;
  createdAt: number;
  /** 图片/视频的像素尺寸；音频与文档为 null。 */
  width: number | null;
  height: number | null;
  /** 音视频时长；其余为 null。 */
  durationMs: number | null;
  /** 由 Rust 侧 mime_guess 给出，如 `video/mp4`。 */
  mime: string | null;
}

export interface ThumbnailRequest {
  assetId: string;
  path: string;
  kind: AssetType;
  /** 绝对路径的缩略图库根：结果落在 `<libraryRoot>/thumbs/<assetId>.webp`。 */
  libraryRoot: string;
  maxEdge?: number;
}

export interface ThumbnailMeta {
  assetId: string;
  /** 相对库根的缩略图路径，如 `thumbs/ast-0001.webp`。 */
  path: string;
  width: number;
  height: number;
  generatedAt: number;
}

export type WatchEvent =
  | { kind: "added"; path: string }
  | { kind: "modified"; path: string; size: number; modifiedAt: number }
  | { kind: "removed"; path: string };

export interface WatchArgs {
  roots: readonly string[];
  ignore: readonly string[];
}

export interface BridgeResult<T> {
  data: T;
  /** true 表示这是 mock 结果（页面上标注「演示数据」）。 */
  mocked: boolean;
}

/* ------------------------------------------------------------------ */
/* invoke 薄封装                                                       */
/* ------------------------------------------------------------------ */

async function invoke<T>(
  command: string,
  args?: Record<string, unknown>,
): Promise<T> {
  const module = await import("@tauri-apps/api/core");
  return module.invoke<T>(command, args);
}

/* ------------------------------------------------------------------ */
/* 目录选择（源 `pickDirectory` / FilePicker）                          */
/* ------------------------------------------------------------------ */

/**
 * 选择目录。返回 null 表示用户取消。
 * Rust：`assetvault_pick_directory() -> Option<String>`（rfd 或 tauri-plugin-dialog 的
 * 目录选择器，取第一个结果）。
 */
export async function pickDirectory(): Promise<BridgeResult<string | null>> {
  if (!bridgeAvailable()) {
    return { data: null, mocked: true };
  }
  const data = await invoke<string | null>(
    ASSETVAULT_COMMANDS.pickDirectory,
  );
  return { data: data ?? null, mocked: false };
}

/**
 * 选择若干文件（导入页的「选择文件」）。
 * Rust：`assetvault_pick_files() -> Vec<String>`（多选文件对话框，返回绝对路径）。
 */
export async function pickFiles(): Promise<BridgeResult<string[]>> {
  if (!bridgeAvailable()) {
    return { data: [], mocked: true };
  }
  const data = await invoke<string[] | null>(ASSETVAULT_COMMANDS.pickFiles);
  return { data: Array.isArray(data) ? data : [], mocked: false };
}

/* ------------------------------------------------------------------ */
/* 扫描目录（源 file_scanner.dart）                                     */
/* ------------------------------------------------------------------ */

const MOCK_SCAN_RESULT: readonly ScannedEntry[] = [
  { path: "D:\\Assets\\BrandRefresh\\KeyVisual\\主视觉-v3.png", name: "主视觉-v3.png", size: 8_412_160, modifiedAt: 0, isDirectory: false },
  { path: "D:\\Assets\\BrandRefresh\\KeyVisual\\延展-横版.jpg", name: "延展-横版.jpg", size: 3_204_512, modifiedAt: 0, isDirectory: false },
  { path: "D:\\Assets\\BrandRefresh\\Motion\\标识演绎.mp4", name: "标识演绎.mp4", size: 84_412_160, modifiedAt: 0, isDirectory: false },
  { path: "D:\\Assets\\BrandRefresh\\Motion\\转场-测试.mov", name: "转场-测试.mov", size: 21_204_512, modifiedAt: 0, isDirectory: false },
  { path: "D:\\Assets\\BrandRefresh\\Guideline\\色彩规范.pdf", name: "色彩规范.pdf", size: 1_204_512, modifiedAt: 0, isDirectory: false },
  { path: "D:\\Assets\\BrandRefresh\\Guideline\\字体授权说明.docx", name: "字体授权说明.docx", size: 84_512, modifiedAt: 0, isDirectory: false },
  { path: "D:\\Assets\\BrandRefresh\\Audio\\品牌音效.wav", name: "品牌音效.wav", size: 12_204_512, modifiedAt: 0, isDirectory: false },
  { path: "D:\\Assets\\BrandRefresh\\Source\\工程备份.zip", name: "工程备份.zip", size: 210_204_512, modifiedAt: 0, isDirectory: false },
];

/**
 * 递归扫描目录，返回可登记的文件条目（目录本身不进结果）。
 * Rust 侧要求：符号链接不跟随、忽略规则大小写不敏感、深度上限 32。
 */
export async function scanDirectory(
  args: ScanDirectoryArgs,
): Promise<BridgeResult<ScannedEntry[]>> {
  const now = Date.now();
  if (!bridgeAvailable()) {
    const root = args.root.replace(/[\\/]+$/, "");
    return {
      mocked: true,
      data: MOCK_SCAN_RESULT.map((entry, index) => ({
        ...entry,
        path: entry.path.replace(/^D:\\Assets\\BrandRefresh/, root),
        modifiedAt: now - (index + 1) * 36_00_000,
      })),
    };
  }
  const data = await invoke<ScannedEntry[]>(
    ASSETVAULT_COMMANDS.scanDirectory,
    {
      root: args.root,
      recursive: args.recursive ?? true,
      ignore: [...(args.ignore ?? [])],
    },
  );
  return { data, mocked: false };
}

/* ------------------------------------------------------------------ */
/* 读文件元数据（源 media_probe.dart）                                  */
/* ------------------------------------------------------------------ */

/**
 * 读取单个文件的元数据；文件不存在时抛错，调用方据此把资产标记为「丢失」。
 */
export async function readFileMetadata(
  path: string,
): Promise<BridgeResult<FileMetadata>> {
  const now = Date.now();
  if (!bridgeAvailable()) {
    const name = path.split(/[\\/]/).pop() ?? path;
    const type = assetTypeOf(path);
    return {
      mocked: true,
      data: {
        path,
        name,
        size: 1024 * (256 + (name.length * 31) % 8192),
        modifiedAt: now,
        createdAt: now,
        width: type === "image" ? 1920 : type === "video" ? 1080 : null,
        height: type === "image" ? 1080 : type === "video" ? 1920 : null,
        durationMs: type === "video" ? 18_000 : type === "audio" ? 62_000 : null,
        mime: null,
      },
    };
  }
  const data = await invoke<FileMetadata>(
    ASSETVAULT_COMMANDS.readFileMetadata,
    { path },
  );
  return { data, mocked: false };
}

/* ------------------------------------------------------------------ */
/* 缩略图（源 thumbnail_service.dart）                                  */
/* ------------------------------------------------------------------ */

/**
 * 生成/取回缩略图。返回 null 表示该类型不支持（audio/document/other 走图标占位）。
 * Rust 侧要求：图片用 image crate 缩放到 maxEdge，视频取首秒帧，结果写入
 * `<libraryRoot>/thumbs/<assetId>.webp`，返回相对路径。
 */
export async function generateThumbnail(
  request: ThumbnailRequest,
): Promise<BridgeResult<ThumbnailMeta | null>> {
  if (!bridgeAvailable()) {
    if (
      request.kind === "document" ||
      request.kind === "other" ||
      request.kind === "audio"
    ) {
      return { data: null, mocked: true };
    }
    return {
      mocked: true,
      data: {
        assetId: request.assetId,
        path: `thumbs/${request.assetId}.webp`,
        width: Math.min(request.maxEdge ?? 512, 512),
        height: 288,
        generatedAt: Date.now(),
      },
    };
  }
  const data = await invoke<ThumbnailMeta | null>(
    ASSETVAULT_COMMANDS.generateThumbnail,
    {
      assetId: request.assetId,
      path: request.path,
      kind: request.kind,
      libraryRoot: request.libraryRoot,
      maxEdge: request.maxEdge ?? 512,
    },
  );
  return { data: data ?? null, mocked: false };
}

/* ------------------------------------------------------------------ */
/* 监听文件夹（源 folder_watcher.dart）                                 */
/* ------------------------------------------------------------------ */

/**
 * 开始监听一组库根目录。
 *
 * 返回的 `stop()` 用于取消监听：桌面宿主内先 `assetvault_unwatch_library`，
 * 再解绑事件监听；mock 环境下只解绑（没有真实事件源）。
 */
export async function watchLibrary(
  args: WatchArgs,
  onEvent: (event: WatchEvent) => void,
): Promise<() => void> {
  if (!bridgeAvailable()) {
    return () => {
      /* mock：没有事件源，返回空取消函数。 */
    };
  }
  const [core, event] = await Promise.all([
    import("@tauri-apps/api/core"),
    import("@tauri-apps/api/event"),
  ]);
  const watchId = await core.invoke<number>(ASSETVAULT_COMMANDS.watchLibrary, {
    roots: [...args.roots],
    ignore: [...args.ignore],
  });
  const unlisten = await event.listen<WatchEvent>(
    ASSETVAULT_WATCH_EVENT,
    (payload) => onEvent(payload.payload),
  );
  return () => {
    unlisten();
    void core.invoke(ASSETVAULT_COMMANDS.unwatchLibrary, { watchId });
  };
}

/* ------------------------------------------------------------------ */
/* 文件操作（源 file_ops.dart）                                         */
/* ------------------------------------------------------------------ */

/** 用系统默认程序打开文件。 */
export async function openPath(path: string): Promise<boolean> {
  if (!bridgeAvailable()) return false;
  await invoke(ASSETVAULT_COMMANDS.openPath, { path });
  return true;
}

/** 在资源管理器中定位文件。 */
export async function revealPath(path: string): Promise<boolean> {
  if (!bridgeAvailable()) return false;
  await invoke(ASSETVAULT_COMMANDS.revealPath, { path });
  return true;
}
/* ------------------------------------------------------------------ */
/* Phase 1：库索引 / 递归导入 / 缩略图 data URL / 回收站与删除           */
/* ------------------------------------------------------------------ */

/** `assetvault://import-progress` 的 payload（每 50 条或结束时发一次）。 */
export interface ImportProgress {
  done: number;
  total: number;
  /** 当前处理的源路径；结束事件为 null。 */
  current: string | null;
  imported: number;
  failed: number;
}

/** Rust `ImportedFile`（`#[serde(rename_all = "camelCase")]`）。 */
export interface ImportedFile {
  /** 稳定资产 ID：同一路径 + 大小 + mtime 重复导入结果一致。 */
  assetId: string;
  /** 登记进索引的路径（copy 模式下是 `<root>/imports/...`）。 */
  path: string;
  sourcePath: string;
  name: string;
  size: number;
  modifiedAt: number;
  createdAt: number;
  width: number | null;
  height: number | null;
  durationMs: number | null;
  mime: string | null;
  /** 相对库根的缩略图路径，如 `thumbs/av/av-0123.webp`。 */
  thumbPath: string | null;
  thumbWidth: number | null;
  thumbHeight: number | null;
  copied: boolean;
}

export interface ImportFailureInfo {
  path: string;
  error: string;
}

export interface ImportSummary {
  items: ImportedFile[];
  failed: ImportFailureInfo[];
  totalBytes: number;
  thumbnails: number;
  copied: number;
  /** 被忽略规则挡下的顶层文件数。 */
  ignored: number;
  tookMs: number;
}

export interface ImportPathsArgs {
  /** 库根：缩略图写进 `<root>/thumbs/`，copy 模式落到 `<root>/imports/`。 */
  root: string;
  paths: readonly string[];
  projectId?: string | null;
  /** true = 复制进库；false = 只登记原路径。 */
  copy?: boolean;
  ignore?: readonly string[];
}

export interface PathMove {
  from: string;
  to: string;
}

export interface TrashReport {
  moved: PathMove[];
  failed: ImportFailureInfo[];
}

export interface DeleteReport {
  deleted: number;
  failed: ImportFailureInfo[];
}

function hashString(value: string): number {
  let hash = 0;
  for (let index = 0; index < value.length; index += 1) {
    hash = (hash * 31 + value.charCodeAt(index)) | 0;
  }
  return hash;
}

function mockImportSummary(args: ImportPathsArgs): ImportSummary {
  const now = Date.now();
  const items: ImportedFile[] = args.paths
    .map((raw) => raw.trim())
    .filter((path) => path.length > 0)
    .map((path, index) => {
      const name = path.split(/[\\/]/).pop() ?? path;
      const type = assetTypeOf(path);
      return {
        assetId: `av-demo-${(hashString(path) >>> 0).toString(36)}`,
        path,
        sourcePath: path,
        name,
        size: 256 * 1024 + ((name.length * 7919) % (9 * 1024 * 1024)),
        modifiedAt: now - index * 36_00_000,
        createdAt: now,
        width: type === "image" ? 1920 : null,
        height: type === "image" ? 1080 : null,
        durationMs: type === "video" ? 18_000 : null,
        mime: null,
        thumbPath: null,
        thumbWidth: null,
        thumbHeight: null,
        copied: false,
      };
    });
  return {
    items,
    failed: [],
    totalBytes: items.reduce((sum, item) => sum + item.size, 0),
    thumbnails: 0,
    copied: 0,
    ignored: 0,
    tookMs: 0,
  };
}

/**
 * 递归导入：目录展开、stat、缩略图、copy 模式复制，全部在 Rust 里做。
 * 进度经 `assetvault://import-progress` 事件推送；浏览器里退回 mock。
 */
export async function importPaths(
  args: ImportPathsArgs,
  onProgress?: (progress: ImportProgress) => void,
): Promise<BridgeResult<ImportSummary>> {
  if (!bridgeAvailable()) {
    return { data: mockImportSummary(args), mocked: true };
  }
  let unlisten: (() => void) | undefined;
  try {
    if (onProgress) {
      const { listen } = await import("@tauri-apps/api/event");
      unlisten = await listen<ImportProgress>(
        ASSETVAULT_IMPORT_PROGRESS_EVENT,
        (event) => onProgress(event.payload),
      );
    }
    const data = await invoke<ImportSummary>(ASSETVAULT_COMMANDS.importPaths, {
      root: args.root,
      paths: [...args.paths],
      projectId: args.projectId ?? null,
      copy: args.copy ?? false,
      ignore: [...(args.ignore ?? [])],
    });
    return { data, mocked: false };
  } finally {
    unlisten?.();
  }
}

/** 读 `<root>/assetvault-library.json`；不存在返回 null（首次打开库）。 */
export async function loadLibrary(root: string): Promise<string | null> {
  if (!bridgeAvailable()) return null;
  const data = await invoke<string | null>(ASSETVAULT_COMMANDS.loadLibrary, {
    root,
  });
  return data ?? null;
}

/** 原子写库文件（临时文件 + rename）。返回 false 表示宿主不可用。 */
export async function saveLibrary(root: string, json: string): Promise<boolean> {
  if (!bridgeAvailable()) return false;
  await invoke<null>(ASSETVAULT_COMMANDS.saveLibrary, { root, json });
  return true;
}
/**
 * 安装位置（exe / 安装目录 / 新库默认根）。宿主不可用或命令失败返回 null。
 * Rust：install_location() -> { exe, installDir, defaultLibraryRoot }。
 */
export async function installLocation(): Promise<HostInstallLocation | null> {
  if (!bridgeAvailable()) return null;
  try {
    const data = await invoke<HostInstallLocation | null>(
      ASSETVAULT_COMMANDS.installLocation,
    );
    return data && typeof data.installDir === "string" ? data : null;
  } catch {
    return null;
  }
}

/** 新库默认根 <安装盘>:\AssetVault\Library；取不到返回 null（回退旧默认根）。 */
export async function defaultLibraryRoot(): Promise<string | null> {
  return (await installLocation())?.defaultLibraryRoot ?? null;
}

/** 缩略图转 data URL（`data:image/webp;base64,...`）；不可用返回 null。 */
export async function thumbDataUrl(path: string): Promise<string | null> {
  if (!bridgeAvailable()) return null;
  const data = await invoke<string | null>(
    ASSETVAULT_COMMANDS.thumbDataUrl,
    { path },
  );
  return data ?? null;
}

/** 预览用：读源文件转 data URL（图片/视频/音频）；超过 maxBytes 或宿主不可用返回 null。 */
export async function mediaDataUrl(
  path: string,
  maxBytes = 0,
): Promise<string | null> {
  if (!bridgeAvailable()) return null;
  const data = await invoke<string | null>(
    ASSETVAULT_COMMANDS.mediaDataUrl,
    { path, maxBytes },
  );
  return data ?? null;
}

/** 真移动到 `<root>/trash/<批次>/`；返回 from→to 映射，前端据此改索引路径。 */
export async function trashPaths(
  root: string,
  paths: readonly string[],
): Promise<BridgeResult<TrashReport>> {
  if (!bridgeAvailable()) {
    return { data: { moved: [], failed: [] }, mocked: true };
  }
  const data = await invoke<TrashReport>(ASSETVAULT_COMMANDS.trashPaths, {
    root,
    paths: [...paths],
  });
  return { data, mocked: false };
}

/** 彻底删除（不可撤销）；Rust 侧有盘符根/系统目录护栏。 */
export async function deletePaths(
  paths: readonly string[],
): Promise<BridgeResult<DeleteReport>> {
  if (!bridgeAvailable()) {
    return { data: { deleted: 0, failed: [] }, mocked: true };
  }
  const data = await invoke<DeleteReport>(ASSETVAULT_COMMANDS.deletePaths, {
    paths: [...paths],
  });
  return { data, mocked: false };
}

/** 把文件移动到指定目标（回收站还原用）；返回最终落点。 */
export async function movePath(
  from: string,
  to: string,
): Promise<BridgeResult<string | null>> {
  if (!bridgeAvailable()) return { data: null, mocked: true };
  const data = await invoke<string>(ASSETVAULT_COMMANDS.movePath, {
    from,
    to,
  });
  return { data: data ?? null, mocked: false };
}

/* ------------------------------------------------------------------ */
/* Phase 2：重复项检测 / 库导出导入                                    */
/* ------------------------------------------------------------------ */

export interface DuplicateFile {
  assetId: string;
  path: string;
  size: number;
  /** epoch ms。 */
  modifiedAt: number;
}

export interface DuplicateGroup {
  /** FNV-1a 128bit 的 32 位十六进制串。 */
  key: string;
  /** 组内单个文件字节数。 */
  size: number;
  /** 只留一份可回收的字节数。 */
  reclaimable: number;
  /** 修改时间新的在前。 */
  files: DuplicateFile[];
}

export interface DeleteDuplicatesReport {
  removed: number;
  kept: number;
  /** 清理后的库 JSON；前端直接 adopt。 */
  libraryJson: string;
}

export interface LibraryExportReport {
  path: string;
  bytes: number;
  assets: number;
  projects: number;
  thumbnails: number;
  thumbFiles: number;
  thumbBytes: number;
  skippedThumbs: number;
}

export interface LibraryImportReport {
  mode: "merge" | "replace";
  merged: number;
  skipped: number;
  assets: number;
  projects: number;
  thumbnails: number;
  thumbFiles: number;
  backupPath: string | null;
  libraryJson: string;
}

/** 采样哈希分组（头/中/尾各 64KB，FNV-1a 128bit）；宿主不可用时返回空数组。 */
export async function findDuplicates(
  root: string,
): Promise<BridgeResult<DuplicateGroup[]>> {
  if (!bridgeAvailable()) return { data: [], mocked: true };
  const data = await invoke<DuplicateGroup[]>(
    ASSETVAULT_COMMANDS.findDuplicates,
    { root },
  );
  return { data: data ?? [], mocked: false };
}

/** 按 id 从索引清理重复项（磁盘文件保留）；返回清理后的库 JSON。 */
export async function deleteDuplicates(
  root: string,
  keep: readonly string[],
  remove: readonly string[],
): Promise<BridgeResult<DeleteDuplicatesReport | null>> {
  if (!bridgeAvailable()) return { data: null, mocked: true };
  const data = await invoke<DeleteDuplicatesReport>(
    ASSETVAULT_COMMANDS.deleteDuplicates,
    { root, keep: [...keep], delete: [...remove] },
  );
  return { data: data ?? null, mocked: false };
}

/** 导出库 JSON + 缩略图到目标目录。 */
export async function exportLibrary(
  root: string,
  destDir: string,
): Promise<BridgeResult<LibraryExportReport | null>> {
  if (!bridgeAvailable()) return { data: null, mocked: true };
  const data = await invoke<LibraryExportReport>(
    ASSETVAULT_COMMANDS.exportLibrary,
    { root, destDir },
  );
  return { data: data ?? null, mocked: false };
}

/** 从导出的库 JSON 导入；merge 并集去重，replace 先备份旧库。 */
export async function importLibrary(
  root: string,
  srcJson: string,
  mode: "merge" | "replace",
): Promise<BridgeResult<LibraryImportReport | null>> {
  if (!bridgeAvailable()) return { data: null, mocked: true };
  const data = await invoke<LibraryImportReport>(
    ASSETVAULT_COMMANDS.importLibrary,
    { root, srcJson, mode },
  );
  return { data: data ?? null, mocked: false };
}

/* ------------------------------------------------------------------ */
/* Phase 3：全库缩略图重建                                             */
/* ------------------------------------------------------------------ */

export interface ThumbRebuildReport {
  scanned: number;
  rebuilt: number;
  skipped: number;
  failed: number;
  /** 逐条明细（中文），已由 Rust 截断到 40 条。 */
  details: string[];
}

/**
 * 遍历库内未删除资产，为缺失的缩略图重建（`thumbs/<id>.webp`），
 * 并把新的 `thumbPath` 写回 `<root>/assetvault-library.json`。
 */
export async function rebuildThumbnails(
  root: string,
): Promise<BridgeResult<ThumbRebuildReport>> {
  if (!bridgeAvailable()) {
    return {
      data: {
        scanned: 0,
        rebuilt: 0,
        skipped: 0,
        failed: 0,
        details: ["浏览器环境没有真实缩略图。"],
      },
      mocked: true,
    };
  }
  const data = await invoke<ThumbRebuildReport>(
    ASSETVAULT_COMMANDS.rebuildThumbnails,
    { root },
  );
  return {
    data:
      data ?? { scanned: 0, rebuilt: 0, skipped: 0, failed: 0, details: [] },
    mocked: false,
  };
}
