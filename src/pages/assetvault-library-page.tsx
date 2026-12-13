/**
 * AssetVault · 库设置（源 `features/settings/settings_page.dart` +
 * `core/services/settings_store.dart` + `core/repositories/database.dart`）。
 *
 * 库根目录、缩略图尺寸、文件夹监听、导入方式、忽略规则；右侧是索引状态与
 * 维护操作（重建索引、清空回收站）。改动即时写入 localStorage 模型。
 */

import * as React from "react";
import {
  AlertTriangle,
  Boxes,
  Database,
  Download,
  FolderSearch,
  HardDriveDownload,
  Images,
  RefreshCw,
  Save,
  Settings2,
  Trash2,
  Upload,
} from "lucide-react";

import { SectionHeader } from "@/components/section-header";
import { useOverlayDirty } from "@/components/page-overlay";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { SegmentedControl } from "@/components/ui/segmented";
import { Separator } from "@/components/ui/separator";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import { Progress } from "@/components/ui/progress";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import { notify } from "@/lib/notify";

import { formatBytes, formatDateTime } from "@/apps/assetvault/format";
import {
  assetVaultStore,
  useLibrary,
} from "@/apps/assetvault/library-store";
import { pickDirectory, pickFiles } from "@/apps/assetvault/tauri-bridge";
import {
  IMPORT_MODE_HINT,
  IMPORT_MODE_LABEL,
  type ImportMode,
  type TrashOptions,
} from "@/apps/assetvault/types";

const MODE_OPTIONS: readonly ImportMode[] = ["reference", "copy"];

const TRASH_MODE_OPTIONS: readonly TrashOptions["mode"][] = ["move", "index"];
const TRASH_MODE_LABEL: Record<TrashOptions["mode"], string> = {
  move: "真移动到 trash/",
  index: "仅索引移除",
};

const THUMBNAIL_OPTIONS = [256, 512, 1024] as const;

const SUGGESTED_RULES = [".git", "node_modules", "*.tmp"] as const;

