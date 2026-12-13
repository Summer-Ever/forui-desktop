/**
 * AssetVault · 项目（源 `features/sidebar/project_sidebar.dart` +
 * `features/projects/project_dialogs.dart` + `core/repository/project_repository.dart`）。
 *
 * 左侧项目树（置顶 / 层级 / 计数），右侧当前项目的封面、统计、子项目与资产预览；
 * 新建 / 重命名 / 绑定文件夹 / 移动 / 删除都走右侧抽屉表单（基座没有 Dialog
 * 组件，统一用 Sheet，见交付说明里的降级项）。
 */

import * as React from "react";
import {
  ChevronDown,
  ChevronRight,
  Folder,
  FolderOpen,
  FolderPlus,
  FolderSearch,
  Images,
  Pencil,
  Plus,
  RotateCcw,
  ScanLine,
  Star,
  Trash2,
} from "lucide-react";

import { SectionHeader } from "@/components/section-header";
import { Alert } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { ContextMenu, type ContextMenuItem } from "@/components/ui/context-menu";
import { Empty } from "@/components/ui/empty";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Separator } from "@/components/ui/separator";
import { Sheet } from "@/components/ui/sheet";
import { Textarea } from "@/components/ui/textarea";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import { notify } from "@/lib/notify";
import { cn } from "@/lib/utils";

import { formatDateTime, shortenPath } from "@/apps/assetvault/format";
import { focusLibraryProject } from "@/apps/assetvault/library-selection";
import {
  assetVaultStore,
  buildProjectTree,
  flattenTree,
  isSelfOrDescendant,
  projectDepth,
  runQuery,
  useLibrary,
} from "@/apps/assetvault/library-store";
import { pickDirectory } from "@/apps/assetvault/tauri-bridge";
import {
  ASSET_TYPE_LABEL,
  displayName,
  type Project,
} from "@/apps/assetvault/types";

/** 建议的最大项目层级（源 `projectDepthWarning` 的默认阈值）。 */
const SUGGESTED_MAX_DEPTH = 4;

const ROOT_VALUE = "__root__";

type ProjectForm =
  | { mode: "create"; parentId: string | null }
  | { mode: "rename"; projectId: string }
  | { mode: "bind"; projectId: string }
  | { mode: "move"; projectId: string }
  | null;

const FORM_TITLE: Record<Exclude<ProjectForm, null>["mode"], string> = {
  create: "新建项目",
  rename: "重命名项目",
  bind: "绑定文件夹",
  move: "移动项目",
};

