/**
 * AssetVault · 导入（源 `features/import/import_dialog.dart` +
 * `core/services/import_service.dart` + `core/services/scan_service.dart`）。
 *
 * 拖放区 → 待导入清单 → 忽略规则预检 → 目标项目/角色/导入方式/标签/备注 →
 * 执行导入 → 结果统计。拖放与目录选择在桌面宿主由 Tauri 命令提供绝对路径；
 * 浏览器预览环境用 mock（见 `tauri-bridge.ts`）。
 */

import * as React from "react";
import {
  AlertTriangle,
  CheckCircle2,
  Files,
  FolderPlus,
  HardDriveDownload,
  Plus,
  ScanLine,
  Upload,
  X,
} from "lucide-react";

import { SectionHeader } from "@/components/section-header";
import { useOverlayDirty } from "@/components/page-overlay";
import { Alert } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Empty } from "@/components/ui/empty";
import { Progress } from "@/components/ui/progress";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { SegmentedControl } from "@/components/ui/segmented";
import { Separator } from "@/components/ui/separator";
import { TagInput } from "@/components/ui/tag-input";
import { Textarea } from "@/components/ui/textarea";
import { notify } from "@/lib/notify";
import { cn } from "@/lib/utils";

import {
  assetVaultStore,
  matchesIgnoreRule,
  useLibrary,
} from "@/apps/assetvault/library-store";
import {
  bridgeAvailable,
  pickDirectory,
  pickFiles,
  scanDirectory,
} from "@/apps/assetvault/tauri-bridge";
import { formatBytes } from "@/apps/assetvault/format";
import { useHostDrop } from "@/apps/assetvault/use-host-drop";
import {
  ASSET_ROLE_LABEL,
  IMPORT_MODE_HINT,
  IMPORT_MODE_LABEL,
  type AssetRole,
  type ImportMode,
  type ImportResult,
} from "@/apps/assetvault/types";

const NONE_VALUE = "__none__";

const ROLE_OPTIONS: readonly AssetRole[] = [
  "material",
  "output",
  "reference",
  "uncategorized",
];

const MODE_OPTIONS: readonly ImportMode[] = ["reference", "copy"];

function baseName(path: string): string {
  const parts = path.split(/[\\/]/);
  return parts[parts.length - 1] || path;
}

function dirName(path: string): string {
  const index = path.search(/[\\/][^\\/]*$/);
  return index > 0 ? path.slice(0, index) : "";
}