export function AssetVaultLibraryPage() {
  const library = useLibrary();

  React.useEffect(() => {
    assetVaultStore.open();
  }, []);

  const ready = library.status === "ready";

  const [rootDraft, setRootDraft] = React.useState("");
  const [rulesDraft, setRulesDraft] = React.useState("");
  const [thumbnailSize, setThumbnailSize] = React.useState("512");
  const [watchFolders, setWatchFolders] = React.useState(true);
  const [importMode, setImportMode] = React.useState<ImportMode>("reference");
  const [trashMode, setTrashMode] =
    React.useState<TrashOptions["mode"]>("move");
  const [deleteOnPurge, setDeleteOnPurge] = React.useState(true);
  const [initialized, setInitialized] = React.useState(false);
  const [rebuilding, setRebuilding] = React.useState(false);
  const [confirmPurge, setConfirmPurge] = React.useState(false);
  const [transferMode, setTransferMode] =
    React.useState<"merge" | "replace">("merge");
  const [transferBusy, setTransferBusy] = React.useState(false);
  const [lastTransfer, setLastTransfer] = React.useState<string | null>(null);
  const [thumbBusy, setThumbBusy] = React.useState(false);
  const [lastThumbRebuild, setLastThumbRebuild] = React.useState<string | null>(
    null,
  );

  React.useEffect(() => {
    if (initialized || !ready) return;
    const settings = library.settings;
    setRootDraft(settings.root);
    setRulesDraft(settings.ignoreRules.join("\n"));
    setThumbnailSize(String(settings.thumbnailSize));
    setWatchFolders(settings.watchFolders);
    setImportMode(settings.importMode);
    setTrashMode(settings.trashOptions?.mode ?? "move");
    setDeleteOnPurge(settings.trashOptions?.deleteFilesOnPurge ?? true);
    setInitialized(true);
  }, [initialized, library.settings, ready]);

  React.useEffect(() => {
    if (!rebuilding) return;
    if (library.status !== "ready") return;
    setRebuilding(false);
    const status = assetVaultStore.indexStatus();
    notify({
      title: "索引已重建",
      description: `资产 ${status.assets} · 项目 ${status.projects} · 标签 ${status.tags}`,
    });
  }, [library.status, rebuilding]);

  const parsedRules = React.useMemo(
    () =>
      rulesDraft
        .split("\n")
        .map((line) => line.trim())
        .filter((line) => line.length > 0),
    [rulesDraft],
  );

  const rulesDirty =
    parsedRules.join("|") !== library.settings.ignoreRules.join("|");
  const rootDirty = rootDraft.trim() !== library.settings.root;

  // 浮层守门：库根目录 / 忽略规则是草稿式编辑，未应用时点灰区先确认。
  useOverlayDirty(rulesDirty || rootDirty);

  const status = ready ? assetVaultStore.indexStatus() : null;

  async function chooseRoot() {
    const result = await pickDirectory();
    if (result.data) {
      setRootDraft(result.data);
      assetVaultStore.updateSettings({ root: result.data });
      notify({ title: "已更新库根目录", description: result.data });
      return;
    }
    notify({
      title: result.mocked ? "浏览器环境无法选择目录" : "已取消",
      description: result.mocked
        ? "桌面宿主接好 assetvault_pick_directory 后即可选择；当前可手动输入路径。"
        : undefined,
    });
  }

  function saveRoot() {
    const next = rootDraft.trim();
    if (!next) {
      notify({ destructive: true, title: "库根目录不能为空" });
      return;
    }
    assetVaultStore.updateSettings({ root: next });
    notify({ title: "已保存库根目录" });
  }

  function saveRules() {
    assetVaultStore.updateSettings({ ignoreRules: [...parsedRules] });
    notify({
      title: "已保存忽略规则",
      description: `共 ${parsedRules.length} 条；下次导入与扫描生效。`,
    });
  }

  function resetDrafts() {
    const settings = library.settings;
    setRootDraft(settings.root);
    setRulesDraft(settings.ignoreRules.join("\n"));
    setThumbnailSize(String(settings.thumbnailSize));
    setWatchFolders(settings.watchFolders);
    setImportMode(settings.importMode);
    setTrashMode(settings.trashOptions?.mode ?? "move");
    setDeleteOnPurge(settings.trashOptions?.deleteFilesOnPurge ?? true);
    notify({ title: "已恢复为当前已保存设置" });
  }

  async function handleExportLibrary() {
    const picked = await pickDirectory();
    if (!picked.data) {
      notify({
        title: picked.mocked ? "浏览器环境无法选择目录" : "已取消导出",
        description: picked.mocked
          ? "桌面宿主下会写出 assetvault-library-<时间>.json 并复制缩略图。"
          : undefined,
      });
      return;
    }
    setTransferBusy(true);
    try {
      const report = await assetVaultStore.exportLibraryTo(picked.data);
      const text = `JSON ${formatBytes(report.bytes)} · ${report.assets} 资产 / ${report.projects} 项目 · 缩略图 ${report.thumbFiles} 个（${formatBytes(report.thumbBytes)}）→ ${report.path}`;
      setLastTransfer(text);
      notify({ title: "库已导出", description: text });
    } catch (error) {
      notify({
        destructive: true,
        title: "导出失败",
        description: error instanceof Error ? error.message : String(error),
      });
    } finally {
      setTransferBusy(false);
    }
  }

  async function handleImportLibrary() {
    const picked = await pickFiles();
    const file = picked.data?.find((path) =>
      path.toLowerCase().endsWith(".json"),
    );
    if (!file) {
      notify({
        destructive: true,
        title: "请选择导出的 assetvault-library-*.json",
        description: picked.mocked
          ? "浏览器环境无法读取磁盘路径，请在桌面宿主里导入。"
          : undefined,
      });
      return;
    }
    if (
      transferMode === "replace" &&
      !window.confirm(
        "替换会先备份当前库，再用导入文件覆盖项目 / 资产 / 缩略图索引（库根目录保持不变）。继续？",
      )
    ) {
      return;
    }
    setTransferBusy(true);
    try {
      const report = await assetVaultStore.importLibraryFrom(
        file,
        transferMode,
      );
      const text =
        transferMode === "merge"
          ? `合并：新增 ${report.merged}，跳过重复 ${report.skipped}；当前 ${report.assets} 资产 / ${report.projects} 项目 / ${report.thumbnails} 缩略图；复制缩略图 ${report.thumbFiles} 个`
          : `替换：当前 ${report.assets} 资产 / ${report.projects} 项目 / ${report.thumbnails} 缩略图；已备份到 ${report.backupPath ?? "（无旧库，未备份）"}`;
      setLastTransfer(text);
      notify({ title: "库已导入", description: text });
    } catch (error) {
      notify({
        destructive: true,
        title: "导入失败",
        description: error instanceof Error ? error.message : String(error),
      });
    } finally {
      setTransferBusy(false);
    }
  }

  async function handleRebuildThumbnails() {
    if (thumbBusy) return;
    setThumbBusy(true);
    try {
      const report = await assetVaultStore.rebuildThumbnails();
      const summary = `重建 ${report.rebuilt} / 跳过 ${report.skipped} / 失败 ${report.failed}（共扫描 ${report.scanned} 项）`;
      const extra =
        report.details.length > 0
          ? ` · ${report.details.slice(-2).join("；")}`
          : "";
      setLastThumbRebuild(`${summary}${extra}`);
      notify({
        title:
          report.rebuilt > 0
            ? `已重建 ${report.rebuilt} 张缩略图`
            : "没有需要重建的缩略图",
        description: summary,
      });
    } catch (error) {
      notify({
        destructive: true,
        title: "重建缩略图失败",
        description: error instanceof Error ? error.message : String(error),
      });
    } finally {
      setThumbBusy(false);
    }
  }

  return (
    <div className="page-pad h-full overflow-y-auto">
      <SectionHeader
        title="库设置"
        subtitle="索引位置、缩略图、监听与忽略规则；右侧可查看索引状态并重建"
        trailing={
          <>
            <Badge variant={ready ? "secondary" : "outline"} className="num">
              {library.status === "loading"
                ? "加载中"
                : ready
                  ? `索引 v${status?.revision ?? 0}`
                  : library.status === "error"
                    ? "错误"
                    : "待启动"}
            </Badge>
            <Button
              variant="outline"
              className="h-8 gap-1.5 px-2.5 text-xs"
              onClick={() => {
                window.location.hash = "#/assetvault";
              }}
            >
              <Boxes className="size-3.5" />
              打开素材库
            </Button>
          </>
        }
      />

      <div className="mt-4 grid gap-4 lg:grid-cols-[minmax(0,1fr)_360px]">
        {/* 左：设置 */}
        <div className="flex min-w-0 flex-col gap-4">
          <section className="flex flex-col gap-3 rounded-xl border border-border bg-card/40 p-3">
            <div className="flex items-center gap-2">
              <Database className="size-3.5 text-muted-foreground" />
              <h3 className="text-sm font-semibold text-foreground">库根目录</h3>
            </div>
            <p className="text-xs leading-relaxed text-muted-foreground">
              元数据索引、缩略图与预设存放在这里；素材文件本身按导入方式决定是否复制进去。
            </p>
            <div className="flex flex-wrap items-center gap-2">
              <Input
                value={rootDraft}
                onChange={(event) => setRootDraft(event.target.value)}
                onKeyDown={(event) => {
                  if (event.key === "Enter") saveRoot();
                }}
                className="num h-8 min-w-[220px] flex-1 text-xs"
                placeholder="安装盘:\\AssetVault\\Library"
                aria-label="库根目录"
              />
              <Button
                variant="outline"
                className="h-8 gap-1.5 px-2.5 text-xs"
                onClick={() => void chooseRoot()}
              >
                <FolderSearch className="size-3.5" />
                从磁盘选择
              </Button>
              <Button
                className="h-8 gap-1.5 px-2.5 text-xs"
                disabled={!ready || !rootDirty}
                onClick={saveRoot}
              >
                <Save className="size-3.5" />
                保存
              </Button>
            </div>
            <span className="text-2xs text-muted-foreground">
              {library.settings.root === rootDraft.trim()
                ? "与已保存一致"
                : "有未保存的修改"}
            </span>
          </section>

          <section className="flex flex-col gap-3 rounded-xl border border-border bg-card/40 p-3">
            <div className="flex items-center gap-2">
              <Settings2 className="size-3.5 text-muted-foreground" />
              <h3 className="text-sm font-semibold text-foreground">
                导入与缩略图
              </h3>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="min-w-0">
                <span className="text-xs font-medium text-foreground">
                  缩略图长边尺寸
                </span>
                <p className="text-2xs text-muted-foreground">
                  越大越清晰，生成与存储成本也越高。
                </p>
              </div>
              <Select
                value={thumbnailSize}
                onValueChange={(value) => {
                  setThumbnailSize(value);
                  assetVaultStore.updateSettings({
                    thumbnailSize: Number(value),
                  });
                  notify({ title: `缩略图尺寸已设为 ${value}px` });
                }}
                disabled={!ready}
              >
                <SelectTrigger className="h-8 w-[104px] text-xs" aria-label="缩略图尺寸">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {THUMBNAIL_OPTIONS.map((size) => (
                    <SelectItem key={size} value={String(size)} className="text-xs">
                      {size}px
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>

            <Separator />

            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="min-w-0">
                <span className="text-xs font-medium text-foreground">
                  监听已绑定文件夹
                </span>
                <p className="text-2xs text-muted-foreground">
                  开启后由宿主推送增删改事件，自动刷新索引。
                </p>
              </div>
              <Switch
                checked={watchFolders}
                disabled={!ready}
                aria-label="监听已绑定文件夹"
                onCheckedChange={(checked) => {
                  setWatchFolders(checked);
                  assetVaultStore.updateSettings({ watchFolders: checked });
                  notify({
                    title: checked ? "已开启文件夹监听" : "已关闭文件夹监听",
                  });
                }}
              />
            </div>

            <Separator />

            <div className="flex flex-col gap-1.5">
              <span className="text-xs font-medium text-foreground">
                默认导入方式
              </span>
              <SegmentedControl
                label="默认导入方式"
                value={importMode}
                disabled={!ready}
                onValueChange={(value) => {
                  setImportMode(value);
                  assetVaultStore.updateSettings({ importMode: value });
                  notify({ title: `默认导入方式：${IMPORT_MODE_LABEL[value]}` });
                }}
                options={MODE_OPTIONS.map((value) => ({
                  value,
                  label: IMPORT_MODE_LABEL[value],
                }))}
              />
              <p className="text-2xs leading-relaxed text-muted-foreground">
                {IMPORT_MODE_HINT[importMode]} 导入页仍可临时覆盖。
              </p>
            </div>

            <Separator />

            <div className="flex flex-col gap-1.5">
              <span className="text-xs font-medium text-foreground">
                移入回收站时的文件处理
              </span>
              <SegmentedControl
                label="回收站文件策略"
                value={trashMode}
                disabled={!ready}
                onValueChange={(value) => {
                  setTrashMode(value);
                  assetVaultStore.setTrashOptions({
                    mode: value,
                    deleteFilesOnPurge: deleteOnPurge,
                  });
                  notify({ title: `回收站：${TRASH_MODE_LABEL[value]}` });
                }}
                options={TRASH_MODE_OPTIONS.map((value) => ({
                  value,
                  label: TRASH_MODE_LABEL[value],
                }))}
              />
              <p className="text-2xs leading-relaxed text-muted-foreground">
                {trashMode === "move"
                  ? "文件会移动到库根目录的 trash/ 子目录；还原时移回原路径。"
                  : "只把资产移出索引，磁盘文件保持原位，还原只是恢复索引。"}
              </p>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="min-w-0">
                <span className="text-xs font-medium text-foreground">
                  彻底删除时同时删磁盘文件
                </span>
                <p className="text-2xs text-muted-foreground">
                  关闭后「彻底删除」只清理索引与缩略图，文件保留。
                </p>
              </div>
              <Switch
                checked={deleteOnPurge}
                disabled={!ready}
                aria-label="彻底删除时同时删磁盘文件"
                onCheckedChange={(checked) => {
                  setDeleteOnPurge(checked);
                  assetVaultStore.setTrashOptions({
                    mode: trashMode,
                    deleteFilesOnPurge: checked,
                  });
                  notify({
                    title: checked
                      ? "彻底删除会同时删磁盘文件"
                      : "彻底删除只清理索引",
                  });
                }}
              />
            </div>
          </section>

          <section className="flex flex-col gap-3 rounded-xl border border-border bg-card/40 p-3">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <HardDriveDownload className="size-3.5 text-muted-foreground" />
                <h3 className="text-sm font-semibold text-foreground">
                  忽略规则
                </h3>
              </div>
              <Badge variant="secondary" className="num">
                {parsedRules.length} 条
              </Badge>
            </div>
            <p className="text-xs leading-relaxed text-muted-foreground">
              每行一条，按文件名比较，支持 `*` 与 `?` 通配；扫描目录与导入都会跳过命中项。
            </p>
            <Textarea
              value={rulesDraft}
              onChange={(event) => setRulesDraft(event.target.value)}
              rows={4}
              className="num min-h-[88px] resize-none text-xs"
              placeholder={".git\nnode_modules\n*.tmp\n~$*"}
              aria-label="忽略规则"
            />
            <div className="flex flex-wrap items-center gap-2">
              <Button
                className="h-8 gap-1.5 px-2.5 text-xs"
                disabled={!ready || !rulesDirty}
                onClick={saveRules}
              >
                <Save className="size-3.5" />
                保存规则
              </Button>
              <Button
                variant="outline"
                className="h-8 px-2.5 text-xs"
                onClick={() => setRulesDraft([...SUGGESTED_RULES].join("\n"))}
              >
                填入建议值
              </Button>
              <Button
                variant="ghost"
                className="h-8 px-2.5 text-xs"
                disabled={!rulesDirty}
                onClick={() => setRulesDraft(library.settings.ignoreRules.join("\n"))}
              >
                撤销修改
              </Button>
            </div>
          </section>

          <section className="flex flex-col gap-3 rounded-xl border border-border bg-card/40 p-3">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <Download className="size-3.5 text-muted-foreground" />
                <h3 className="text-sm font-semibold text-foreground">
                  导出 / 导入
                </h3>
              </div>
              <Badge variant="outline" className="num">
                JSON + 缩略图
              </Badge>
            </div>
            <p className="text-xs leading-relaxed text-muted-foreground">
              导出一个自包含目录（库 JSON + 扁平化的缩略图），可在另一台机器上导入。
              合并按「路径 + 大小 + 修改时间」去重；替换会先备份当前库。
            </p>
            <div className="flex flex-wrap items-center gap-2">
              <SegmentedControl<"merge" | "replace">
                label="导入方式"
                value={transferMode}
                disabled={!ready || transferBusy}
                onValueChange={(value) => setTransferMode(value)}
                options={[
                  { value: "merge", label: "合并" },
                  { value: "replace", label: "替换" },
                ]}
              />
              <span className="text-2xs text-muted-foreground">
                {transferMode === "merge"
                  ? "保留现有数据，只补缺失项与缩略图"
                  : "覆盖前自动备份为 assetvault-library.bak-<时间>.json"}
              </span>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <Button
                variant="outline"
                className="h-8 gap-1.5 px-2.5 text-xs"
                disabled={!ready || transferBusy}
                onClick={() => void handleExportLibrary()}
              >
                <Download className="size-3.5" />
                导出库…
              </Button>
              <Button
                variant="outline"
                className="h-8 gap-1.5 px-2.5 text-xs"
                disabled={!ready || transferBusy}
                onClick={() => void handleImportLibrary()}
              >
                <Upload className="size-3.5" />
                导入库…
              </Button>
              {transferBusy ? (
                <span className="flex items-center gap-1.5 text-2xs text-muted-foreground">
                  <RefreshCw className="size-3 animate-spin" />
                  处理中…
                </span>
              ) : null}
            </div>
            {lastTransfer ? (
              <p className="num break-all rounded-md bg-secondary/50 px-2 py-1.5 text-2xs leading-relaxed text-muted-foreground">
                {lastTransfer}
              </p>
            ) : null}
          </section>

          <section className="flex flex-col gap-3 rounded-xl border border-border bg-card/40 p-3">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <Images className="size-3.5 text-muted-foreground" />
                <h3 className="text-sm font-semibold text-foreground">
                  缩略图
                </h3>
              </div>
              <Badge variant="outline" className="num">
                {status?.thumbnails ?? 0} 张缓存
              </Badge>
            </div>
            <p className="text-xs leading-relaxed text-muted-foreground">
              扫描全库未删除资产，为「没有缩略图 / 缩略图文件丢失」且源文件仍存在的资产
              重新生成 <span className="num">thumbs/&lt;id&gt;.webp</span>
              ，并把新路径写回库索引。视频与未知类型没有可用缩略图时会跳过。
            </p>
            <div className="flex flex-wrap items-center gap-2">
              <Button
                variant="outline"
                className="h-8 gap-1.5 px-2.5 text-xs"
                disabled={!ready || thumbBusy}
                onClick={() => void handleRebuildThumbnails()}
              >
                {thumbBusy ? (
                  <RefreshCw className="size-3.5 animate-spin" />
                ) : (
                  <Images className="size-3.5" />
                )}
                {thumbBusy ? "正在重建…" : "重建全库缩略图"}
              </Button>
              {thumbBusy ? (
                <span className="flex items-center gap-1.5 text-2xs text-muted-foreground">
                  <RefreshCw className="size-3 animate-spin" />
                  正在为缺失缩略图的资产生成…
                </span>
              ) : null}
            </div>
            {lastThumbRebuild ? (
              <p className="num break-all rounded-md bg-secondary/50 px-2 py-1.5 text-2xs leading-relaxed text-muted-foreground">
                {lastThumbRebuild}
              </p>
            ) : null}
          </section>

          <section className="flex flex-col gap-3 rounded-xl border border-border bg-card/40 p-3">
            <div className="flex items-center gap-2">
              <RefreshCw className="size-3.5 text-muted-foreground" />
              <h3 className="text-sm font-semibold text-foreground">维护</h3>
            </div>
            {rebuilding ? (
              <div className="flex flex-col gap-1.5">
                <span className="text-xs text-muted-foreground">
                  正在重建索引（重新读取演示库）…
                </span>
                <Progress indeterminate className="h-1.5" />
              </div>
            ) : null}
            <div className="flex flex-wrap items-center gap-2">
              <Button
                variant="outline"
                className="h-8 gap-1.5 px-2.5 text-xs"
                disabled={!ready || rebuilding}
                onClick={() => {
                  setRebuilding(true);
                  assetVaultStore.rebuildIndex();
                }}
              >
                <RefreshCw className="size-3.5" />
                重建索引
              </Button>
              <Tooltip>
                <TooltipTrigger asChild>
                  <span>
                    <Button
                      variant={confirmPurge ? "destructive" : "outline"}
                      className="h-8 gap-1.5 px-2.5 text-xs"
                      disabled={!ready || (status?.trashed ?? 0) === 0}
                      onClick={() => {
                        if (!confirmPurge) {
                          setConfirmPurge(true);
                          notify({
                            title: "再次点击以确认清空回收站",
                            description: `将彻底删除 ${status?.trashed ?? 0} 项资产及其缩略图引用${deleteOnPurge ? "，并删除磁盘文件" : ""}。`,
                          });
                          return;
                        }
                        setConfirmPurge(false);
                        void assetVaultStore
                          .purgeTrashWithFiles({ deleteFiles: deleteOnPurge })
                          .then((result) => {
                            notify({
                              title: "回收站已清空",
                              description: `删除 ${result.assets} 项资产、${result.projects} 个项目${
                                result.deleted > 0
                                  ? `；磁盘文件删除 ${result.deleted} 个`
                                  : ""
                              }${result.failed > 0 ? `，失败 ${result.failed} 个` : ""}。`,
                            });
                          })
                          .catch((error: unknown) => {
                            notify({
                              destructive: true,
                              title: "清空回收站失败",
                              description:
                                error instanceof Error
                                  ? error.message
                                  : String(error),
                            });
                          });
                      }}
                    >
                      <Trash2 className="size-3.5" />
                      {confirmPurge ? "确认清空回收站" : "清空回收站"}
                    </Button>
                  </span>
                </TooltipTrigger>
                <TooltipContent>
                  {(status?.trashed ?? 0) === 0
                    ? "回收站是空的"
                    : `回收站内 ${status?.trashed ?? 0} 项资产`}
                </TooltipContent>
              </Tooltip>
              <Button
                variant="ghost"
                className="h-8 px-2.5 text-xs"
                disabled={!initialized}
                onClick={resetDrafts}
              >
                撤销全部未保存修改
              </Button>
            </div>
            <p className="text-2xs leading-relaxed text-muted-foreground">
              重建索引会把库恢复为内置演示数据；真实实现会重新扫描根目录并重建缩略图缓存。清空回收站不可撤销。
            </p>
          </section>
        </div>

        {/* 右：索引状态 */}
        <aside className="flex flex-col gap-4 lg:sticky lg:top-4 lg:self-start">
          <section className="flex flex-col gap-2 rounded-xl border border-border bg-card/40 p-3">
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-semibold text-foreground">索引状态</h3>
              <Badge variant="outline" className="num">
                rev {status?.revision ?? 0}
              </Badge>
            </div>
            {!status ? (
              <p className="py-4 text-xs text-muted-foreground">
                索引尚未就绪，稍候会自动刷新。
              </p>
            ) : (
              <dl className="divide-y divide-border">
                {[
                  { label: "资产", value: status.assets },
                  { label: "项目", value: status.projects },
                  { label: "回收站", value: status.trashed },
                  { label: "丢失文件", value: status.missing },
                  { label: "标签", value: status.tags },
                  { label: "缩略图", value: status.thumbnails },
                  { label: "监听文件夹", value: status.watchedFolders },
                ].map((row) => (
                  <div
                    key={row.label}
                    className="flex items-center justify-between py-1.5"
                  >
                    <dt className="text-xs text-muted-foreground">
                      {row.label}
                    </dt>
                    <dd className="num text-xs font-medium text-foreground">
                      {row.value}
                    </dd>
                  </div>
                ))}
                <div className="flex items-center justify-between py-1.5">
                  <dt className="text-xs text-muted-foreground">最后索引</dt>
                  <dd className="num text-xs text-foreground">
                    {status.lastIndexedAt
                      ? formatDateTime(status.lastIndexedAt)
                      : "从未"}
                  </dd>
                </div>
              </dl>
            )}
            {status && status.missing > 0 ? (
              <div className="mt-1 flex items-start gap-1.5 rounded-md bg-secondary/60 px-2 py-1.5 text-2xs leading-relaxed text-muted-foreground">
                <AlertTriangle className="mt-0.5 size-3 shrink-0" />
                <span>
                  {status.missing} 项资产的原文件已不可读，可在素材库用「刷新文件」重新探测。
                </span>
              </div>
            ) : null}
          </section>

          <section className="flex flex-col gap-2 rounded-xl border border-border bg-card/40 p-3">
            <h3 className="text-sm font-semibold text-foreground">存储与宿主</h3>
            <p className="text-2xs leading-relaxed text-muted-foreground">
              当前是 localStorage 持久化模型（键名由存储层私有维护），索引、项目与设置一起保存。
              桌面宿主接好 `assetvault_*` 命令后会切换为 SQLite + 文件系统索引。
            </p>
            <Separator />
            <p className="text-2xs leading-relaxed text-muted-foreground">
              需要的宿主命令：pick_directory / scan_directory / read_file_metadata /
              generate_thumbnail / watch_library / open_path / reveal_path，签名见交付清单。
            </p>
          </section>
        </aside>
      </div>
    </div>
  );
}

export const route: import("@/lib/page-meta").PageMeta = {
  path: "/assetvault-settings",
  title: "库设置",
  icon: "Settings2",
  group: "主导航",
  app: "assetvault",
  parent: "/assetvault",
  overlaySize: "md",
  order: 45,
  desc: "AssetVault：库根目录、忽略规则、索引状态与重建",
  status: "demo",
  edition: "suite",
};

export default function AssetVaultSettingsRoute() {
  return <AssetVaultLibraryPage />;
}