export function AssetVaultProjectsPage() {
  const library = useLibrary();

  React.useEffect(() => {
    assetVaultStore.open();
  }, []);

  const tree = React.useMemo(
    () => buildProjectTree(library.projects),
    [library.projects],
  );
  const [expanded, setExpanded] = React.useState<ReadonlySet<string>>(
    () => new Set(),
  );
  React.useEffect(() => {
    if (library.status !== "ready") return;
    setExpanded((previous) => {
      if (previous.size > 0) return previous;
      return new Set(
        library.projects
          .filter((project) => !project.parentId && !project.isDeleted)
          .map((project) => project.id),
      );
    });
  }, [library.projects, library.status]);

  const rows = React.useMemo(
    () => flattenTree(tree, expanded),
    [tree, expanded],
  );

  const [explicitId, setExplicitId] = React.useState<string | null>(null);
  const selectedId = explicitId ?? rows[0]?.project.id ?? null;
  const project =
    library.projects.find(
      (candidate) => candidate.id === selectedId && !candidate.isDeleted,
    ) ?? null;

  const [form, setForm] = React.useState<ProjectForm>(null);
  const [name, setName] = React.useState("");
  const [description, setDescription] = React.useState("");
  const [parentId, setParentId] = React.useState<string>(ROOT_VALUE);
  const [folderPath, setFolderPath] = React.useState("");
  const [moveTarget, setMoveTarget] = React.useState<string>(ROOT_VALUE);
  const [descriptionDraft, setDescriptionDraft] = React.useState("");

  React.useEffect(() => {
    setDescriptionDraft(project?.description ?? "");
  }, [project]);

  React.useEffect(() => {
    if (!form) return;
    if (form.mode === "create") {
      setName("");
      setDescription("");
      setParentId(form.parentId ?? ROOT_VALUE);
      return;
    }
    const target = library.projects.find(
      (candidate) => candidate.id === form.projectId,
    );
    if (!target) return;
    if (form.mode === "rename") setName(target.name);
    if (form.mode === "bind") setFolderPath(target.folderPath ?? "");
    if (form.mode === "move") {
      setMoveTarget(target.parentId ?? ROOT_VALUE);
    }
    // 只在打开表单时初始化；library.projects 的后续写入不覆盖用户输入。
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [form]);

  const trashedProjects = library.projects.filter((item) => item.isDeleted);
  const childProjects = library.projects.filter(
    (item) => item.parentId === selectedId && !item.isDeleted,
  );
  const projectAssets = selectedId
    ? runQuery(library, { projectId: selectedId, limit: 8 }).items
    : [];
  const projectTotal = selectedId
    ? runQuery(library, { projectId: selectedId, limit: 0 }).total
    : 0;
  const coverAsset = project?.coverAssetId
    ? library.assets.find((asset) => asset.id === project.coverAssetId)
    : null;

  const counts = React.useMemo(() => {
    const map = new Map<string, number>();
    for (const row of library.projects) {
      if (row.isDeleted) continue;
      map.set(row.id, runQuery(library, { projectId: row.id, limit: 0 }).total);
    }
    return map;
  }, [library]);

  /* ---------------- 表单动作 ---------------- */

  function submitForm() {
    if (!form) return;
    if (form.mode === "create") {
      const trimmed = name.trim();
      if (!trimmed) {
        notify({ destructive: true, title: "名称不能为空" });
        return;
      }
      if (trimmed.length > 60) {
        notify({ destructive: true, title: "名称过长", description: "请控制在 60 个字符以内。" });
        return;
      }
      const parent = parentId === ROOT_VALUE ? null : parentId;
      if (parent) {
        const depth = projectDepth(library.projects, parent) + 1;
        if (depth > SUGGESTED_MAX_DEPTH) {
          notify({
            title: `项目层级已超过 ${SUGGESTED_MAX_DEPTH} 层`,
            description: `建议保持在 ${SUGGESTED_MAX_DEPTH} 层以内。`,
          });
        }
      }
      const created = assetVaultStore.createProject({
        parentId: parent,
        name: trimmed,
        description: description.trim() || null,
      });
      if (parent) {
        setExpanded((previous) => new Set(previous).add(parent));
      }
      setExplicitId(created.id);
      setForm(null);
      notify({ title: "已创建项目", description: `「${created.name}」` });
      return;
    }

    if (form.mode === "rename") {
      const trimmed = name.trim();
      if (!trimmed) {
        notify({ destructive: true, title: "名称不能为空" });
        return;
      }
      const ok = assetVaultStore.renameProject(form.projectId, trimmed);
      if (!ok) {
        notify({ destructive: true, title: "重命名失败" });
        return;
      }
      setForm(null);
      notify({ title: "已重命名" });
      return;
    }

    if (form.mode === "bind") {
      const path = folderPath.trim();
      assetVaultStore.bindProjectFolder(form.projectId, path || null);
      setForm(null);
      if (path) {
        notify({ title: "已绑定文件夹", description: shortenPath(path) });
        assetVaultStore.scanProjectFolder(form.projectId);
      } else {
        notify({ title: "已解除文件夹绑定" });
      }
      return;
    }

    if (form.mode === "move") {
      const target = moveTarget === ROOT_VALUE ? null : moveTarget;
      if (projectIdEquals(form.projectId, target)) {
        notify({ destructive: true, title: "不能移动到自身" });
        return;
      }
      const ok = assetVaultStore.moveProject(form.projectId, target);
      if (!ok) {
        notify({
          destructive: true,
          title: "不能移动到自身或其子项目下",
        });
        return;
      }
      setForm(null);
      notify({ title: "已移动项目" });
    }
  }

  function projectIdEquals(left: string, right: string | null): boolean {
    return right === left;
  }

  async function chooseFolder() {
    const result = await pickDirectory();
    if (result.data) {
      setFolderPath(result.data);
      return;
    }
    notify({
      title: result.mocked ? "浏览器环境无法选择目录" : "已取消",
      description: result.mocked
        ? "桌面宿主未接入；请手动输入目录路径。"
        : undefined,
    });
  }

  function projectMenu(item: Project): ContextMenuItem[] {
    return [
      {
        label: "新建子项目",
        icon: <FolderPlus className="size-3.5" />,
        onSelect: () => setForm({ mode: "create", parentId: item.id }),
      },
      {
        label: "重命名",
        icon: <Pencil className="size-3.5" />,
        onSelect: () => setForm({ mode: "rename", projectId: item.id }),
      },
      {
        label: item.isFavorite ? "取消收藏" : "收藏",
        icon: <Star className="size-3.5" />,
        onSelect: () => {
          assetVaultStore.setProjectFavorite(item.id, !item.isFavorite);
        },
      },
      {
        label: item.isPinned ? "取消置顶" : "置顶",
        icon: <Folder className="size-3.5" />,
        onSelect: () => {
          assetVaultStore.setProjectPinned(item.id, !item.isPinned);
        },
      },
      {
        label: item.folderPath ? "扫描绑定文件夹" : "绑定文件夹",
        icon: <ScanLine className="size-3.5" />,
        separatorBefore: true,
        onSelect: () => {
          if (item.folderPath) assetVaultStore.scanProjectFolder(item.id);
          else setForm({ mode: "bind", projectId: item.id });
        },
      },
      {
        label: "移入回收站",
        icon: <Trash2 className="size-3.5" />,
        destructive: true,
        onSelect: () => {
          const moved = assetVaultStore.trashProject(item.id);
          if (explicitId === item.id) setExplicitId(null);
          notify({
            title: "已移入回收站",
            description: `仅软删除，${moved} 个子项目/资产一并转入。`,
          });
        },
      },
    ];
  }

  const moveOptions = React.useMemo(() => {
    if (!form || form.mode !== "move") return [];
    return library.projects.filter(
      (item) =>
        !item.isDeleted &&
        !isSelfOrDescendant(library.projects, form.projectId, item.id),
    );
  }, [form, library.projects]);

  /* ---------------- 渲染 ---------------- */

  return (
    <div className="relative flex h-full min-h-0 flex-col">
      <div className="px-6 pt-5">
        <SectionHeader
          title="项目"
          subtitle="项目树与集合浏览 · 层级、封面、绑定文件夹与索引计数"
          trailing={
            <>
              <Badge variant="secondary" className="num">
                {library.projects.filter((item) => !item.isDeleted).length} 个项目
              </Badge>
              <Button
                className="h-8 gap-1.5 px-2.5 text-xs"
                onClick={() => setForm({ mode: "create", parentId: null })}
              >
                <Plus className="size-3.5" />
                新建项目
              </Button>
            </>
          }
        />
      </div>

      <div className="flex min-h-0 flex-1 items-stretch gap-4 px-6 pb-4 pt-4">
        {/* 左：项目树 */}
        <div className="hidden w-[272px] shrink-0 flex-col overflow-hidden rounded-xl border border-border bg-card/60 md:flex">
          <div className="border-b border-border px-3 py-2 text-xs font-medium uppercase tracking-wide text-muted-foreground">
            项目树
          </div>
          <div className="min-h-0 flex-1 overflow-y-auto p-2">
            {rows.length === 0 ? (
              <p className="px-2 py-4 text-xs leading-relaxed text-muted-foreground">
                还没有项目。点击右上角「新建项目」开始整理素材。
              </p>
            ) : (
              rows.map((node) => {
                const item = node.project;
                const hasChildren = node.children.length > 0;
                const isExpanded = expanded.has(item.id);
                const active = selectedId === item.id;
                return (
                  <div
                    key={item.id}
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
                          if (next.has(item.id)) next.delete(item.id);
                          else next.add(item.id);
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
                    <ContextMenu items={projectMenu(item)}>
                      <button
                        type="button"
                        onClick={() => setExplicitId(item.id)}
                        className={cn(
                          "flex min-w-0 flex-1 items-center gap-1.5 rounded-md px-1.5 py-1.5 text-left text-sm transition-colors",
                          active
                            ? "bg-secondary font-medium text-foreground"
                            : "text-muted-foreground hover:bg-secondary/60 hover:text-foreground",
                        )}
                      >
                        {isExpanded && hasChildren ? (
                          <FolderOpen className="size-3.5 shrink-0" />
                        ) : (
                          <Folder className="size-3.5 shrink-0" />
                        )}
                        <span className="min-w-0 flex-1 truncate">
                          {item.name}
                        </span>
                        {item.isFavorite ? (
                          <Star className="size-3 shrink-0 fill-current text-muted-foreground" />
                        ) : null}
                        <span className="num shrink-0 text-xs text-muted-foreground">
                          {counts.get(item.id) ?? 0}
                        </span>
                      </button>
                    </ContextMenu>
                  </div>
                );
              })
            )}
          </div>

          {trashedProjects.length > 0 ? (
            <div className="border-t border-border p-2">
              <div className="mb-1 flex items-center gap-1.5 px-1 text-2xs font-medium text-muted-foreground">
                <Trash2 className="size-3" />
                已删除项目 {trashedProjects.length}
              </div>
              {trashedProjects.map((item) => (
                <div
                  key={item.id}
                  className="flex items-center gap-1 rounded px-1 py-1 text-xs text-muted-foreground"
                >
                  <span className="min-w-0 flex-1 truncate">
                    {item.name}
                  </span>
                  <Button
                    variant="ghost"
                    size="icon"
                    className="size-5"
                    aria-label="还原项目"
                    onClick={() => {
                      assetVaultStore.restoreProject(item.id);
                      notify({ title: "已还原项目" });
                    }}
                  >
                    <RotateCcw className="size-3" />
                  </Button>
                  <Button
                    variant="ghost"
                    size="icon"
                    className="size-5"
                    aria-label="彻底移除项目"
                    onClick={() => {
                      assetVaultStore.deleteProjectForever(item.id);
                      notify({ title: "已彻底移除项目" });
                    }}
                  >
                    <Trash2 className="size-3" />
                  </Button>
                </div>
              ))}
            </div>
          ) : null}
        </div>

        {/* 右：项目详情 */}
        <div className="min-h-0 min-w-0 flex-1 overflow-y-auto rounded-xl border border-border bg-card/40">
          {!project ? (
            <div className="flex h-full items-center justify-center p-8">
              <Empty
                icon={<Folder className="size-5" />}
                title="还没有选中项目"
                description="在左侧选择项目，或新建一个项目来组织素材。"
                action={
                  <Button
                    className="h-8 gap-1.5 px-2.5 text-xs"
                    onClick={() => setForm({ mode: "create", parentId: null })}
                  >
                    <Plus className="size-3.5" />
                    新建项目
                  </Button>
                }
              />
            </div>
          ) : (
            <div className="flex flex-col gap-4 p-4">
              <div className="flex flex-wrap items-start gap-3">
                <div className="flex size-16 shrink-0 items-center justify-center overflow-hidden rounded-lg border border-border bg-muted/60">
                  {coverAsset ? (
                    <Images className="size-6 text-muted-foreground/70" />
                  ) : (
                    <Folder className="size-6 text-muted-foreground/70" />
                  )}
                </div>
                <div className="min-w-0 flex-1 basis-56">
                  <div className="flex flex-wrap items-center gap-2">
                    <h3 className="font-display text-base font-semibold text-foreground">
                      {project.name}
                    </h3>
                    {project.isFavorite ? (
                      <Badge variant="secondary">收藏</Badge>
                    ) : null}
                    {project.isPinned ? (
                      <Badge variant="secondary">置顶</Badge>
                    ) : null}
                  </div>
                  {/* Long-form text stays a paragraph; the short fields below
                      live on one dot-separated line so the card never spends
                      five rows on four one-word facts. An empty description is
                      simply absent rather than a "还没有项目描述" row of its
                      own. */}
                  {project.description ? (
                    <p className="mt-1 text-xs leading-relaxed text-muted-foreground">
                      {project.description}
                    </p>
                  ) : null}
                  <div className="mt-2 flex flex-wrap items-center gap-x-1.5 gap-y-1 text-2xs text-muted-foreground">
                    <span className="num">
                      第 {projectDepth(library.projects, project.id) + 1} 层
                    </span>
                    <MetaDot />
                    <span className="num">{projectTotal} 项资产</span>
                    <MetaDot />
                    <span className="num">{childProjects.length} 个子项目</span>
                    <MetaDot />
                    {project.folderPath ? (
                      <Tooltip>
                        <TooltipTrigger asChild>
                          <span className="num inline-flex items-center gap-1">
                            <FolderSearch className="size-3" />
                            {shortenPath(project.folderPath, 2)}
                          </span>
                        </TooltipTrigger>
                        <TooltipContent>{project.folderPath}</TooltipContent>
                      </Tooltip>
                    ) : (
                      <span>未绑定文件夹</span>
                    )}
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-1.5">
                  <Button
                    variant="outline"
                    className="h-8 gap-1.5 px-2.5 text-xs"
                    onClick={() =>
                      setForm({ mode: "create", parentId: project.id })
                    }
                  >
                    <FolderPlus className="size-3.5" />
                    子项目
                  </Button>
                  <Button
                    variant="ghost"
                    className="h-8 gap-1.5 px-2.5 text-xs"
                    onClick={() =>
                      setForm({ mode: "rename", projectId: project.id })
                    }
                  >
                    <Pencil className="size-3.5" />
                    重命名
                  </Button>
                  <Button
                    variant="ghost"
                    className="h-8 gap-1.5 px-2.5 text-xs"
                    onClick={() =>
                      setForm({ mode: "bind", projectId: project.id })
                    }
                  >
                    <FolderSearch className="size-3.5" />
                    {project.folderPath ? "更换文件夹" : "绑定文件夹"}
                  </Button>
                  <Button
                    variant="ghost"
                    className="h-8 gap-1.5 px-2.5 text-xs"
                    onClick={() =>
                      setForm({ mode: "move", projectId: project.id })
                    }
                  >
                    移动
                  </Button>
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <Button
                  variant={project.isFavorite ? "secondary" : "outline"}
                  className="h-8 gap-1.5 px-2.5 text-xs"
                  onClick={() =>
                    assetVaultStore.setProjectFavorite(
                      project.id,
                      !project.isFavorite,
                    )
                  }
                >
                  <Star className="size-3.5" />
                  {project.isFavorite ? "已收藏" : "收藏"}
                </Button>
                <Button
                  variant={project.isPinned ? "secondary" : "outline"}
                  className="h-8 gap-1.5 px-2.5 text-xs"
                  onClick={() =>
                    assetVaultStore.setProjectPinned(
                      project.id,
                      !project.isPinned,
                    )
                  }
                >
                  <Folder className="size-3.5" />
                  {project.isPinned ? "已置顶" : "置顶"}
                </Button>
                <Button
                  variant="outline"
                  className="h-8 gap-1.5 px-2.5 text-xs"
                  disabled={!project.folderPath}
                  onClick={() => assetVaultStore.scanProjectFolder(project.id)}
                >
                  <ScanLine className="size-3.5" />
                  扫描文件夹
                </Button>
                <Button
                  variant="ghost"
                  className="h-8 gap-1.5 px-2.5 text-xs"
                  onClick={() => {
                    const moved = assetVaultStore.trashProject(project.id);
                    setExplicitId(null);
                    notify({
                      title: "已移入回收站",
                      description: `仅软删除，${moved} 个子项目/资产一并转入。`,
                    });
                  }}
                >
                  <Trash2 className="size-3.5" />
                  移入回收站
                </Button>
              </div>

              {library.scan.running && library.scan.currentPath ? (
                <Alert
                  variant="info"
                  title="正在扫描绑定文件夹"
                  description={`${library.scan.scanned} 个文件 · ${library.scan.currentPath}`}
                />
              ) : null}

              <div className="flex flex-col gap-2">
                <span className="text-xs font-medium text-muted-foreground">
                  项目描述
                </span>
                <Textarea
                  value={descriptionDraft}
                  onChange={(event) => setDescriptionDraft(event.target.value)}
                  rows={2}
                  className="min-h-[56px] resize-none text-xs"
                  placeholder="记录项目目标、交付范围或客户约定"
                />
                <DescriptionSaveBar
                  initial={project.description ?? ""}
                  current={descriptionDraft}
                  onSave={() => {
                    assetVaultStore.updateProjectDescription(
                      project.id,
                      descriptionDraft.trim() || null,
                    );
                    notify({ title: "已保存项目描述" });
                  }}
                />
              </div>

              <Separator />

              <div>
                <div className="mb-2 flex items-center gap-2">
                  <span className="text-xs font-medium text-muted-foreground">
                    子项目
                  </span>
                  <span className="num text-2xs text-muted-foreground">
                    {childProjects.length}
                  </span>
                </div>
                {childProjects.length === 0 ? (
                  <p className="text-xs text-muted-foreground">
                    没有子项目。可以用「子项目」按钮建立层级。
                  </p>
                ) : (
                  <div className="grid gap-2 sm:grid-cols-2 xl:grid-cols-3">
                    {childProjects.map((child) => (
                      <button
                        key={child.id}
                        type="button"
                        onClick={() => setExplicitId(child.id)}
                        className="flex min-w-0 items-center gap-2 rounded-lg border border-border bg-background px-2.5 py-2 text-left transition-colors hover:border-foreground/25"
                      >
                        <Folder className="size-3.5 shrink-0 text-muted-foreground" />
                        <span className="min-w-0 flex-1 truncate text-xs font-medium text-foreground">
                          {child.name}
                        </span>
                        <span className="num shrink-0 text-2xs text-muted-foreground">
                          {counts.get(child.id) ?? 0}
                        </span>
                      </button>
                    ))}
                  </div>
                )}
              </div>

              <div>
                <div className="mb-2 flex items-center justify-between">
                  <span className="text-xs font-medium text-muted-foreground">
                    最近资产
                  </span>
                  <Button
                    variant="ghost"
                    className="h-7 px-2 text-xs"
                    onClick={() => {
                      // 带上当前项目：素材库下拉会选中它，列表直接显示该项目的资产。
                      focusLibraryProject(selectedId);
                      window.location.hash = "#/assetvault";
                    }}
                  >
                    在素材库中查看
                  </Button>
                </div>
                {projectAssets.length === 0 ? (
                  <p className="text-xs text-muted-foreground">
                    该项目还没有资产，去素材库或导入页添加。
                  </p>
                ) : (
                  <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 xl:grid-cols-4">
                    {projectAssets.map((asset) => (
                      <div
                        key={asset.id}
                        className="flex min-w-0 flex-col gap-1 rounded-lg border border-border bg-background p-2"
                      >
                        <span className="flex aspect-[4/3] items-center justify-center rounded bg-muted/60">
                          <Images className="size-4 text-muted-foreground/60" />
                        </span>
                        <span className="truncate text-2xs font-medium text-foreground">
                          {displayName(asset)}
                        </span>
                        <span className="truncate text-2xs text-muted-foreground">
                          {ASSET_TYPE_LABEL[asset.type]}
                        </span>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              <div className="pb-2 text-2xs text-muted-foreground">
                创建于 {formatDateTime(project.createdAt)} · 更新于{" "}
                {formatDateTime(project.updatedAt)}
              </div>
            </div>
          )}
        </div>
      </div>

      {/* 表单抽屉：Sheet 的面板是 absolute inset-y-0，必须由外层给出高度；
          用 absolute inset-0 铺满页面（pointer-events-none 让抽屉以外的区域仍可点击）。 */}
      <Sheet
        open={form !== null}
        onOpenChange={(open) => {
          if (!open) setForm(null);
        }}
        containerClassName="pointer-events-none absolute inset-0"
        className="pointer-events-auto"
        width={360}
        title={form ? FORM_TITLE[form.mode] : "项目"}
        description={
          form?.mode === "create"
            ? "项目是素材与产出的组织单位，可多层嵌套。"
            : form?.mode === "bind"
              ? "绑定后可以扫描该目录并把文件登记进库。"
              : undefined
        }
        footer={
          <div className="flex items-center justify-end gap-2">
            <Button
              variant="outline"
              className="h-8 px-2.5 text-xs"
              onClick={() => setForm(null)}
            >
              取消
            </Button>
            <Button className="h-8 px-2.5 text-xs" onClick={submitForm}>
              确认
            </Button>
          </div>
        }
      >
        {form?.mode === "create" || form?.mode === "rename" ? (
          <div className="flex flex-col gap-3">
            <div>
              <span className="mb-1.5 block text-xs font-medium text-muted-foreground">
                名称
              </span>
              <Input
                value={name}
                onChange={(event) => setName(event.target.value)}
                placeholder="例如：品牌焕新 2026"
                className="h-8 text-xs"
                autoFocus
              />
            </div>
            {form.mode === "create" ? (
              <>
                <div>
                  <span className="mb-1.5 block text-xs font-medium text-muted-foreground">
                    父项目
                  </span>
                  <Select value={parentId} onValueChange={setParentId}>
                    <SelectTrigger className="h-8 text-xs" aria-label="父项目">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value={ROOT_VALUE} className="text-xs">
                        根目录
                      </SelectItem>
                      {library.projects
                        .filter((item) => !item.isDeleted)
                        .map((item) => (
                          <SelectItem
                            key={item.id}
                            value={item.id}
                            className="text-xs"
                          >
                            {item.name}
                          </SelectItem>
                        ))}
                    </SelectContent>
                  </Select>
                </div>
                <div>
                  <span className="mb-1.5 block text-xs font-medium text-muted-foreground">
                    描述（可选）
                  </span>
                  <Textarea
                    value={description}
                    onChange={(event) => setDescription(event.target.value)}
                    rows={3}
                    className="min-h-[68px] resize-none text-xs"
                    placeholder="项目目标、交付范围或客户约定"
                  />
                </div>
              </>
            ) : null}
          </div>
        ) : form?.mode === "bind" ? (
          <div className="flex flex-col gap-3">
            <div>
              <span className="mb-1.5 block text-xs font-medium text-muted-foreground">
                文件夹路径
              </span>
              <Input
                value={folderPath}
                onChange={(event) => setFolderPath(event.target.value)}
                placeholder="D:\\Assets\\BrandRefresh"
                className="num h-8 text-xs"
              />
            </div>
            <div className="flex items-center gap-2">
              <Button
                variant="outline"
                className="h-8 px-2.5 text-xs"
                onClick={() => void chooseFolder()}
              >
                从磁盘选择
              </Button>
              <span className="text-2xs text-muted-foreground">
                留空并确认可解除绑定
              </span>
            </div>
          </div>
        ) : form?.mode === "move" ? (
          <div className="flex flex-col gap-3">
            <div>
              <span className="mb-1.5 block text-xs font-medium text-muted-foreground">
                目标位置
              </span>
              <Select value={moveTarget} onValueChange={setMoveTarget}>
                <SelectTrigger className="h-8 text-xs" aria-label="移动目标">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value={ROOT_VALUE} className="text-xs">
                    根目录
                  </SelectItem>
                  {moveOptions.map((item) => (
                    <SelectItem key={item.id} value={item.id} className="text-xs">
                      {item.name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <p className="text-2xs leading-relaxed text-muted-foreground">
              不能移动到自身或其子项目下；移动不会改变项目内资产的归属。
            </p>
          </div>
        ) : null}
      </Sheet>
    </div>
  );
}

/**
 * 项目详情短元字段（层级 / 资产 / 子项目 / 绑定状态）之间的分隔圆点。
 * 用真实字形而不是伪元素，换行时它跟着字段走，不会留下孤立的点。
 */
function MetaDot() {
  return (
    <span aria-hidden className="select-none text-muted-foreground/40">
      ·
    </span>
  );
}

/**
 * 描述保存按钮：只在内容与已保存值不同时可用，避免“保存”按钮长期喧宾夺主。
 * （页面内联辅助，不是通用组件。）
 */
function DescriptionSaveBar({
  initial,
  current,
  onSave,
}: {
  initial: string;
  current: string;
  onSave: () => void;
}) {
  return (
    <div className="flex items-center justify-between">
      <span className="text-2xs text-muted-foreground">
        {current.trim() === initial.trim() ? "与已保存内容一致" : "有未保存的修改"}
      </span>
      <Button
        variant="outline"
        className="h-7 px-2 text-xs"
        disabled={current.trim() === initial.trim()}
        onClick={onSave}
      >
        保存描述
      </Button>
    </div>
  );
}

export const route: import("@/lib/page-meta").PageMeta = {
  path: "/assetvault-projects",
  title: "项目",
  icon: "FolderKanban",
  group: "主导航",
  app: "assetvault",
  parent: "/assetvault",
  overlaySize: "md",
  order: 43,
  desc: "AssetVault：项目树、层级、封面与绑定文件夹",
  status: "demo",
};

export default function AssetVaultProjectsRoute() {
  return <AssetVaultProjectsPage />;
}


