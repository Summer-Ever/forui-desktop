/**
 * AssetVault · 素材库（源 `features/browser/asset_browser.dart` +
 * `browser_toolbar.dart` + `inspector/inspector_panel.dart` + `sidebar/project_sidebar.dart`）。
 *
 * 布局对齐源应用的三段式：左侧项目/智能视图 → 中间工具栏 + 资产网格/列表 →
 * 右侧检查器抽屉（Sheet）。全部数据来自 `AssetVaultStore`（本地索引模型），
 * 文件系统能力一律经 `tauri-bridge` 留待 Rust 接入。
 */

import * as React from "react";
import {
  ArrowUpDown,
  ChevronDown,
  ChevronRight,
  ExternalLink,
  FileQuestion,
  FileText,
  Film,
  FilterX,
  Folder,
  FolderOpen,
  FolderPlus,
  FolderSearch,
  Image as ImageIcon,
  LayoutGrid,
  List,
  Music,
  Plus,
  RefreshCw,
  RotateCcw,
  ScanLine,
  Search,
  Star,
  Tags,
  Trash2,
} from "lucide-react";

import { SectionHeader } from "@/components/section-header";
import { Alert } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { ContextMenu, type ContextMenuItem } from "@/components/ui/context-menu";
import { Empty } from "@/components/ui/empty";
import { Input } from "@/components/ui/input";
import { Progress } from "@/components/ui/progress";
import { SegmentedControl } from "@/components/ui/segmented";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Separator } from "@/components/ui/separator";
import { Sheet } from "@/components/ui/sheet";
import { Skeleton } from "@/components/ui/skeleton";
import { TagInput } from "@/components/ui/tag-input";
import { Textarea } from "@/components/ui/textarea";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import { notify } from "@/lib/notify";
import { cn } from "@/lib/utils";

import {
  formatBytes,
  formatDateTime,
  formatDimensions,
  formatDuration,
  shortenPath,
} from "@/apps/assetvault/format";
import {
  assetVaultStore,
  buildProjectTree,
  flattenTree,
  runQuery,
  useAssetQuery,
  useLibrary,
} from "@/apps/assetvault/library-store";
import { openPath, revealPath } from "@/apps/assetvault/tauri-bridge";
import { PreviewLightbox } from "@/apps/assetvault/preview-lightbox";
import { useHostDrop } from "@/apps/assetvault/use-host-drop";
import { useAssetThumbnail } from "@/apps/assetvault/use-thumbnail";
import {
  ASSET_ROLE_LABEL,
  ASSET_TYPE_LABEL,
  DENSITY_LABEL,
  PAGE_SIZE,
  SORT_FIELD_LABEL,
  VIEW_BATCH,
  displayName,
  projectNameOf,
  type Asset,
  type AssetRole,
  type AssetType,
  type Density,
  type LibraryViewState,
  type Project,
  type SmartView,
  type SortField,
  type ViewMode,
} from "@/apps/assetvault/types";

/* ------------------------------------------------------------------ */
/* 常量                                                                */
/* ------------------------------------------------------------------ */

const GRID_MIN_WIDTH: Record<Density, number> = {
  compact: 148,
  standard: 200,
  relaxed: 264,
};

const SMART_VIEWS: readonly {
  value: SmartView;
  label: string;
  icon: React.ReactNode;
}[] = [
  { value: "all", label: "全部资产", icon: <LayoutGrid className="size-3.5" /> },
  { value: "uncategorized", label: "未归类", icon: <FolderQuestion /> },
  { value: "recent", label: "最近添加", icon: <ScanLine className="size-3.5" /> },
  { value: "favorites", label: "收藏项目", icon: <Star className="size-3.5" /> },
  { value: "trash", label: "回收站", icon: <Trash2 className="size-3.5" /> },
];

/** 只是把未归类图标包一层，避免在常量里写一长串 className。 */
function FolderQuestion() {
  return <FolderSearch className="size-3.5" />;
}

const TYPE_OPTIONS: readonly { value: AssetType | "all"; label: string }[] = [
  { value: "all", label: "全部类型" },
  ...(Object.keys(ASSET_TYPE_LABEL) as AssetType[]).map((value) => ({
    value,
    label: ASSET_TYPE_LABEL[value],
  })),
];

const ROLE_OPTIONS: readonly { value: AssetRole | "all"; label: string }[] = [
  { value: "all", label: "全部角色" },
  ...(Object.keys(ASSET_ROLE_LABEL) as AssetRole[]).map((value) => ({
    value,
    label: ASSET_ROLE_LABEL[value],
  })),
];

const SORT_OPTIONS = (Object.keys(SORT_FIELD_LABEL) as SortField[]).map(
  (value) => ({ value, label: SORT_FIELD_LABEL[value] }),
);

const NONE_VALUE = "__none__";
const KEEP_VALUE = "__keep__";

/* ------------------------------------------------------------------ */
/* 页面                                                                */
/* ------------------------------------------------------------------ */