export function AssetVaultImportPage() {
  const library = useLibrary();

  React.useEffect(() => {
    assetVaultStore.open();
  }, []);

  const [pending, setPending] = React.useState<readonly string[]>(() => []);
  const [pathDraft, setPathDraft] = React.useState("");
  const [dropActive, setDropActive] = React.useState(false);
  const [projectId, setProjectId] = React.useState<string>(NONE_VALUE);
  const [role, setRole] = React.useState<AssetRole>("material");
  const [mode, setMode] = React.useState<ImportMode>("reference");
  const [tags, setTags] = React.useState<readonly string[]>(() => []);
  const [note, setNote] = React.useState("");
  const [rulesDraft, setRulesDraft] = React.useState("");
  const [lastResult, setLastResult] = React.useState<ImportResult | null>(null);
  const [initialized, setInitialized] = React.useState(false);

  // 浮层守门：已选素材但还没导入时，点灰区先确认，避免误丢选择。
  useOverlayDirty(pending.length > 0);

  React.useEffect(() => {
    if (initialized || library.status !== "ready") return;
    setMode(library.settings.importMode);
    setRulesDraft(library.settings.ignoreRules.join("\n"));
    setInitialized(true);
  }, [initialized, library.settings.ignoreRules, library.settings.importMode, library.status]);

  const rules = React.useMemo(
    () =>
      rulesDraft
        .split("\n")
        .map((line) => line.trim())
        .filter((line) => line.length > 0),
    [rulesDraft],
  );

  const ignoredPaths = React.useMemo(
    () => pending.filter((path) => matchesIgnoreRule(baseName(path), rules)),
    [pending, rules],
  );
  const importable = React.useMemo(
    () =>
      pending.filter((path) => !matchesIgnoreRule(baseName(path), rules)),
    [pending, rules],
  );

  const ready = library.status === "ready";
  const scan = library.scan;
  const projectOptions = library.projects.filter((item) => !item.isDeleted);

  useHostDrop({
    onPaths: (paths) => {
      if (paths.length === 0) return;
      // 目录会在 addPaths 里递归展开，计数由它自己提示。
      void addPaths(paths);
    },
    onActiveChange: setDropActive,
  });

  /**
   * spec D：目录（拖入 / 选择目录 / 粘贴路径）在清单阶段就递归展开，用户点「导入」
   * 之前能看到真实文件数。后端 `assetvault_import_paths` 对目录本身也会递归
   * （ingest.rs → walk_files），这里展开只是让清单与统计对齐，不改变落库结果；
   * 展开失败（不是目录 / 不可读）时按文件处理，由导入阶段回报 failed。
   */
  async function addPaths(paths: readonly string[]) {
    const cleaned = paths
      .map((path) => path.trim())
      .filter((path) => path.length > 0);
    if (cleaned.length === 0) return;

    const expanded: string[] = [];
    const dirNotes: string[] = [];
    for (const path of cleaned) {
      if (bridgeAvailable()) {
        try {
          const result = await scanDirectory({
            root: path,
            recursive: true,
            ignore: rules,
          });
          if (result.data.length > 0) {
            for (const entry of result.data) {
              if (!entry.isDirectory) expanded.push(entry.path);
            }
            dirNotes.push(
              `${baseName(path)}\\ · ${result.data.filter((entry) => !entry.isDirectory).length} 个文件`,
            );
            continue;
          }
          // 目录存在但没有可登记的文件（空目录或全部命中忽略规则）。
          dirNotes.push(`${baseName(path)}\\ · 0 个文件（空目录或已忽略）`);
          continue;
        } catch {
          // 不是目录：当作单个文件加入。
        }
      }
      expanded.push(path);
    }

    if (expanded.length === 0) {
      notify({
        destructive: true,
        title: "没有可导入的文件",
        description: dirNotes.length > 0 ? dirNotes.join("；") : undefined,
      });
      return;
    }

    setPending((previous) => {
      const set = new Set(previous);
      for (const path of expanded) set.add(path);
      return [...set];
    });
    setLastResult(null);
    notify({
      title: `已加入 ${expanded.length} 个文件`,
      description: dirNotes.length > 0 ? dirNotes.slice(0, 3).join("；") : undefined,
    });
  }

  // 浏览页收到宿主拖放后跳到本页：把暂存的路径接过来。
  React.useEffect(() => {
    if (!ready) return;
    const raw = window.sessionStorage.getItem("assetvault:pending-paths");
    if (!raw) return;
    window.sessionStorage.removeItem("assetvault:pending-paths");
    try {
      const parsed: unknown = JSON.parse(raw);
      if (Array.isArray(parsed) && parsed.every((item) => typeof item === "string")) {
        const paths = parsed as string[];
        void addPaths(paths);
      }
    } catch {
      // 脏数据直接丢弃，不阻塞页面。
    }
  }, [ready]);

  function addFromDraft() {
    const parts = pathDraft
      .split("\n")
      .flatMap((line) => line.split(/[;；]/))
      .map((part) => part.trim())
      .filter((part) => part.length > 0);
    if (parts.length === 0) {
      notify({ destructive: true, title: "请先填写文件或目录路径" });
      return;
    }
    void addPaths(parts);
    setPathDraft("");
  }

  async function chooseFiles() {
    const result = await pickFiles();
    if (result.data.length > 0) {
      void addPaths(result.data);
      return;
    }
    notify({
      title: result.mocked ? "浏览器环境无法读取文件路径" : "已取消",
      description: result.mocked
        ? "桌面宿主接好 assetvault_pick_files 后即可多选；这里可手动粘贴绝对路径。"
        : undefined,
    });
  }

  async function chooseFolder() {
    const result = await pickDirectory();
    if (result.data) {
      void addPaths([result.data]);
      return;
    }
    notify({
      title: result.mocked ? "浏览器环境无法选择目录" : "已取消",
      description: result.mocked
        ? "桌面宿主接好 assetvault_pick_directory 后即可递归扫描；这里可手动粘贴目录路径。"
        : undefined,
    });
  }

  function handleDrop(event: React.DragEvent<HTMLDivElement>) {
    event.preventDefault();
    setDropActive(false);
    const files = Array.from(event.dataTransfer.files);
    // spec D：目录拖入时给出明确提示，而不是静默丢弃。
    const hasDirectory = Array.from(event.dataTransfer.items ?? []).some(
      (item) =>
        item.kind === "file" &&
        item.webkitGetAsEntry?.()?.isDirectory === true,
    );
    if (files.length === 0) {
      if (hasDirectory && !bridgeAvailable()) {
        notify({
          title: "拖入的是目录",
          description:
            "浏览器预览拿不到目录的绝对路径；桌面宿主里拖入目录会自动递归展开成文件。",
        });
      }
      return;
    }
    const withPath = files
      .map((file) => (file as File & { path?: string }).path)
      .filter((path): path is string => Boolean(path));
    if (withPath.length === 0) {
      // 桌面宿主（dragDropEnabled: true）不派发 HTML5 drop，路径走 useHostDrop。
      if (bridgeAvailable()) return;
      notify({
        title: hasDirectory
          ? "拖入的是目录，浏览器拿不到绝对路径"
          : "拖放没有携带绝对路径",
        description: hasDirectory
          ? "桌面宿主里拖入目录会递归展开；浏览器预览请手动粘贴目录路径（如 D:\\\\Assets）。"
          : "浏览器预览只能拿到文件名；桌面宿主里拖放会直接拿到绝对路径。当前请用「选择文件」或手动粘贴路径。",
      });
      return;
    }
    void addPaths(withPath);
  }

  async function runImport() {
    if (!ready) return;
    if (importable.length === 0) {
      notify({ destructive: true, title: "没有可导入的文件" });
      return;
    }
    const result = await assetVaultStore.importPaths(
      {
        paths: [...importable],
        projectId: projectId === NONE_VALUE ? null : projectId,
        role,
        mode,
      },
      { ignoreRules: rules },
    );

    const cleanNote = note.trim();
    if (tags.length > 0 || cleanNote.length > 0) {
      const snapshot = assetVaultStore.getSnapshot();
      const targetPaths = new Set(importable);
      const ids = snapshot.assets
        .filter((asset) => targetPaths.has(asset.path))
        .map((asset) => asset.id);
      if (ids.length > 0) {
        assetVaultStore.updateAssetMetadata(ids, {
          tags: tags.length > 0 ? [...tags] : undefined,
          note: cleanNote.length > 0 ? cleanNote : undefined,
        });
      }
    }

    setLastResult(result);
    setPending([]);
    setTags([]);
    setNote("");
    notify({
      title: `导入完成：${result.imported} 项`,
      description: `跳过 ${result.skipped} · 忽略 ${result.ignored} · 失败 ${result.failed}`,
    });
  }

  return (
    <div className="page-pad h-full overflow-y-auto">
      <SectionHeader
        title="导入"
        subtitle="把磁盘上的文件或目录登记进库：拖放、选择目录，或直接粘贴路径"
        trailing={
          <>
            <Badge variant="secondary" className="num">
              待导入 {pending.length}
            </Badge>
            <Button
              variant="outline"
              className="h-8 gap-1.5 px-2.5 text-xs"
              onClick={() => void chooseFolder()}
            >
              <FolderPlus className="size-3.5" />
              选择目录
            </Button>
            <Button
              className="h-8 gap-1.5 px-2.5 text-xs"
              onClick={() => void chooseFiles()}
            >
              <Files className="size-3.5" />
              选择文件
            </Button>
          </>
        }
      />

      {!bridgeAvailable() ? (
        <div className="mt-4">
          <Alert
            variant="info"
            title="桌面宿主未接入，当前为演示数据"
            description="文件元数据、缩略图、目录扫描与变更监视都通过 assetvault_* 命令下发；浏览器环境使用 mock 路径，导入结果可用于预览流程。"
          />
        </div>
      ) : null}

      <div className="mt-4 grid gap-4 lg:grid-cols-[minmax(0,1fr)_340px]">
        {/* 左：拖放区 + 清单 */}
        <div className="flex min-w-0 flex-col gap-4">
          <div
            role="button"
            tabIndex={0}
            aria-label="拖放文件到此处，或点击选择文件"
            onDragOver={(event) => {
              event.preventDefault();
              setDropActive(true);
            }}
            onDragLeave={() => setDropActive(false)}
            onDrop={handleDrop}
            onClick={() => void chooseFiles()}
            onKeyDown={(event) => {
              if (event.key === "Enter" || event.key === " ") {
                event.preventDefault();
                void chooseFiles();
              }
            }}
            className={cn(
              "flex cursor-pointer flex-col items-center justify-center gap-2 rounded-xl border border-dashed px-6 py-10 text-center transition-colors outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background",
              dropActive
                ? "border-foreground/40 bg-secondary/60"
                : "border-border bg-card/40 hover:border-foreground/25",
            )}
          >
            <span className="grid size-10 place-items-center rounded-full bg-secondary">
              <Upload className="size-4 text-muted-foreground" />
            </span>
            <span className="text-sm font-medium text-foreground">
              拖放文件或文件夹到此处
            </span>
            <span className="max-w-md text-xs leading-relaxed text-muted-foreground">
              也可以点击选择文件；目录会按递归扫描处理。图片、视频、音频、文档与设计稿按扩展名识别类型。
            </span>
          </div>

          <div className="flex flex-col gap-2 rounded-xl border border-border bg-card/40 p-3">
            <span className="text-xs font-medium text-muted-foreground">
              手动添加路径（每行一条，支持分号分隔）
            </span>
            <div className="flex items-start gap-2">
              <Textarea
                value={pathDraft}
                onChange={(event) => setPathDraft(event.target.value)}
                onKeyDown={(event) => {
                  if (event.key === "Enter" && (event.metaKey || event.ctrlKey)) {
                    event.preventDefault();
                    addFromDraft();
                  }
                }}
                rows={2}
                className="num min-h-[52px] flex-1 resize-none text-xs"
                placeholder={"D:\\Assets\\BrandRefresh\\主视觉-v3.png\nD:\\Assets\\BrandRefresh\\导出"}
              />
              <Button
                variant="outline"
                className="h-8 shrink-0 gap-1.5 px-2.5 text-xs"
                onClick={addFromDraft}
              >
                <Plus className="size-3.5" />
                添加
              </Button>
            </div>
            <span className="text-2xs text-muted-foreground">
              提示：Ctrl/⌘ + Enter 快速添加
            </span>
          </div>

          <div className="overflow-hidden rounded-xl border border-border bg-card/40">
            <div className="flex items-center justify-between border-b border-border px-3 py-2">
              <span className="text-xs font-medium text-muted-foreground">
                待导入清单
              </span>
              <div className="flex items-center gap-2">
                <span className="num text-2xs text-muted-foreground">
                  可导入 {importable.length} · 被忽略 {ignoredPaths.length}
                </span>
                <Button
                  variant="ghost"
                  className="h-7 px-2 text-xs"
                  disabled={pending.length === 0}
                  onClick={() => {
                    setPending([]);
                    setLastResult(null);
                  }}
                >
                  清空
                </Button>
              </div>
            </div>

            {pending.length === 0 ? (
              <div className="p-6">
                <Empty
                  icon={<Files className="size-5" />}
                  title="清单是空的"
                  description="拖放、选择文件，或在上面的文本框粘贴绝对路径。"
                />
              </div>
            ) : (
              <ul className="max-h-[420px] divide-y divide-border overflow-y-auto">
                {pending.map((path) => {
                  const ignored = matchesIgnoreRule(baseName(path), rules);
                  return (
                    <li
                      key={path}
                      className="flex items-start gap-2 px-3 py-2"
                    >
                      <span className="mt-0.5 shrink-0">
                        {ignored ? (
                          <AlertTriangle className="size-3.5 text-muted-foreground" />
                        ) : (
                          <CheckCircle2 className="size-3.5 text-muted-foreground" />
                        )}
                      </span>
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-1.5">
                          <span className="min-w-0 truncate text-xs font-medium text-foreground">
                            {baseName(path)}
                          </span>
                          {ignored ? (
                            <Badge variant="outline" className="shrink-0">
                              被忽略
                            </Badge>
                          ) : (
                            <Badge variant="secondary" className="shrink-0">
                              待登记
                            </Badge>
                          )}
                        </div>
                        <span className="num block truncate text-2xs text-muted-foreground">
                          {dirName(path) || "—"}
                        </span>
                      </div>
                      <Button
                        variant="ghost"
                        size="icon"
                        className="size-6 shrink-0"
                        aria-label={`从清单移除 ${baseName(path)}`}
                        onClick={() =>
                          setPending((previous) =>
                            previous.filter((item) => item !== path),
                          )
                        }
                      >
                        <X className="size-3.5" />
                      </Button>
                    </li>
                  );
                })}
              </ul>
            )}
          </div>

          {ignoredPaths.length > 0 ? (
            <Alert
              variant="warning"
              title={`${ignoredPaths.length} 个条目命中忽略规则，不会导入`}
              description={`命中：${ignoredPaths
                .slice(0, 3)
                .map((path) => baseName(path))
                .join("、")}${ignoredPaths.length > 3 ? " 等" : ""}。规则可在右侧修改，或到「库设置」调整为库默认。`}
            />
          ) : null}

          {scan.running ? (
            <div
              className="flex flex-col gap-2 rounded-xl border border-border bg-card/40 p-3"
              role="status"
              aria-live="polite"
            >
              <div className="flex items-center justify-between text-xs">
                <span className="inline-flex items-center gap-1.5 font-medium">
                  <ScanLine className="size-3.5 animate-pulse text-primary" />
                  {scan.found > 0 ? "正在导入…" : "正在展开目录…"}
                </span>
                <span className="num text-muted-foreground">
                  {scan.scanned} / {scan.found}
                </span>
              </div>
              <Progress
                value={scan.found > 0 ? scan.scanned : 0}
                max={Math.max(scan.found, 1)}
                indeterminate={scan.found === 0}
              />
              <p
                className="truncate text-[11px] text-muted-foreground"
                title={scan.currentPath ?? undefined}
              >
                已导入 {scan.imported} 项 · {scan.currentPath ?? "收尾中…"}
              </p>
            </div>
          ) : null}

          {lastResult ? (
            <Alert
              variant={lastResult.failed > 0 ? "warning" : "success"}
              title={`上次导入：成功 ${lastResult.imported} 项`}
              description={[
                `跳过 ${lastResult.skipped}（已登记）`,
                `忽略 ${lastResult.ignored}`,
                `失败 ${lastResult.failed}`,
                lastResult.copied ? `复制 ${lastResult.copied}` : null,
                lastResult.thumbnails ? `缩略图 ${lastResult.thumbnails}` : null,
                lastResult.totalBytes ? formatBytes(lastResult.totalBytes) : null,
                lastResult.tookMs ? `${lastResult.tookMs} ms` : null,
              ]
                .filter(Boolean)
                .join(" · ")}
            />
          ) : null}
        </div>

        {/* 右：导入选项 */}
        <div className="flex flex-col gap-4 lg:sticky lg:top-4 lg:self-start">
          <div className="flex flex-col gap-3 rounded-xl border border-border bg-card/40 p-3">
            <div>
              <span className="mb-1.5 block text-xs font-medium text-muted-foreground">
                目标项目
              </span>
              <Select value={projectId} onValueChange={setProjectId}>
                <SelectTrigger className="h-8 text-xs" aria-label="目标项目">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value={NONE_VALUE} className="text-xs">
                    未归档
                  </SelectItem>
                  {projectOptions.map((item) => (
                    <SelectItem key={item.id} value={item.id} className="text-xs">
                      {item.name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>

            <div>
              <span className="mb-1.5 block text-xs font-medium text-muted-foreground">
                资产角色
              </span>
              <Select
                value={role}
                onValueChange={(value) => setRole(value as AssetRole)}
              >
                <SelectTrigger className="h-8 text-xs" aria-label="资产角色">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {ROLE_OPTIONS.map((value) => (
                    <SelectItem key={value} value={value} className="text-xs">
                      {ASSET_ROLE_LABEL[value]}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>

            <div>
              <span className="mb-1.5 block text-xs font-medium text-muted-foreground">
                导入方式
              </span>
              <SegmentedControl
                label="导入方式"
                value={mode}
                onValueChange={setMode}
                options={MODE_OPTIONS.map((value) => ({
                  value,
                  label: IMPORT_MODE_LABEL[value],
                }))}
              />
              <p className="mt-1.5 text-2xs leading-relaxed text-muted-foreground">
                {IMPORT_MODE_HINT[mode]}
              </p>
            </div>

            <Separator />

            <div>
              <span className="mb-1.5 block text-xs font-medium text-muted-foreground">
                标签（可选，导入后追加）
              </span>
              <TagInput
                value={tags}
                onValueChange={(next) => setTags(next)}
                placeholder="回车添加标签"
                maxTags={6}
                aria-label="导入标签"
              />
            </div>

            <div>
              <span className="mb-1.5 block text-xs font-medium text-muted-foreground">
                备注（可选）
              </span>
              <Textarea
                value={note}
                onChange={(event) => setNote(event.target.value)}
                rows={2}
                className="min-h-[48px] resize-none text-xs"
                placeholder="例如：客户 2026-01 定稿批次"
              />
            </div>
          </div>

          <div className="flex flex-col gap-3 rounded-xl border border-border bg-card/40 p-3">
            <div className="flex items-center justify-between">
              <span className="text-xs font-medium text-muted-foreground">
                忽略规则（本次导入生效）
              </span>
              <Badge variant="secondary" className="num">
                {rules.length}
              </Badge>
            </div>
            <Textarea
              value={rulesDraft}
              onChange={(event) => setRulesDraft(event.target.value)}
              rows={4}
              className="num min-h-[76px] resize-none text-xs"
              placeholder={".git\nnode_modules\n*.tmp"}
            />
            <div className="flex flex-wrap items-center gap-2">
              <Button
                variant="outline"
                className="h-7 px-2 text-xs"
                onClick={() => {
                  setRulesDraft(library.settings.ignoreRules.join("\n"));
                  notify({ title: "已恢复库默认忽略规则" });
                }}
              >
                恢复库默认
              </Button>
              <Button
                variant="ghost"
                className="h-7 px-2 text-xs"
                onClick={() => {
                  assetVaultStore.updateSettings({ ignoreRules: [...rules] });
                  notify({ title: "已写入库默认忽略规则" });
                }}
              >
                设为库默认
              </Button>
            </div>
            <p className="text-2xs leading-relaxed text-muted-foreground">
              按文件名匹配，支持 `*` 与 `?` 通配；`.git`、
              `node_modules` 这类目录名也按文件名比较。
            </p>
          </div>

          <div className="flex items-center justify-between gap-2 rounded-xl border border-border bg-card/40 px-3 py-2.5">
            <span className="num text-2xs text-muted-foreground">
              将导入 {importable.length} 项
            </span>
            <Button
              className="h-8 gap-1.5 px-3 text-xs"
              disabled={!ready || importable.length === 0}
              onClick={() => void runImport()}
            >
              <HardDriveDownload className="size-3.5" />
              执行导入
            </Button>
          </div>

          {projectId !== NONE_VALUE ? (
            <Button
              variant="ghost"
              className="h-8 gap-1.5 px-2 text-xs text-muted-foreground"
              onClick={() => {
                assetVaultStore.scanProjectFolder(projectId);
                notify({
                  title: "已触发项目文件夹扫描",
                  description: "扫描进度会显示在「项目」页与这里的状态提示。",
                });
              }}
            >
              <ScanLine className="size-3.5" />
              扫描该项目绑定的文件夹
            </Button>
          ) : null}
        </div>
      </div>
    </div>
  );
}

export const route: import("@/lib/page-meta").PageMeta = {
  path: "/assetvault-import",
  title: "导入",
  icon: "Layers",
  group: "主导航",
  app: "assetvault",
  parent: "/assetvault",
  overlaySize: "md",
  order: 44,
  desc: "AssetVault：拖放/目录导入与忽略规则",
  status: "demo",
  edition: "suite",
};

export default function AssetVaultImportRoute() {
  return <AssetVaultImportPage />;
}


