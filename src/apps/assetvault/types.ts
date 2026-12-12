/**
 * AssetVault 移植版的数据契约。
 *
 * 对应源仓库 `lib/core/models/{asset,project,query,enums}.dart`：字段名与语义一一照搬，
 * 只把 Dart 的 `int id` 换成 `string`、把 `DateTime.millisecondsSinceEpoch` 保持为 number，
 * 以便 localStorage 里的 JSON 索引与将来的 Rust 命令返回同构。
 *
 * 本文件不引入任何 React / UI 依赖，纯数据层。
 */

/* ------------------------------------------------------------------ */
/* 枚举（源 enums.dart）                                               */
/* ------------------------------------------------------------------ */

/** 资产类型：视频 / 图片 / 音频 / 文档 / 其他。 */
export type AssetType = "video" | "image" | "audio" | "document" | "other";

/** 资产角色：素材 / 产出 / 资料 / 未归类。 */
export type AssetRole = "material" | "output" | "reference" | "uncategorized";

/** 智能视图：全部 / 未归类 / 最近添加 / 收藏项目 / 回收站。 */
export type SmartView = "all" | "uncategorized" | "recent" | "favorites" | "trash";

/** 排序字段：名称 / 大小 / 修改时间 / 加入时间。 */
export type SortField = "name" | "size" | "modifiedAt" | "addedAt";

/** 浏览视图：卡片网格 / 紧凑列表。 */
export type ViewMode = "grid" | "list";

/** 导入方式：就地引用 / 导入副本。 */
export type ImportMode = "reference" | "copy";

/** 内容密度：紧凑 / 标准 / 宽松。 */
export type Density = "compact" | "standard" | "relaxed";

/** 浏览页分组方式（spec Phase 2：「分组」视图）。 */
export type GroupMode = "none" | "project" | "type" | "folder";

/** 库数据的加载状态。 */
export type LoadState = "idle" | "loading" | "ready" | "error";

/* ------------------------------------------------------------------ */
/* 模型（源 asset.dart / project.dart）                                */
/* ------------------------------------------------------------------ */

export interface Asset {
  id: string;
  projectId: string | null;
  path: string;
  originalName: string;
  alias: string | null;
  note: string | null;
  /** 标签已归一化（去空白、去重、保序），与 Dart 的 `tagList` 等价。 */
  tags: string[];
  type: AssetType;
  role: AssetRole;
  /** 字节。 */
  size: number;
  /** epoch ms。 */
  modifiedAt: number;
  /** epoch ms。 */
  addedAt: number;
  width: number | null;
  height: number | null;
  durationMs: number | null;
  thumbPath: string | null;
  /**
   * 移入回收站前的原路径（spec D：真移动后靠它还原）。
   * 未移动过 / 从未进过回收站时为 null 或缺失。
   */
  previousPath?: string | null;
  isMissing: boolean;
  isDeleted: boolean;
  deletedAt: number | null;
}

export interface Project {
  id: string;
  parentId: string | null;
  name: string;
  description: string | null;
  coverAssetId: string | null;
  /** 绑定到磁盘的文件夹；绑定后可扫描与监听。 */
  folderPath: string | null;
  isFavorite: boolean;
  isPinned: boolean;
  isDeleted: boolean;
  deletedAt: number | null;
  sortOrder: number;
  createdAt: number;
  updatedAt: number;
}

/** 项目树的扁平化节点（源 `ProjectNode`）。 */
export interface ProjectNode {
  project: Project;
  depth: number;
  children: ProjectNode[];
}

/* ------------------------------------------------------------------ */
/* 查询（源 query.dart）                                               */
/* ------------------------------------------------------------------ */

export interface AssetQuery {
  projectId?: string | null;
  includeDescendants?: boolean;
  /** 收藏视图用：限定到一组项目。 */
  projectIds?: readonly string[] | null;
  addedAfter?: number | null;
  smartView?: SmartView | null;
  search?: string;
  type?: AssetType | null;
  role?: AssetRole | null;
  sortField?: SortField;
  ascending?: boolean;
  trashOnly?: boolean;
  offset?: number;
  limit?: number;
}

export interface AssetPage {
  items: Asset[];
  total: number;
  /** 已取到的条数是否等于总数（源 `hasMore`）。 */
  hasMore: boolean;
}

/* ------------------------------------------------------------------ */
/* 库设置 / 索引状态（源 settings_store.dart + database schema）        */
/* ------------------------------------------------------------------ */