export function AssetVaultBrowserPage() {
  const library = useLibrary();

  // 首屏打开本地索引（幂等；其他 AssetVault 页面也会调用）。
  React.useEffect(() => {
    assetVaultStore.open();
  }, []);

  const [smartView, setSmartView] = React.useState<SmartView>("all");
  const [projectId, setProjectId] = React.useState<string | null>(null);
  const [search, setSearch] = React.useState("");
  const [type, setType] = React.useState<AssetType | "all">("all");
  const [role, setRole] = React.useState<AssetRole | "all">("all");
  const [sortField, setSortField] = React.useState<SortField>("addedAt");
  const [ascending, setAscending] = React.useState(false);
  const [view, setView] = React.useState<ViewMode>("grid");
  const [density, setDensity] = React.useState<Density>("standard");
  const [limit, setLimit] = React.useState(PAGE_SIZE);
  const [expanded, setExpanded] = React.useState<ReadonlySet<string>>(
    () => new Set(),
  );
  const [selectedIds, setSelectedIds] = React.useState<string[]>([]);
  const [activeId, setActiveId] = React.useState<string | null>(null);
  const [inspectorOpen, setInspectorOpen] = React.useState(false);
  const [previewId, setPreviewId] = React.useState<string | null>(null);
  /** Shift 区间选择的锚点（最后一次无修饰点击的资产）。 */
  const anchorRef = React.useRef<string | null>(null);
  const viewRestoredRef = React.useRef(false);

  const tree = React.useMemo(
    () => buildProjectTree(library.projects),
    [library.projects],
  );
  const projectRows = React.useMemo(
    () => flattenTree(tree, expanded),
    [tree, expanded],
  );

  const page = useAssetQuery({
    smartView: smartView === "all" ? undefined : smartView,
    projectId: projectId ?? undefined,
    includeDescendants: true,
    search: search.trim(),
    type: type === "all" ? undefined : type,
    role: role === "all" ? undefined : role,
    sortField,
    ascending,
    offset: 0,
    limit,
  });

  const counts = React.useMemo(() => {
    const totalOf = (query: Parameters<typeof runQuery>[1]) =>
      runQuery(library, { ...query, limit: 0 }).total;
    const perProject = new Map<string, number>();
    for (const project of library.projects) {
      if (project.isDeleted) continue;
      perProject.set(project.id, totalOf({ projectId: project.id }));
    }
    return {
      all: totalOf({}),
      uncategorized: totalOf({ smartView: "uncategorized" }),
      recent: totalOf({ smartView: "recent" }),
      favorites: totalOf({ smartView: "favorites" }),
      trash: totalOf({ smartView: "trash" }),
      perProject,
    };
  }, [library]);

  const filtered = Boolean(search.trim()) || type !== "all" || role !== "all";

  /* ---------------- 选中维护 ---------------- */

  React.useEffect(() => {
    setSelectedIds((previous) => {
      const alive = new Set(library.assets.map((asset) => asset.id));
      const next = previous.filter((id) => alive.has(id));
      return next.length === previous.length ? previous : next;
    });
  }, [library.assets]);

  const selectedSet = React.useMemo(
    () => new Set(selectedIds),
    [selectedIds],
  );
  const activeAsset = React.useMemo(
    () => library.assets.find((asset) => asset.id === activeId) ?? null,
    [activeId, library.assets],
  );
  const selectedAssets = React.useMemo(
    () => library.assets.filter((asset) => selectedSet.has(asset.id)),
    [library.assets, selectedSet],
  );

  const { activeDraft, setActiveDraft } = useInspectorDraft(activeAsset);

  const previewAsset = React.useMemo(
    () => library.assets.find((asset) => asset.id === previewId) ?? null,
    [previewId, library.assets],
  );

  /* ---------------- 视图状态落盘（spec E） ---------------- */

  // 首次 ready：用 settings.lastView 恢复上次的视图/筛选/密度。
  React.useEffect(() => {
    if (viewRestoredRef.current || library.status !== "ready") return;
    viewRestoredRef.current = true;
    const last = library.settings.lastView;
    if (!last) return;
    if (last.smartView) setSmartView(last.smartView);
    setProjectId(last.projectId ?? null);
    if (last.search) setSearch(last.search);
    if (last.type) setType(last.type);
    if (last.role) setRole(last.role);
    if (last.sortField) setSortField(last.sortField);
    if (typeof last.ascending === "boolean") setAscending(last.ascending);
    if (last.view) setView(last.view);
    if (last.density) setDensity(last.density);
  }, [library.settings.lastView, library.status]);

  // 变更后落盘（store 内部 250ms 防抖 + 原子写）。
  React.useEffect(() => {
    if (!viewRestoredRef.current || library.status !== "ready") return;
    const next: LibraryViewState = {
      smartView,
      projectId,
      search,
      type,
      role,
      sortField,
      ascending,
      view,
      density,
    };
    const current = library.settings.lastView;
    if (
      current &&
      current.smartView === next.smartView &&
      current.projectId === next.projectId &&
      current.search === next.search &&
      current.type === next.type &&
      current.role === next.role &&
      current.sortField === next.sortField &&
      current.ascending === next.ascending &&
      current.view === next.view &&
      current.density === next.density
    ) {
      return;
    }
    assetVaultStore.updateViewState(next);
  }, [
    ascending,
    density,
    library.settings.lastView,
    library.status,
    projectId,
    role,
    search,
    smartView,
    sortField,
    type,
    view,
  ]);

  React.useEffect(() => {
    if (inspectorOpen && selectedIds.length > 0 && !activeAsset) {
      setActiveId(selectedIds[selectedIds.length - 1] ?? null);
    }
  }, [activeAsset, inspectorOpen, selectedIds]);

  function openInspector(asset: Asset, additive: boolean) {
    setActiveId(asset.id);
    setSelectedIds((previous) => {
      if (additive) {
        return previous.includes(asset.id)
          ? previous.filter((id) => id !== asset.id)
          : [...previous, asset.id];
      }
      return [asset.id];
    });
    setInspectorOpen(true);
  }

  /* ---------------- 选择模型 / 预览 / 键盘（spec E） ---------------- */

  function selectRangeTo(asset: Asset) {
    const ids = page.items.map((item) => item.id);
    const anchorIndex = anchorRef.current ? ids.indexOf(anchorRef.current) : -1;
    const targetIndex = ids.indexOf(asset.id);
    if (anchorIndex < 0 || targetIndex < 0) {
      setSelectedIds([asset.id]);
      return;
    }
    const start = Math.min(anchorIndex, targetIndex);
    const end = Math.max(anchorIndex, targetIndex);
    setSelectedIds(ids.slice(start, end + 1));
  }

  /** 行/卡片点击：Shift 区间、Ctrl/Cmd 追加、普通点击单选。 */
  function activateAsset(asset: Asset, event: React.MouseEvent | null) {
    const range = event?.shiftKey ?? false;
    const additive = Boolean(event?.metaKey || event?.ctrlKey);
    setActiveId(asset.id);
    if (range) {
      selectRangeTo(asset);
      return;
    }
    anchorRef.current = asset.id;
    if (additive) {
      setSelectedIds((previous) =>
        previous.includes(asset.id)
          ? previous.filter((id) => id !== asset.id)
          : [...previous, asset.id],
      );
      return;
    }
    setSelectedIds([asset.id]);
  }

  function selectAllVisible() {
    setSelectedIds(page.items.map((asset) => asset.id));
  }

  function setAnchorRefCurrent(assetId: string) {
    anchorRef.current = assetId;
  }

  function toggleSelected(assetId: string) {
    setSelectedIds((previous) =>
      previous.includes(assetId)
        ? previous.filter((id) => id !== assetId)
        : [...previous, assetId],
    );
  }

  function clearSelection() {
    setSelectedIds([]);
    anchorRef.current = null;
  }

  function openPreview(asset: Asset) {
    setActiveId(asset.id);
    setPreviewId(asset.id);
  }

  function moveActive(step: number) {
    const ids = page.items.map((asset) => asset.id);
    if (ids.length === 0) return;
    const currentIndex = activeId ? ids.indexOf(activeId) : -1;
    const nextIndex =
      currentIndex < 0
        ? 0
        : Math.min(ids.length - 1, Math.max(0, currentIndex + step));
    const next = page.items[nextIndex];
    if (!next) return;
    setActiveId(next.id);
    setSelectedIds([next.id]);
    anchorRef.current = next.id;
    document
      .querySelector<HTMLElement>(`[data-asset-id="${next.id}"]`)
      ?.scrollIntoView({ block: "nearest" });
  }

  // 键盘导航：↑↓←→ 移动、Space/Enter 预览、Ctrl+A 全选、Esc 清空、Delete 入回收站。
  React.useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null;
      if (
        target &&
        (target.isContentEditable ||
          target.tagName === "INPUT" ||
          target.tagName === "TEXTAREA" ||
          target.tagName === "SELECT")
      ) {
        if (event.key === "Escape") target.blur();
        return;
      }
      if (event.key === "Escape") {
        if (previewId) {
          setPreviewId(null);
          event.preventDefault();
          return;
        }
        clearSelection();
        setInspectorOpen(false);
        return;
      }
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "a") {
        event.preventDefault();
        selectAllVisible();
        return;
      }
      if (
        event.key === "ArrowDown" ||
        event.key === "ArrowRight" ||
        event.key === "ArrowUp" ||
        event.key === "ArrowLeft"
      ) {
        event.preventDefault();
        moveActive(
          event.key === "ArrowDown" || event.key === "ArrowRight" ? 1 : -1,
        );
        return;
      }
      if (event.key === " " || event.key === "Enter") {
        if (activeAsset) {
          event.preventDefault();
          openPreview(activeAsset);
        }
        return;
      }
      if (event.key === "Delete" && selectedIds.length > 0) {
        event.preventDefault();
        void handleTrash(selectedIds);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeAsset, activeId, page.items, previewId, selectedIds]);

  // 宿主窗口拖放（spec C）：路径落到导入页，避免在浏览页静默丢弃。
  useHostDrop({
    onPaths: (paths) => {
      if (paths.length === 0) return;
      try {
        sessionStorage.setItem(
          "assetvault:pending-paths",
          JSON.stringify(paths),
        );
      } catch {
        // sessionStorage 不可用时仍然跳转，用户可手动粘贴。
      }
      notify({ title: `收到 ${paths.length} 个路径`, description: "已转到导入页" });
      window.location.hash = "#/assetvault-import";
    },
  });

  function clearFilters() {
    setSearch("");
    setType("all");
    setRole("all");
  }

  /* ---------------- 文件动作 ---------------- */

  async function handleOpenFile(asset: Asset) {
    const opened = await openPath(asset.path);
    if (!opened) {
      notify({
        destructive: true,
        title: "桌面宿主不可用",
        description: "当前是浏览器预览环境，无法打开本地文件。",
      });
    }
  }

  async function handleReveal(asset: Asset) {
    const revealed = await revealPath(asset.path);
    if (!revealed) {
      notify({
        title: navigator.clipboard ? "已复制路径" : "路径",
        description: asset.path,
      });
      if (navigator.clipboard) void navigator.clipboard.writeText(asset.path);
    }
  }

  async function handleTrash(ids: readonly string[]) {
    if (ids.length === 0) return;
    setSelectedIds([]);
    setActiveId(null);
    setInspectorOpen(false);
    try {
      const result = await assetVaultStore.trashAssetsWithFiles(ids);
      notify({
        icon: <Trash2 className="size-3.5" />,
        title: `已移入回收站 ${result.indexed} 项`,
        description:
          result.moved > 0
            ? `其中 ${result.moved} 个文件已真移动到库内 trash/，还原会放回原路径。`
            : "仅索引移入回收站（源文件未动，设置里可切换为真移动）。",
      });
    } catch (error) {
      notify({
        destructive: true,
        title: "移入回收站失败",
        description: error instanceof Error ? error.message : String(error),
      });
    }
  }

  async function handleRestore(ids: readonly string[]) {
    if (ids.length === 0) return;
    try {
      const result = await assetVaultStore.restoreAssetsWithFiles(ids);
      notify({
        title: `已还原 ${result.indexed} 项`,
        description:
          result.movedBack > 0
            ? `其中 ${result.movedBack} 个文件已移回原路径。`
            : undefined,
      });
    } catch (error) {
      notify({
        destructive: true,
        title: "还原失败",
        description: error instanceof Error ? error.message : String(error),
      });
    }
  }

  async function handleDeleteForever(ids: readonly string[]) {
    if (ids.length === 0) return;
    const deleteFiles =
      assetVaultStore.getSnapshot().settings.trashOptions
        ?.deleteFilesOnPurge ?? true;
    const confirmed = window.confirm(
      deleteFiles
        ? `彻底删除 ${ids.length} 项？磁盘上的文件会一并删除，且不可撤销。`
        : `从索引中彻底删除 ${ids.length} 项？（磁盘文件保留）`,
    );
    if (!confirmed) return;
    try {
      const result = await assetVaultStore.deleteAssetsForever(ids, {
        deleteFiles,
      });
      setSelectedIds([]);
      setActiveId(null);
      setInspectorOpen(false);
      notify({
        title: `已彻底删除 ${result.removed} 项`,
        description:
          result.deleted > 0
            ? `磁盘文件删除 ${result.deleted} 个${result.failed > 0 ? `，失败 ${result.failed} 个` : ""}`
            : "磁盘文件未删除（按回收站设置）。",
      });
    } catch (error) {
      notify({
        destructive: true,
        title: "彻底删除失败",
        description: error instanceof Error ? error.message : String(error),
      });
    }
  }

  async function copyText(value: string, successTitle: string) {
    try {
      await navigator.clipboard.writeText(value);
      notify({ title: successTitle, description: value });
    } catch {
      notify({ title: successTitle, description: value });
    }
  }

  function contextMenuFor(asset: Asset): ContextMenuItem[] {
    const items: ContextMenuItem[] = [
      {
        label: "打开",
        icon: <ExternalLink className="size-3.5" />,
        onSelect: () => void handleOpenFile(asset),
      },
      {
        label: "预览（Space）",
        icon: <ImageIcon className="size-3.5" />,
        onSelect: () => openPreview(asset),
      },
      {
        label: "在资源管理器中显示",
        icon: <FolderSearch className="size-3.5" />,
        onSelect: () => void handleReveal(asset),
      },
      {
        label: "在检查器中打开",
        icon: <FileText className="size-3.5" />,
        onSelect: () => openInspector(asset, false),
      },
      {
        label: "复制路径",
        icon: <FileQuestion className="size-3.5" />,
        onSelect: () => void copyText(asset.path, "已复制路径"),
      },
      {
        label: "复制文件名",
        icon: <FileQuestion className="size-3.5" />,
        onSelect: () => void copyText(asset.originalName, "已复制文件名"),
      },
      {
        label: "设为项目封面",
        icon: <Star className="size-3.5" />,
        disabled: !asset.projectId,
        onSelect: () => {
          if (!asset.projectId) return;
          assetVaultStore.setProjectCover(asset.projectId, asset.id);
          notify({ title: "已设为项目封面" });
        },
      },
      {
        label: "重新读取元数据",
        icon: <RefreshCw className="size-3.5" />,
        onSelect: () => {
          void assetVaultStore
            .refreshAssetFileFromDisk(asset.id)
            .then((result) =>
              notify({
                title: result.missing ? "文件不可读" : "元数据已更新",
                description: result.error ?? asset.path,
              }),
            );
        },
      },
      {
        label: "定位到所属项目",
        icon: <FolderOpen className="size-3.5" />,
        disabled: !asset.projectId,
        onSelect: () => {
          if (!asset.projectId) return;
          setSelectedIds([]);
          setProjectId(asset.projectId);
          setSmartView("all");
        },
      },
    ];

    if (asset.isDeleted) {
      items.push({
        label: "还原",
        icon: <RotateCcw className="size-3.5" />,
        separatorBefore: true,
        onSelect: () => void handleRestore([asset.id]),
      });
      items.push({
        label: "彻底删除…",
        icon: <Trash2 className="size-3.5" />,
        destructive: true,
        onSelect: () => void handleDeleteForever([asset.id]),
      });
    } else {
      items.push({
        label: "移入回收站",
        icon: <Trash2 className="size-3.5" />,
        separatorBefore: true,
        destructive: true,
        onSelect: () => void handleTrash([asset.id]),
      });
    }
    return items;
  }

  /* ---------------- 派生展示 ---------------- */

  const scan = library.scan;
  const watchedFolders = library.projects.filter(
    (project) => !project.isDeleted && project.folderPath,
  ).length;
  const loading = library.status === "loading" || library.status === "idle";
  const errored = library.status === "error";

  /* ---------------- 渲染 ---------------- */

  return (
    <div className="relative flex h-full min-h-0 flex-col">
      <div className="px-6 pt-5">
        <SectionHeader
          title="素材库"
          subtitle="本地优先的项目素材与产出资产管理器 · 网格 / 列表 / 多选 / 检查器"
          trailing={
            <>
              <Badge variant="secondary" className="num">
                {page.total} 项
              </Badge>
              <Button
                variant="outline"
                className="h-8 gap-1.5 px-2.5 text-xs"
                onClick={() => {
                  window.location.hash = "#/assetvault-import";
                }}
              >
                <Plus className="size-3.5" />
                导入
              </Button>
              <Button
                variant="ghost"
                className="h-8 gap-1.5 px-2.5 text-xs"
                onClick={() => {
                  window.location.hash = "#/assetvault-settings";
                }}
              >
                <ScanLine className="size-3.5" />
                库设置
              </Button>
            </>
          }
        />
        {library.persistError ? (
          <Alert
            variant="destructive"
            className="mt-3"
            title="库文件写入失败"
            description={`${library.persistError}。改动仍保留在内存中；恢复桌面宿主或修复库根后，下一次修改会自动重试保存。`}
          />
        ) : null}
      </div>

      <div className="flex min-h-0 flex-1 items-stretch gap-4 px-6 pb-4 pt-4">
        {/* 左侧：智能视图 + 项目树（源 project_sidebar.dart） */}
        <aside className="hidden w-[232px] shrink-0 flex-col rounded-xl border border-border bg-card/60 lg:flex">
          <div className="flex items-center justify-between px-3 pb-2 pt-3">
            <span className="text-xs font-medium uppercase tracking-wide text-muted-foreground">
              视图
            </span>
            <Button
              variant="ghost"
              size="icon"
              className="size-6"
              aria-label="新建项目"
              onClick={() => {
                window.location.hash = "#/assetvault-projects";
              }}
            >
              <FolderPlus className="size-3.5" />
            </Button>
          </div>

          <div className="min-h-0 flex-1 overflow-y-auto px-2 pb-2">
            {SMART_VIEWS.map((item) => {
              const active = smartView === item.value && projectId === null;
              const count =
                item.value === "all"
                  ? counts.all
                  : item.value === "uncategorized"
                    ? counts.uncategorized
                    : item.value === "recent"
                      ? counts.recent
                      : item.value === "favorites"
                        ? counts.favorites
                        : counts.trash;
              return (
                <button
                  key={item.value}
                  type="button"
                  onClick={() => {
                    setSmartView(item.value);
                    setProjectId(null);
                    setLimit(PAGE_SIZE);
                    if (item.value === "trash") setExpanded(new Set());
                  }}
                  className={cn(
                    "mb-0.5 flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-sm transition-colors",
                    active
                      ? "bg-secondary font-medium text-foreground"
                      : "text-muted-foreground hover:bg-secondary/60 hover:text-foreground",
                  )}
                >
                  <span className="shrink-0">{item.icon}</span>
                  <span className="min-w-0 flex-1 truncate">{item.label}</span>
                  <span className="num shrink-0 text-xs text-muted-foreground">
                    {count}
                  </span>
                </button>
              );
            })}

            <Separator className="my-2" />

            <div className="mb-1 flex items-center justify-between px-2">
              <span className="text-xs font-medium uppercase tracking-wide text-muted-foreground">
                项目
              </span>
              <span className="num text-xs text-muted-foreground">
                {counts.perProject.size}
              </span>
            </div>

            {projectRows.length === 0 ? (
              <p className="px-2 py-3 text-xs text-muted-foreground">
                还没有项目，去「项目」页新建。
              </p>
            ) : (
              projectRows.map((node) => {
                const project = node.project;
                const hasChildren = node.children.length > 0;
                const isExpanded = expanded.has(project.id);
                const active = projectId === project.id;
                return (
                  <div
                    key={project.id}
                    className="flex items-center gap-1"
                    style={{ paddingLeft: node.depth * 12 }}
                  >
                    <button
                      type="button"
                      aria-label={isExpanded ? "收起子项目" : "展开子项目"}
                      className={cn(
                        "grid size-5 shrink-0 place-items-center rounded text-muted-foreground transition-colors hover:bg-secondary",
                        hasChildren ? "" : "invisible",
                      )}
                      onClick={() =>
                        setExpanded((previous) => {
                          const next = new Set(previous);
                          if (next.has(project.id)) next.delete(project.id);
                          else next.add(project.id);
                          return next;
                        })
                      }
                    >
                      {isExpanded ? (
                        <ChevronDown className="size-3.5" />
                      ) : (
                        <ChevronRight className="size-3.5" />
                      )}
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setProjectId(project.id);
                        setSmartView("all");
                        setLimit(PAGE_SIZE);
                      }}
                      className={cn(
                        "flex min-w-0 flex-1 items-center gap-1.5 rounded-md px-1.5 py-1.5 text-left text-sm transition-colors",
                        active
                          ? "bg-secondary font-medium text-foreground"
                          : "text-muted-foreground hover:bg-secondary/60 hover:text-foreground",
                      )}
                    >
                      {hasChildren && isExpanded ? (
                        <FolderOpen className="size-3.5 shrink-0 text-muted-foreground" />
                      ) : (
                        <Folder className="size-3.5 shrink-0 text-muted-foreground" />
                      )}
                      <span className="min-w-0 flex-1 truncate">
                        {project.name}
                      </span>
                      {project.isPinned ? (
                        <Star className="size-3 fill-current text-muted-foreground" />
                      ) : null}
                      <span className="num shrink-0 text-xs text-muted-foreground">
                        {counts.perProject.get(project.id) ?? 0}
                      </span>
                    </button>
                  </div>
                );
              })
            )}
          </div>

          <div className="border-t border-border px-3 py-2">
            <div className="flex items-center gap-1.5 text-xs text-muted-foreground">
              <Folder className="size-3.5 shrink-0" />
              <Tooltip>
                <TooltipTrigger asChild>
                  <span className="num min-w-0 flex-1 truncate">
                    {shortenPath(library.settings.root)}
                  </span>
                </TooltipTrigger>
                <TooltipContent>{library.settings.root}</TooltipContent>
              </Tooltip>
            </div>
            <p className="mt-1 text-2xs leading-snug text-muted-foreground">
              监听 {watchedFolders} 个绑定文件夹
            </p>
          </div>
        </aside>

        {/* 中间：工具栏 + 内容 + 状态栏 */}
        <div className="flex min-w-0 flex-1 flex-col rounded-xl border border-border bg-card/40">
          <div className="flex flex-wrap items-center gap-2 border-b border-border px-3 py-2.5">
            <div className="relative min-w-[180px] flex-1">
              <Search className="pointer-events-none absolute left-2.5 top-1/2 size-3.5 -translate-y-1/2 text-muted-foreground" />
              <Input
                value={search}
                onChange={(event) => {
                  setSearch(event.target.value);
                  setLimit(PAGE_SIZE);
                }}
                placeholder="搜索名称、别名、备注或标签"
                className="h-8 pl-8 text-xs"
                aria-label="搜索资产"
              />
            </div>

            <Select
              value={type}
              onValueChange={(value) => {
                setType(value as AssetType | "all");
                setLimit(PAGE_SIZE);
              }}
            >
              <SelectTrigger className="h-8 w-[124px] text-xs" aria-label="类型筛选">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {TYPE_OPTIONS.map((option) => (
                  <SelectItem key={option.value} value={option.value} className="text-xs">
                    {option.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>

            <Select
              value={role}
              onValueChange={(value) => {
                setRole(value as AssetRole | "all");
                setLimit(PAGE_SIZE);
              }}
            >
              <SelectTrigger className="h-8 w-[124px] text-xs" aria-label="角色筛选">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {ROLE_OPTIONS.map((option) => (
                  <SelectItem key={option.value} value={option.value} className="text-xs">
                    {option.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>

            <Select
              value={sortField}
              onValueChange={(value) => setSortField(value as SortField)}
            >
              <SelectTrigger className="h-8 w-[116px] text-xs" aria-label="排序字段">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {SORT_OPTIONS.map((option) => (
                  <SelectItem key={option.value} value={option.value} className="text-xs">
                    {option.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>

            <Tooltip>
              <TooltipTrigger asChild>
                <Button
                  variant="outline"
                  size="icon"
                  className="size-8"
                  aria-label={ascending ? "升序，点击切换降序" : "降序，点击切换升序"}
                  onClick={() => setAscending((value) => !value)}
                >
                  <ArrowUpDown className="size-3.5" />
                </Button>
              </TooltipTrigger>
              <TooltipContent>{ascending ? "当前升序" : "当前降序"}</TooltipContent>
            </Tooltip>

            <Separator orientation="vertical" className="mx-1 h-6" />

            <SegmentedControl<ViewMode>
              label="视图"
              size="sm"
              value={view}
              onValueChange={setView}
              options={[
                {
                  value: "grid",
                  label: (
                    <>
                      <LayoutGrid className="size-3.5" />
                      <span className="sr-only">网格</span>
                    </>
                  ),
                },
                {
                  value: "list",
                  label: (
                    <>
                      <List className="size-3.5" />
                      <span className="sr-only">列表</span>
                    </>
                  ),
                },
              ]}
            />

            <SegmentedControl<Density>
              label="密度"
              size="sm"
              value={density}
              onValueChange={setDensity}
              options={(["compact", "standard", "relaxed"] as const).map(
                (value) => ({ value, label: DENSITY_LABEL[value] }),
              )}
            />

            {filtered ? (
              <Button
                variant="ghost"
                className="h-8 gap-1.5 px-2 text-xs"
                onClick={clearFilters}
              >
                <FilterX className="size-3.5" />
                清除筛选
              </Button>
            ) : null}

            <Tooltip>
              <TooltipTrigger asChild>
                <Button
                  variant="ghost"
                  size="icon"
                  className="size-8"
                  aria-label="重新加载索引"
                  onClick={() => assetVaultStore.open()}
                >
                  <RefreshCw className="size-3.5" />
                </Button>
              </TooltipTrigger>
              <TooltipContent>重新加载索引</TooltipContent>
            </Tooltip>
          </div>

          <div className="min-h-0 flex-1 overflow-y-auto p-3">
            {errored ? (
              <Alert
                variant="destructive"
                title="加载失败"
                description={library.error ?? "读取资产时出现问题。"}
                action={
                  <Button
                    variant="outline"
                    className="h-8 px-2.5 text-xs"
                    onClick={() => assetVaultStore.open()}
                  >
                    重试
                  </Button>
                }
              />
            ) : loading ? (
              <div
                className="grid gap-3"
                style={{
                  gridTemplateColumns: `repeat(auto-fill, minmax(${GRID_MIN_WIDTH[density]}px, 1fr))`,
                }}
              >
                {Array.from({ length: 8 }).map((_, index) => (
                  <div key={index} className="flex flex-col gap-2">
                    <Skeleton className="aspect-[4/3] w-full rounded-lg" />
                    <Skeleton className="h-3 w-3/4" />
                    <Skeleton className="h-3 w-1/2" />
                  </div>
                ))}
              </div>
            ) : page.items.length === 0 ? (
              <div className="py-12">
                <Empty
                  icon={
                    filtered ? (
                      <Search className="size-5" />
                    ) : smartView === "trash" ? (
                      <Trash2 className="size-5" />
                    ) : (
                      <ImageIcon className="size-5" />
                    )
                  }
                  title={
                    filtered
                      ? "没有匹配的资产"
                      : smartView === "trash"
                        ? "回收站是空的"
                        : "这里还没有资产"
                  }
                  description={
                    filtered
                      ? "换个关键词，或清除筛选条件。"
                      : smartView === "trash"
                        ? "移入回收站的资产会出现在这里，可随时还原。"
                        : "把文件或文件夹拖进窗口，或使用右上角的导入按钮。"
                  }
                  action={
                    filtered ? (
                      <Button
                        variant="outline"
                        className="h-8 px-2.5 text-xs"
                        onClick={clearFilters}
                      >
                        清除筛选
                      </Button>
                    ) : (
                      <Button
                        className="h-8 gap-1.5 px-2.5 text-xs"
                        onClick={() => {
                          window.location.hash = "#/assetvault-import";
                        }}
                      >
                        <Plus className="size-3.5" />
                        导入文件
                      </Button>
                    )
                  }
                />
              </div>
            ) : view === "grid" ? (
              <div
                className="grid content-start gap-3"
                style={{
                  gridTemplateColumns: `repeat(auto-fill, minmax(${GRID_MIN_WIDTH[density]}px, 1fr))`,
                }}
              >
                {page.items.map((asset) => (
                  <AssetGridCard
                    key={asset.id}
                    asset={asset}
                    density={density}
                    root={library.settings.root}
                    selected={selectedSet.has(asset.id)}
                    active={activeId === asset.id}
                    projectName={projectNameOf(library.projects, asset.projectId)}
                    menuItems={contextMenuFor(asset)}
                    onActivate={(event) => activateAsset(asset, event)}
                    onPreview={() => openPreview(asset)}
                    onToggleSelect={() => {
                      setAnchorRefCurrent(asset.id);
                      toggleSelected(asset.id);
                    }}
                  />
                ))}
              </div>
            ) : (
              <AssetList
                assets={page.items}
                density={density}
                root={library.settings.root}
                selectedSet={selectedSet}
                activeId={activeId}
                projects={library.projects}
                sortField={sortField}
                ascending={ascending}
                onSort={(field) => {
                  if (field !== sortField) {
                    setSortField(field);
                    setAscending(true);
                  } else if (ascending) {
                    setAscending(false);
                  } else {
                    setSortField("addedAt");
                    setAscending(false);
                  }
                }}
                menuItemsFor={contextMenuFor}
                onActivate={activateAsset}
                onPreview={openPreview}
                onToggleSelect={(asset) => {
                  anchorRef.current = asset.id;
                  toggleSelected(asset.id);
                }}
                onSelectAll={(select) =>
                  setSelectedIds(
                    select ? page.items.map((asset) => asset.id) : [],
                  )
                }
              />
            )}

            {!loading && !errored && page.hasMore ? (
              <div className="flex justify-center py-4">
                <Button
                  variant="outline"
                  className="h-8 px-3 text-xs"
                  onClick={() => setLimit((value) => value + VIEW_BATCH)}
                >
                  加载更多（剩余 {page.total - page.items.length}）
                </Button>
              </div>
            ) : null}
          </div>

          {/* 状态栏（源 status_bar.dart） */}
          <div className="flex flex-wrap items-center gap-x-4 gap-y-1 border-t border-border px-3 py-2 text-xs text-muted-foreground">
            <span className="num">{page.total} 项资产</span>
            {selectedIds.length > 0 ? (
              <span className="num text-foreground">
                已选 {selectedIds.length} 项
              </span>
            ) : null}
            {smartView === "trash" ? (
              <Button
                variant="ghost"
                className="h-6 gap-1 px-1.5 text-xs"
                onClick={() => {
                  assetVaultStore.purgeTrash();
                  setSelectedIds([]);
                  setActiveId(null);
                  notify({ title: "回收站已清空", description: "源文件未被删除。" });
                }}
              >
                <Trash2 className="size-3" />
                清空回收站
              </Button>
            ) : null}

            <span className="ml-auto flex items-center gap-2">
              {scan.running ? (
                <>
                  <ScanLine className="size-3.5" />
                  <span className="num">
                    扫描中 {scan.scanned} 个文件
                    {scan.currentPath ? ` · ${scan.currentPath.split(/[\\/]/).pop()}` : ""}
                  </span>
                  <Progress
                    value={scan.found > 0 ? Math.min(scan.scanned, scan.found) : 0}
                    max={Math.max(scan.found, 1)}
                    className="h-1 w-24"
                  />
                </>
              ) : scan.error ? (
                <span className="text-destructive">{scan.error}</span>
              ) : (
                <span className="num">
                  索引空闲 · {formatDateTime(library.lastIndexedAt)}
                </span>
              )}
            </span>
          </div>
        </div>
      </div>

      {/* 检查器（源 inspector_panel.dart） */}
      <Sheet
        open={inspectorOpen && selectedIds.length > 0}
        onOpenChange={setInspectorOpen}
        width={392}
        title={
          selectedAssets.length > 1
            ? `已选 ${selectedAssets.length} 项`
            : activeAsset
              ? displayName(activeAsset)
              : "资产详情"
        }
        description={
          selectedAssets.length === 1 && activeAsset
            ? projectNameOf(library.projects, activeAsset.projectId)
            : "批量操作对当前选中的资产生效"
        }
        footer={
          selectedAssets.length > 1 ? (
            <div className="flex items-center justify-end gap-2">
              <Button
                variant="outline"
                className="h-8 px-2.5 text-xs"
                onClick={() => setSelectedIds([])}
              >
                取消选择
              </Button>
              <Button
                variant="destructive"
                className="h-8 px-2.5 text-xs"
                onClick={() => handleTrash(selectedIds)}
              >
                移入回收站
              </Button>
            </div>
          ) : activeAsset ? (
            <div className="flex flex-wrap items-center justify-end gap-2">
              <Button
                variant="ghost"
                className="h-8 px-2 text-xs"
                onClick={() => void handleReveal(activeAsset)}
              >
                <FolderSearch className="size-3.5" />
                定位
              </Button>
              <Button
                variant="ghost"
                className="h-8 px-2 text-xs"
                onClick={() => void handleOpenFile(activeAsset)}
              >
                <ExternalLink className="size-3.5" />
                打开
              </Button>
              <Button
                variant="outline"
                className="h-8 px-2.5 text-xs"
                onClick={() => {
                  const result = assetVaultStore.refreshAssetFile(activeAsset.id);
                  notify({
                    destructive: result.missing,
                    title: result.missing ? "文件丢失" : "已刷新文件状态",
                  });
                }}
              >
                <RefreshCw className="size-3.5" />
                刷新状态
              </Button>
              <Button
                className="h-8 px-2.5 text-xs"
                onClick={() => {
                  const changed = assetVaultStore.updateAssetMetadata(
                    [activeAsset.id],
                    {
                      alias: activeDraft.alias,
                      note: activeDraft.note,
                      tags: activeDraft.tags,
                    },
                  );
                  notify({
                    title: "已更新元数据",
                    description: `${changed} 个资产条目已保存。`,
                  });
                }}
              >
                保存
              </Button>
            </div>
          ) : (
            <span className="text-xs text-muted-foreground">
              选择一个资产查看详情
            </span>
          )
        }
      >
        {selectedAssets.length > 1 ? (
          <BatchInspector
            assets={selectedAssets}
            projects={library.projects}
            onDone={() => {
              setSelectedIds([]);
              setInspectorOpen(false);
            }}
          />
        ) : activeAsset ? (
          <SingleInspector
            asset={activeAsset}
            projects={library.projects}
            draft={activeDraft}
            setDraft={setActiveDraft}
          />
        ) : null}
      </Sheet>

      <PreviewLightbox
        asset={previewAsset}
        onClose={() => setPreviewId(null)}
        onOpenExternal={(asset) => void handleOpenFile(asset)}
      />
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* 单资产检查器                                                        */
/* ------------------------------------------------------------------ */

interface InspectorDraft {
  alias: string;
  note: string;
  tags: string[];
}

function useInspectorDraft(asset: Asset | null): {
  activeDraft: InspectorDraft;
  setActiveDraft: React.Dispatch<React.SetStateAction<InspectorDraft>>;
} {
  const [activeDraft, setActiveDraft] = React.useState<InspectorDraft>({
    alias: asset?.alias ?? "",
    note: asset?.note ?? "",
    tags: asset ? [...asset.tags] : [],
  });

  React.useEffect(() => {
    setActiveDraft({
      alias: asset?.alias ?? "",
      note: asset?.note ?? "",
      tags: asset ? [...asset.tags] : [],
    });
  }, [asset]);

  return { activeDraft, setActiveDraft };
}

/* ------------------------------------------------------------------ */
/* 网格卡片（源 asset_card.dart / asset_thumbnail.dart）                */
/* ------------------------------------------------------------------ */

function AssetTypeIcon({
  type,
  className,
}: {
  type: AssetType;
  className?: string;
}) {
  switch (type) {
    case "video":
      return <Film className={className} />;
    case "image":
      return <ImageIcon className={className} />;
    case "audio":
      return <Music className={className} />;
    case "document":
      return <FileText className={className} />;
    default:
      return <FileQuestion className={className} />;
  }
}

function AssetGridCard({
  asset,
  density,
  root,
  selected,
  active,
  projectName,
  menuItems,
  onActivate,
  onPreview,
  onToggleSelect,
}: {
  asset: Asset;
  density: Density;
  root: string;
  selected: boolean;
  active: boolean;
  projectName: string | null;
  menuItems: ContextMenuItem[];
  onActivate: (event: React.MouseEvent) => void;
  onPreview: () => void;
  onToggleSelect: () => void;
}) {
  const compact = density === "compact";
  const thumbnail = useAssetThumbnail(asset, root);

  return (
    <ContextMenu items={menuItems}>
      <div
        role="button"
        tabIndex={-1}
        data-asset-id={asset.id}
        aria-pressed={selected}
        aria-current={active ? "true" : undefined}
        onClick={(event) => onActivate(event)}
        onDoubleClick={onPreview}
        onKeyDown={(event) => {
          if (event.key === "Enter") onPreview();
        }}
        className={cn(
          "group flex min-w-0 cursor-default flex-col overflow-hidden rounded-lg border bg-background text-left transition-colors focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring",
          active
            ? "border-foreground/70 ring-1 ring-foreground/30"
            : selected
              ? "border-foreground/50 ring-1 ring-foreground/15"
              : "border-border hover:border-foreground/25",
        )}
      >
        <div className="relative flex aspect-[4/3] items-center justify-center overflow-hidden bg-muted/60">
          {thumbnail ? (
            <img
              src={thumbnail}
              alt={displayName(asset)}
              draggable={false}
              loading="lazy"
              className="absolute inset-0 size-full object-cover"
            />
          ) : (
            <AssetTypeIcon
              type={asset.type}
              className="size-7 text-muted-foreground/70 transition-colors group-hover:text-muted-foreground"
            />
          )}
          <span
            className="absolute left-1.5 top-1.5 z-10"
            onClick={(event) => event.stopPropagation()}
            onKeyDown={(event) => event.stopPropagation()}
          >
            <Checkbox
              checked={selected}
              onCheckedChange={onToggleSelect}
              aria-label={`选择 ${displayName(asset)}`}
            />
          </span>
          {asset.isMissing ? (
            <Badge
              variant="destructive"
              className="absolute right-1.5 top-1.5 z-10 text-2xs"
            >
              文件丢失
            </Badge>
          ) : null}
          <span className="num absolute bottom-1.5 right-1.5 z-10 rounded bg-background/85 px-1 text-2xs text-muted-foreground">
            {ASSET_TYPE_LABEL[asset.type]}
          </span>
        </div>

        <div className="flex min-w-0 flex-col gap-1 p-2">
          <span
            className="truncate text-sm font-medium text-foreground"
            title={displayName(asset)}
          >
            {displayName(asset)}
          </span>
          <span className="num truncate text-2xs text-muted-foreground">
            {formatBytes(asset.size)}
            {formatDimensions(asset.width, asset.height)
              ? ` · ${formatDimensions(asset.width, asset.height)}`
              : asset.durationMs
                ? ` · ${formatDuration(asset.durationMs)}`
                : ""}
          </span>
          {!compact && asset.tags.length > 0 ? (
            <div className="flex min-w-0 flex-wrap gap-1">
              {asset.tags.slice(0, 2).map((tag) => (
                <Badge
                  key={tag}
                  variant="secondary"
                  className="max-w-full truncate text-2xs"
                >
                  #{tag}
                </Badge>
              ))}
            </div>
          ) : null}
          {!compact && projectName ? (
            <span className="truncate text-2xs text-muted-foreground">
              {projectName}
            </span>
          ) : null}
        </div>
      </div>
    </ContextMenu>
  );
}

/* ------------------------------------------------------------------ */
/* 列表（源 asset_row.dart）                                            */
/* ------------------------------------------------------------------ */

const LIST_COLUMNS =
  "grid-cols-[28px_minmax(0,1fr)_72px_84px_112px_124px]";

function AssetList({
  assets,
  density,
  root,
  selectedSet,
  activeId,
  projects,
  sortField,
  ascending,
  onSort,
  menuItemsFor,
  onActivate,
  onPreview,
  onSelectAll,
  onToggleSelect,
}: {
  assets: readonly Asset[];
  density: Density;
  root: string;
  selectedSet: ReadonlySet<string>;
  activeId: string | null;
  projects: readonly Project[];
  sortField: SortField;
  ascending: boolean;
  onSort: (field: SortField) => void;
  menuItemsFor: (asset: Asset) => ContextMenuItem[];
  onActivate: (asset: Asset, event: React.MouseEvent | null) => void;
  onPreview: (asset: Asset) => void;
  onSelectAll: (select: boolean) => void;
  onToggleSelect: (asset: Asset) => void;
}) {
  const rowHeight =
    density === "compact" ? "h-9" : density === "relaxed" ? "h-14" : "h-11";
  const allSelected =
    assets.length > 0 && assets.every((asset) => selectedSet.has(asset.id));
  const someSelected = assets.some((asset) => selectedSet.has(asset.id));

  return (
    <div className="overflow-hidden rounded-lg border border-border">
      <div
        className={cn(
          "grid items-center gap-2 border-b border-border bg-muted/50 px-2 py-1.5 text-2xs font-medium text-muted-foreground",
          LIST_COLUMNS,
        )}
      >
        <Checkbox
          checked={allSelected ? true : someSelected ? "indeterminate" : false}
          onCheckedChange={(checked) => onSelectAll(checked === true)}
          aria-label="全选当前页"
        />
        <SortHeader
          label="名称"
          field="name"
          sortField={sortField}
          ascending={ascending}
          onSort={onSort}
        />
        <span>类型</span>
        <SortHeader
          label="大小"
          field="size"
          sortField={sortField}
          ascending={ascending}
          onSort={onSort}
          align="right"
        />
        <SortHeader
          label="修改时间"
          field="modifiedAt"
          sortField={sortField}
          ascending={ascending}
          onSort={onSort}
        />
        <span>项目</span>
      </div>

      <div className="divide-y divide-border">
        {assets.map((asset) => (
          <ContextMenu key={asset.id} items={menuItemsFor(asset)}>
            <div
              role="button"
              tabIndex={-1}
              data-asset-id={asset.id}
              aria-pressed={selectedSet.has(asset.id)}
              aria-current={activeId === asset.id ? "true" : undefined}
              onClick={(event) => onActivate(asset, event)}
              onDoubleClick={() => onPreview(asset)}
              onKeyDown={(event) => {
                if (event.key === "Enter") onPreview(asset);
              }}
              className={cn(
                "grid cursor-default items-center gap-2 px-2 text-xs transition-colors hover:bg-secondary/40",
                LIST_COLUMNS,
                rowHeight,
                selectedSet.has(asset.id) && "bg-secondary/60",
                activeId === asset.id &&
                  "outline outline-1 -outline-offset-1 outline-foreground/40",
              )}
            >
              <span
                onClick={(event) => event.stopPropagation()}
                onKeyDown={(event) => event.stopPropagation()}
              >
                <Checkbox
                  checked={selectedSet.has(asset.id)}
                  onCheckedChange={() => onToggleSelect(asset)}
                  aria-label={`选择 ${displayName(asset)}`}
                />
              </span>

              <span className="flex min-w-0 items-center gap-2">
                <ListThumb asset={asset} root={root} />
                <span className="flex min-w-0 flex-1 flex-col">
                  <span className="truncate font-medium text-foreground">
                    {displayName(asset)}
                  </span>
                  <span className="truncate text-2xs text-muted-foreground">
                    {asset.originalName}
                  </span>
                </span>
                {asset.isMissing ? (
                  <Badge variant="destructive" className="text-2xs">
                    丢失
                  </Badge>
                ) : null}
              </span>

              <Badge variant="secondary" className="w-fit text-2xs">
                {ASSET_TYPE_LABEL[asset.type]}
              </Badge>
              <span className="num text-right text-muted-foreground">
                {formatBytes(asset.size)}
              </span>
              <span className="num truncate text-muted-foreground">
                {formatDateTime(asset.modifiedAt)}
              </span>
              <span className="min-w-0 truncate text-muted-foreground">
                {projectNameOf(projects, asset.projectId)}
              </span>
            </div>
          </ContextMenu>
        ))}
      </div>
    </div>
  );
}

function SortHeader({
  label,
  field,
  sortField,
  ascending,
  onSort,
  align = "left",
}: {
  label: string;
  field: SortField;
  sortField: SortField;
  ascending: boolean;
  onSort: (field: SortField) => void;
  align?: "left" | "right";
}) {
  const active = sortField === field;
  return (
    <button
      type="button"
      onClick={() => onSort(field)}
      title={`按${label}排序（再次点击切换方向）`}
      className={cn(
        "flex min-w-0 items-center gap-0.5 truncate rounded text-2xs transition-colors hover:text-foreground focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring",
        align === "right" && "justify-end text-right",
        active && "text-foreground",
      )}
    >
      <span className="truncate">{label}</span>
      <span
        aria-hidden="true"
        className={cn("shrink-0", active ? "opacity-100" : "opacity-30")}
      >
        {!active ? "↕" : ascending ? "↑" : "↓"}
      </span>
    </button>
  );
}

function ListThumb({ asset, root }: { asset: Asset; root: string }) {
  const thumbnail = useAssetThumbnail(asset, root);
  if (!thumbnail) {
    return (
      <AssetTypeIcon
        type={asset.type}
        className="size-3.5 shrink-0 text-muted-foreground"
      />
    );
  }
  return (
    <img
      src={thumbnail}
      alt=""
      draggable={false}
      loading="lazy"
      className="size-6 shrink-0 rounded border border-border object-cover"
    />
  );
}

/* ------------------------------------------------------------------ */
/* 单资产检查器（源 inspector_panel.dart: _SingleAssetInspector）       */
/* ------------------------------------------------------------------ */

function InspectorPreview({ asset }: { asset: Asset }) {
  // root 由外层传入会引入更多 prop 变更；这里直接读最近一次快照的根目录。
  const root = assetVaultStore.getSnapshot().settings.root;
  const thumbnail = useAssetThumbnail(asset, root);
  if (thumbnail) {
    return (
      <img
        src={thumbnail}
        alt={displayName(asset)}
        draggable={false}
        className="size-full object-contain"
      />
    );
  }
  return (
    <AssetTypeIcon
      type={asset.type}
      className="size-10 text-muted-foreground/60"
    />
  );
}

function InspectorLabel({ children }: { children: React.ReactNode }) {
  return (
    <span className="mb-1.5 block text-xs font-medium text-muted-foreground">
      {children}
    </span>
  );
}

function MetaRow({
  label,
  children,
}: {
  label: string;
  children: React.ReactNode;
}) {
  return (
    <>
      <span className="text-2xs leading-relaxed text-muted-foreground">
        {label}
      </span>
      <span className="min-w-0 break-words text-2xs leading-relaxed text-foreground">
        {children}
      </span>
    </>
  );
}

function SingleInspector({
  asset,
  projects,
  draft,
  setDraft,
}: {
  asset: Asset;
  projects: readonly Project[];
  draft: InspectorDraft;
  setDraft: React.Dispatch<React.SetStateAction<InspectorDraft>>;
}) {
  const projectOptions = projects.filter((project) => !project.isDeleted);
  const dimensions = formatDimensions(asset.width, asset.height);

  return (
    <div className="flex flex-col gap-4">
      <div className="relative flex aspect-[16/10] items-center justify-center overflow-hidden rounded-lg border border-border bg-muted/60">
        <InspectorPreview asset={asset} />
      </div>

      {asset.isMissing ? (
        <Alert
          variant="warning"
          title="文件丢失"
          description="索引里仍保留元数据；文件恢复后点击右下角「刷新状态」重新探测。"
        />
      ) : null}
      {asset.isDeleted ? (
        <Alert
          variant="info"
          title="在回收站中"
          description="该资产的元数据仍可编辑，还原后会重新出现在素材库中。"
        />
      ) : null}

      <div>
        <InspectorLabel>别名</InspectorLabel>
        <Input
          value={draft.alias}
          onChange={(event) =>
            setDraft((previous) => ({ ...previous, alias: event.target.value }))
          }
          placeholder={asset.originalName}
          className="h-8 text-xs"
        />
      </div>

      <div>
        <InspectorLabel>标签</InspectorLabel>
        <TagInput
          value={draft.tags}
          onValueChange={(tags) =>
            setDraft((previous) => ({ ...previous, tags }))
          }
          placeholder="输入后回车添加标签"
        />
      </div>

      <div>
        <InspectorLabel>备注</InspectorLabel>
        <Textarea
          value={draft.note}
          onChange={(event) =>
            setDraft((previous) => ({ ...previous, note: event.target.value }))
          }
          placeholder="补充来源、授权或用途说明（可选）"
          rows={3}
          className="min-h-[68px] resize-none text-xs"
        />
      </div>

      <div className="grid grid-cols-2 gap-3">
        <div>
          <InspectorLabel>角色</InspectorLabel>
          <Select
            value={asset.role}
            onValueChange={(value) => {
              assetVaultStore.setAssetsRole([asset.id], value as AssetRole);
              notify({ title: "已更新角色" });
            }}
          >
            <SelectTrigger className="h-8 text-xs" aria-label="资产角色">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {(Object.keys(ASSET_ROLE_LABEL) as AssetRole[]).map((value) => (
                <SelectItem key={value} value={value} className="text-xs">
                  {ASSET_ROLE_LABEL[value]}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
        <div>
          <InspectorLabel>所属项目</InspectorLabel>
          <Select
            value={asset.projectId ?? NONE_VALUE}
            onValueChange={(value) => {
              assetVaultStore.setAssetsProject(
                [asset.id],
                value === NONE_VALUE ? null : value,
              );
              notify({ title: "已更新归属项目" });
            }}
          >
            <SelectTrigger className="h-8 text-xs" aria-label="所属项目">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value={NONE_VALUE} className="text-xs">
                未归类
              </SelectItem>
              {projectOptions.map((project) => (
                <SelectItem
                  key={project.id}
                  value={project.id}
                  className="text-xs"
                >
                  {project.name}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
      </div>

      <div className="rounded-lg border border-border">
        <div className="flex items-center gap-1.5 border-b border-border px-3 py-2">
          <Tags className="size-3.5 text-muted-foreground" />
          <span className="text-xs font-medium text-foreground">索引元数据</span>
        </div>
        <div className="grid grid-cols-[84px_minmax(0,1fr)] items-start gap-x-3 gap-y-2 p-3">
          <MetaRow label="原始文件名">{asset.originalName}</MetaRow>
          <MetaRow label="类型">{ASSET_TYPE_LABEL[asset.type]}</MetaRow>
          <MetaRow label="大小">
            <span className="num">{formatBytes(asset.size)}</span>
          </MetaRow>
          <MetaRow label="尺寸">{dimensions ?? "无"}</MetaRow>
          <MetaRow label="时长">{formatDuration(asset.durationMs)}</MetaRow>
          <MetaRow label="修改时间">
            <span className="num">{formatDateTime(asset.modifiedAt)}</span>
          </MetaRow>
          <MetaRow label="添加时间">
            <span className="num">{formatDateTime(asset.addedAt)}</span>
          </MetaRow>
          <MetaRow label="完整路径">
            <span className="num break-all">{asset.path}</span>
          </MetaRow>
        </div>
      </div>

      <div className="flex items-center gap-2 pb-2">
        {asset.isDeleted ? (
          <Button
            variant="outline"
            className="h-8 px-2.5 text-xs"
            onClick={() => {
              assetVaultStore.restoreAssets([asset.id]);
              notify({ title: "已还原" });
            }}
          >
            <RotateCcw className="size-3.5" />
            还原
          </Button>
        ) : (
          <Button
            variant="destructive"
            className="h-8 px-2.5 text-xs"
            onClick={() => {
              assetVaultStore.trashAssets([asset.id]);
              notify({
                title: "已移入回收站",
                description: "源文件未被删除。",
              });
            }}
          >
            <Trash2 className="size-3.5" />
            移入回收站
          </Button>
        )}
      </div>
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* 批量检查器（源 inspector_panel.dart: _BatchInspector）               */
/* ------------------------------------------------------------------ */

function BatchInspector({
  assets,
  projects,
  onDone,
}: {
  assets: readonly Asset[];
  projects: readonly Project[];
  onDone: () => void;
}) {
  const [role, setRole] = React.useState<AssetRole | "">("");
  const [project, setProject] = React.useState<string>(KEEP_VALUE);
  const [tags, setTags] = React.useState<string[]>([]);
  const [confirmPurge, setConfirmPurge] = React.useState(false);

  const ids = assets.map((asset) => asset.id);
  const projectOptions = projects.filter((item) => !item.isDeleted);

  return (
    <div className="flex flex-col gap-4">
      <Alert
        variant="info"
        title={`已选 ${assets.length} 项`}
        description="批量修改会立刻写入本地索引；未选择的字段保持不变。"
      />

      <div>
        <InspectorLabel>批量改角色</InspectorLabel>
        <div className="flex items-center gap-2">
          <Select
            value={role === "" ? KEEP_VALUE : role}
            onValueChange={(value) =>
              setRole(value === KEEP_VALUE ? "" : (value as AssetRole))
            }
          >
            <SelectTrigger className="h-8 flex-1 text-xs" aria-label="批量角色">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value={KEEP_VALUE} className="text-xs">
                保持当前角色
              </SelectItem>
              {(Object.keys(ASSET_ROLE_LABEL) as AssetRole[]).map((value) => (
                <SelectItem key={value} value={value} className="text-xs">
                  {ASSET_ROLE_LABEL[value]}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          <Button
            variant="outline"
            className="h-8 px-2.5 text-xs"
            disabled={role === ""}
            onClick={() => {
              if (role === "") return;
              const changed = assetVaultStore.setAssetsRole(ids, role);
              notify({ title: `已更新 ${changed} 项角色` });
              setRole("");
            }}
          >
            应用
          </Button>
        </div>
      </div>

      <div>
        <InspectorLabel>批量改归属</InspectorLabel>
        <div className="flex items-center gap-2">
          <Select value={project} onValueChange={setProject}>
            <SelectTrigger className="h-8 flex-1 text-xs" aria-label="批量归属">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value={KEEP_VALUE} className="text-xs">
                保持当前归属
              </SelectItem>
              <SelectItem value={NONE_VALUE} className="text-xs">
                未归类
              </SelectItem>
              {projectOptions.map((item) => (
                <SelectItem key={item.id} value={item.id} className="text-xs">
                  {item.name}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          <Button
            variant="outline"
            className="h-8 px-2.5 text-xs"
            disabled={project === KEEP_VALUE}
            onClick={() => {
              if (project === KEEP_VALUE) return;
              const changed = assetVaultStore.setAssetsProject(
                ids,
                project === NONE_VALUE ? null : project,
              );
              notify({ title: `已更新 ${changed} 项归属` });
            }}
          >
            应用
          </Button>
        </div>
      </div>

      <div>
        <InspectorLabel>批量加标签</InspectorLabel>
        <TagInput
          value={tags}
          onValueChange={setTags}
          placeholder="输入标签后回车，再点应用"
        />
        <Button
          variant="outline"
          className="mt-2 h-8 px-2.5 text-xs"
          disabled={tags.length === 0}
          onClick={() => {
            if (tags.length === 0) return;
            const changed = assetVaultStore.addTagsToAssets(ids, tags);
            notify({ title: `已为 ${changed} 项追加标签` });
            setTags([]);
          }}
        >
          应用标签
        </Button>
      </div>

      <Separator />

      <div className="flex flex-col gap-2">
        {confirmPurge ? (
          <Alert
            variant="destructive"
            title="彻底移除选中项？"
            description="将永久删除这些资产的元数据与缩略图，源文件不会被删除。"
            action={
              <div className="flex items-center gap-2">
                <Button
                  variant="ghost"
                  className="h-7 px-2 text-xs"
                  onClick={() => setConfirmPurge(false)}
                >
                  取消
                </Button>
                <Button
                  variant="destructive"
                  className="h-7 px-2 text-xs"
                  onClick={() => {
                    const removed = assetVaultStore.deleteAssetsForever(ids);
                    notify({
                      title: `已永久移除 ${removed} 项`,
                      description: "源文件未被删除。",
                    });
                    setConfirmPurge(false);
                    onDone();
                  }}
                >
                  确认移除
                </Button>
              </div>
            }
          />
        ) : (
          <div className="flex flex-wrap items-center gap-2">
            <Button
              variant="outline"
              className="h-8 px-2.5 text-xs"
              onClick={() => {
                const changed = assetVaultStore.restoreAssets(ids);
                notify({ title: `已还原 ${changed} 项` });
              }}
            >
              <RotateCcw className="size-3.5" />
              还原
            </Button>
            <Button
              variant="outline"
              className="h-8 px-2.5 text-xs"
              onClick={() => setConfirmPurge(true)}
            >
              <Trash2 className="size-3.5" />
              彻底移除
            </Button>
            <Button
              variant="ghost"
              className="ml-auto h-8 px-2.5 text-xs"
              onClick={onDone}
            >
              完成
            </Button>
          </div>
        )}
      </div>
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* 路由注册                                                            */
/* ------------------------------------------------------------------ */

export const route: import("@/lib/page-meta").PageMeta = {
  path: "/assetvault",
  title: "素材库",
  icon: "Boxes",
  group: "应用",
  order: 42,
  desc: "AssetVault：本地素材与产出资产管理（项目树 / 网格 / 检查器）",
  status: "demo",
  edition: "suite",
};

export default function AssetVaultBrowserRoute() {
  return <AssetVaultBrowserPage />;
}