export interface LibrarySettings {
  /** 库根目录：元数据与缩略图存放处。 */
  root: string;
  /** 忽略规则：目录名或 glob（如 `node_modules`、`*.tmp`）。 */
  ignoreRules: string[];
  /** 缩略图长边尺寸（px）。 */
  thumbnailSize: number;
  /** 是否监听已绑定文件夹的磁盘变更。 */
  watchFolders: boolean;
  /** 上次使用的导入方式。 */
  importMode: ImportMode;
  /** 上次的浏览视图（spec E：视图状态落盘，重开窗口原样恢复）。 */
  lastView: LibraryViewState | null;
  /** 上次导入/回收站操作的确认偏好（spec D：默认真移动、真删除）。 */
  trashOptions: TrashOptions | null;
}

/** 素材库浏览视图的可持久化片段。 */
export interface LibraryViewState {
  smartView: SmartView;
  /** 选中项目时 `smartView` 固定为 "all"。 */
  projectId: string | null;
  search: string;
  type: AssetType | "all";
  role: AssetRole | "all";
  sortField: SortField;
  ascending: boolean;
  view: ViewMode;
  density: Density;
  /** Phase 2：分组方式；旧数据缺失时按 "none" 处理。 */
  groupBy: GroupMode;
}

/**
 * 回收站/删除的行为偏好（spec D）。
 * - `move`：把文件真移动到 `<root>/trash/`，索引记下新路径，可还原回原位置；
 * - `index`：只把索引标成已删除，文件留在原地（旧行为，作为显式选项保留）。
 */
export interface TrashOptions {
  mode: "move" | "index";
  /** 彻底删除时是否连文件一起删。 */
  deleteFilesOnPurge: boolean;
}

export interface ScanProgress {
  running: boolean;
  /** 已扫描的条目数。 */
  scanned: number;
  /** 命中的可登记文件数。 */
  found: number;
  imported: number;
  skipped: number;
  /** 当前正在处理的路径。 */
  currentPath: string | null;
  /** 最近一次失败原因。 */
  error: string | null;
}

export interface IndexStatus {
  assets: number;
  projects: number;
  trashed: number;
  missing: number;
  /** 出现过的不同标签数。 */
  tags: number;
  thumbnails: number;
  lastIndexedAt: number | null;
  /** 每次写入递增，用于告诉 UI「索引已变化」。 */
  revision: number;
}

export interface ImportRequest {
  /** 文件或文件夹的绝对路径；文件夹按递归扫描处理。 */
  paths: string[];
  projectId: string | null;
  role: AssetRole;
  mode: ImportMode;
}

export interface ImportResult {
  imported: number;
  skipped: number;
  failed: number;
  /** 被忽略规则挡下的条目数。 */
  ignored: number;
  /** 每个失败条目的原因（spec B：失败要让用户看见）。 */
  failures?: readonly ImportFailure[];
  /** 本次导入读到的总字节数（真实 stat 之和）。 */
  totalBytes?: number;
  /** 成功生成缩略图的文件数。 */
  thumbnails?: number;
  /** copy 模式下真正复制到 `<root>/imports/` 的文件数。 */
  copied?: number;
  /** 宿主耗时（ms）；浏览器预览为 0。 */
  tookMs?: number;
}

/** 单个导入失败项。 */
export interface ImportFailure {
  path: string;
  error: string;
}

/* ------------------------------------------------------------------ */
/* 缩略图 / 磁盘端数据（源 thumbnail_service.dart + media_probe.dart）  */
/* ------------------------------------------------------------------ */

export interface ThumbnailRef {
  assetId: string;
  /** 空表示缩略图尚未生成 / 宿主不提供，UI 退化为类型图标。 */
  path: string | null;
  width: number;
  height: number;
  generatedAt: number;
}

export interface LibrarySnapshot {
  status: LoadState;
  error: string | null;
  settings: LibrarySettings;
  projects: Project[];
  assets: Asset[];
  thumbnails: Record<string, ThumbnailRef>;
  scan: ScanProgress;
  lastIndexedAt: number | null;
  revision: number;
  /** 最近一次落盘失败的原因；null 表示上次保存成功（spec A：错误必须可见）。 */
  persistError: string | null;
  /** 上次成功写入 `<root>/assetvault-library.json` 的时间。 */
  lastSavedAt: number | null;
}

/* ------------------------------------------------------------------ */
/* 文案表（源 lib/l10n/app_zh.arb，逐条对齐）                           */
/* ------------------------------------------------------------------ */

export const ASSET_TYPE_LABEL: Record<AssetType, string> = {
  video: "视频",
  image: "图片",
  audio: "音频",
  document: "文档",
  other: "其他",
};

export const ASSET_ROLE_LABEL: Record<AssetRole, string> = {
  material: "素材",
  output: "产出",
  reference: "资料",
  uncategorized: "未归类",
};

export const SMART_VIEW_LABEL: Record<SmartView, string> = {
  all: "全部资产",
  uncategorized: "未归类",
  recent: "最近添加",
  favorites: "收藏项目",
  trash: "回收站",
};

export const SORT_FIELD_LABEL: Record<SortField, string> = {
  name: "名称",
  size: "大小",
  modifiedAt: "修改时间",
  addedAt: "加入时间",
};

export const DENSITY_LABEL: Record<Density, string> = {
  compact: "紧凑",
  standard: "标准",
  relaxed: "宽松",
};

export const GROUP_MODE_LABEL: Record<GroupMode, string> = {
  none: "不分组",
  project: "按项目",
  type: "按类型",
  folder: "按文件夹",
};

export const IMPORT_MODE_LABEL: Record<ImportMode, string> = {
  reference: "就地引用",
  copy: "导入副本",
};

export const IMPORT_MODE_HINT: Record<ImportMode, string> = {
  reference: "只记录文件位置，不复制文件。",
  copy: "把文件复制到素材库目录后引用副本。",
};

/** 「最近添加」视图的时间窗口，与源 `_recentWindowMs` 一致（30 天）。 */
export const RECENT_WINDOW_MS = 30 * 24 * 60 * 60 * 1000;

/** 单页条数，与源 `BaseTokens.pageSize` 对齐。 */
export const PAGE_SIZE = 200;

/** 浏览器一次渲染的批次（滚动到底再追加），避免一次画 200 张卡片。 */
export const VIEW_BATCH = 48;

/* ------------------------------------------------------------------ */
/* 扩展名分类（源 enums.dart 的 AssetType.fromExtension）              */
/* ------------------------------------------------------------------ */

const TYPE_BY_EXTENSION: Record<string, AssetType> = {
  mp4: "video",
  mov: "video",
  mkv: "video",
  avi: "video",
  wmv: "video",
  flv: "video",
  webm: "video",
  m4v: "video",
  mpg: "video",
  mpeg: "video",
  png: "image",
  jpg: "image",
  jpeg: "image",
  gif: "image",
  bmp: "image",
  webp: "image",
  tif: "image",
  tiff: "image",
  svg: "image",
  ico: "image",
  heic: "image",
  avif: "image",
  mp3: "audio",
  wav: "audio",
  flac: "audio",
  aac: "audio",
  ogg: "audio",
  m4a: "audio",
  wma: "audio",
  opus: "audio",
  pdf: "document",
  doc: "document",
  docx: "document",
  xls: "document",
  xlsx: "document",
  ppt: "document",
  pptx: "document",
  txt: "document",
  md: "document",
  rtf: "document",
  csv: "document",
  json: "document",
  xml: "document",
  yaml: "document",
  yml: "document",
  epub: "document",
};

/** 取小写扩展名，不含点；没有扩展名时返回空串。 */
export function extensionOf(path: string): string {
  const slash = Math.max(path.lastIndexOf("/"), path.lastIndexOf("\\"));
  const dot = path.lastIndexOf(".");
  if (dot <= slash + 1) return "";
  return path.slice(dot + 1).toLowerCase();
}

/** 与源 `AssetType.fromExtension` 等价，未知扩展名归入 other。 */
export function assetTypeOf(path: string): AssetType {
  return TYPE_BY_EXTENSION[extensionOf(path)] ?? "other";
}

/** 归一化标签：去首尾空白与 `#`、大小写不敏感去重、保序。 */
export function normalizeTags(tags: readonly string[]): string[] {
  const seen = new Set<string>();
  const result: string[] = [];
  for (const raw of tags) {
    const next = raw.trim().replace(/^#+/, "").trim();
    if (!next) continue;
    const key = next.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    result.push(next);
  }
  return result;
}

/** 展示名：有别名用别名，否则用原文件名（源 `Asset.displayName`）。 */
export function displayName(asset: Asset): string {
  return asset.alias && asset.alias.trim().length > 0
    ? asset.alias
    : asset.originalName;
}

/** 「所属项目」的展示文案：未归类时返回 null。 */
export function projectNameOf(
  projects: readonly Project[],
  projectId: string | null,
): string | null {
  if (!projectId) return null;
  return projects.find((project) => project.id === projectId)?.name ?? null;
}

/**
 * 搜索命中：名称 / 别名 / 备注 / 任意标签，大小写不敏感
 * （源 `AssetRepository` 的 LIKE 条件）。
 */
export function matchesSearch(asset: Asset, rawKeyword: string): boolean {
  const keyword = rawKeyword.trim().toLowerCase();
  if (!keyword) return true;
  if (asset.originalName.toLowerCase().includes(keyword)) return true;
  if (asset.alias && asset.alias.toLowerCase().includes(keyword)) return true;
  if (asset.note && asset.note.toLowerCase().includes(keyword)) return true;
  return asset.tags.some((tag) => tag.toLowerCase().includes(keyword));
}
