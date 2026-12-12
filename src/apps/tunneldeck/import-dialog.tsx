/**
 * 「导入旧版配置」对话框。
 *
 * 打开时调用 `td_scan_legacy_configs` 扫描 `%USERPROFILE%\.cloudflared` 与
 * `%APPDATA%`/`%LOCALAPPDATA%` 下的 `config*.yml`；主配置默认勾选，备份默认
 * 不勾选。模式二选一：复制成托管配置（可编辑、可启停），或引用原文件（只读；启动请在原 YAML 侧）。
 */
import * as React from "react";
import {
  CircleAlert,
  Download,
  FileWarning,
  FolderSearch,
  Import,
  Loader2,
  RefreshCw,
  X,
} from "lucide-react";

import { Alert } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import { SegmentedControl } from "@/components/ui/segmented";
import { notify } from "@/lib/notify";

import { tunnelDeckActions } from "./store";
import {
  LEGACY_CONFIG_KIND_LABEL,
  type ImportCandidate,
  type ImportMode,
  type ImportReport,
} from "./types";

const MODE_OPTIONS = [
  { value: "copy", label: "复制到 TunnelDeck" },
  { value: "reference", label: "引用原文件" },
] as const;

const MODE_HINT: Record<ImportMode, string> = {
  copy: "把 YAML 复制到 TunnelDeck 数据目录，导入后可编辑、可删除；原文件保持不变。",
  reference: "直接读取 cloudflared 目录中的原文件：只读展示，不能在 TunnelDeck 内编辑/启动/删除；cloudflared 进程由原 YAML 侧管理。",
};

function errorText(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function formatSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  return `${(bytes / 1024).toFixed(1)} KB`;
}

function formatWhen(ms: number): string {
  if (!ms) return "—";
  return new Date(ms).toLocaleString("zh-CN", { hour12: false });
}

/**
 * 单个候选的导入预览：名字、UUID、规则列表、兜底规则与「新导入 / 已存在」徽标。
 * 与勾选集合无关——勾选决定导入哪些，预览只反映最后点开的那一份。
 */
function ImportPreview({ candidate }: { candidate: ImportCandidate }) {
  const already = candidate.alreadyImported;
  return (
    <aside
      aria-label="导入预览"
      className="flex flex-col gap-2 rounded-lg border border-border bg-muted/20 p-3"
    >
      <div className="flex flex-wrap items-center justify-between gap-1.5">
        <span className="text-xs font-medium text-foreground">导入预览</span>
        {candidate.parseError ? (
          <Badge variant="destructive" className="text-2xs">
            解析失败
          </Badge>
        ) : already ? (
          <Badge variant="outline" className="gap-1 text-2xs">
            <CircleAlert aria-hidden="true" className="size-3" />
            已存在同 UUID 隧道
          </Badge>
        ) : (
          <Badge variant="secondary" className="text-2xs">
            新导入
          </Badge>
        )}
      </div>

      <div className="flex flex-col gap-0.5">
        <span className="break-words text-sm font-medium text-foreground">
          {candidate.name ?? "（未命名配置）"}
        </span>
        <span className="break-all font-mono text-2xs text-muted-foreground">
          uuid {candidate.uuid ?? "—（配置里没有 tunnel）"}
        </span>
      </div>

      {candidate.parseError ? (
        <Alert
          variant="destructive"
          title="这个文件无法解析"
          description={candidate.parseError}
        />
      ) : (
        <>
          <div className="flex flex-wrap items-center gap-x-3 gap-y-0.5 text-2xs text-muted-foreground">
            <span className="num">{candidate.routeCount} 条规则</span>
            <span>
              兜底{" "}
              <span className="font-mono">
                {candidate.catchAll ?? "http_status:404"}
              </span>
            </span>
          </div>

          <ul className="flex flex-col divide-y divide-border overflow-hidden rounded-md border border-border bg-background/60">
            {candidate.routes.length === 0 ? (
              <li className="px-2 py-1.5 text-2xs text-muted-foreground">
                没有 hostname 规则，只有兜底
              </li>
            ) : (
              candidate.routes.map((route, index) => (
                <li
                  key={`${route.hostname}-${route.path ?? ""}-${index}`}
                  className="flex flex-col gap-0.5 px-2 py-1.5"
                >
                  <span className="break-all font-mono text-2xs text-foreground">
                    {route.hostname}
                    {route.path ?? ""}
                  </span>
                  <span className="break-all font-mono text-2xs text-muted-foreground">
                    → {route.service}
                  </span>
                </li>
              ))
            )}
          </ul>

          <span className="text-2xs leading-relaxed text-muted-foreground">
            {already
              ? "导入将更新这条同 UUID 隧道，不会创建副本；引用模式只更新记录，托管 YAML 仍会被复制模式覆盖。"
              : "将新建一条隧道记录，原 YAML 保持不变。"}
          </span>
          {candidate.credentialsExists ? null : (
            <span className="text-2xs text-destructive">
              凭据 JSON 缺失，导入后仍无法启动。
            </span>
          )}
        </>
      )}

      {candidate.warnings.length > 0 ? (
        <div className="flex items-start gap-1.5 text-2xs text-muted-foreground">
          <FileWarning aria-hidden="true" className="mt-0.5 size-3 shrink-0" />
          <span className="break-all">{candidate.warnings.join("；")}</span>
        </div>
      ) : null}
    </aside>
  );
}

export interface ImportConfigDialogProps {
  open: boolean;
  onClose: () => void;
}

export function ImportConfigDialog({ open, onClose }: ImportConfigDialogProps) {
  const [candidates, setCandidates] = React.useState<ImportCandidate[] | null>(
    null,
  );
  const [selected, setSelected] = React.useState<ReadonlySet<string>>(
    () => new Set<string>(),
  );
  const [mode, setMode] = React.useState<ImportMode>("copy");
  const [loading, setLoading] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const [importing, setImporting] = React.useState(false);
  const [report, setReport] = React.useState<ImportReport | null>(null);
  /** 预览卡展示的候选：最后点开的配置，与勾选集合相互独立。 */
  const [previewPath, setPreviewPath] = React.useState<string | null>(null);

  const scan = React.useCallback(async (): Promise<void> => {
    setLoading(true);
    setError(null);
    setReport(null);
    try {
      const list = await tunnelDeckActions.scanLegacyConfigs();
      setCandidates(list);
      setPreviewPath(
        list.find((item) => item.defaultSelected)?.path ?? list[0]?.path ?? null,
      );
      setSelected(
        new Set(
          list
            .filter(
              (item) =>
                item.defaultSelected && !item.alreadyImported && !item.parseError,
            )
            .map((item) => item.path),
        ),
      );
    } catch (cause) {
      setCandidates(null);
      setError(errorText(cause));
    } finally {
      setLoading(false);
    }
  }, []);

  React.useEffect(() => {
    if (open) void scan();
  }, [open, scan]);

  React.useEffect(() => {
    if (!open) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape" && !importing) onClose();
    };
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, [open, importing, onClose]);

  if (!open) return null;

  const list = candidates ?? [];
  const preview = list.find((item) => item.path === previewPath) ?? null;
  const selectable = list.filter((item) => !item.parseError);
  const allSelected =
    selectable.length > 0 &&
    selectable.every((item) => selected.has(item.path));

  function toggle(path: string): void {
    setSelected((previous) => {
      const next = new Set(previous);
      if (next.has(path)) next.delete(path);
      else next.add(path);
      return next;
    });
  }

  function toggleAll(checked: boolean): void {
    setSelected(
      checked ? new Set(selectable.map((item) => item.path)) : new Set(),
    );
  }

  async function runImport(): Promise<void> {
    const paths = Array.from(selected);
    if (paths.length === 0) {
      notify({ title: "请先选择要导入的配置" });
      return;
    }
    setImporting(true);
    setReport(null);
    try {
      const result = await tunnelDeckActions.importLegacyConfigs(paths, mode);
      setReport(result);
      const summary = `新增 ${result.created}，更新 ${result.updated}，跳过 ${result.skipped}，失败 ${result.failed}`;
      notify({
        title: result.failed > 0 ? "部分配置导入失败" : "导入完成",
        description:
          result.failed > 0
            ? `${summary}。${result.warnings[0] ?? ""}`
            : summary,
        destructive: result.failed > 0,
      });
      if (result.failed === 0) onClose();
      else void scan();
    } catch (cause) {
      notify({
        title: "导入失败",
        description: errorText(cause),
        destructive: true,
      });
    } finally {
      setImporting(false);
    }
  }

  return (
    <div
      className="fixed inset-0 z-50 flex items-start justify-center overflow-y-auto bg-background/70 p-4 backdrop-blur-sm"
      role="presentation"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget && !importing) onClose();
      }}
    >
      <Card
        role="dialog"
        aria-modal="true"
        aria-labelledby="td-import-title"
        className="mt-6 flex w-full max-w-4xl flex-col shadow-xl"
      >
        <header className="flex items-start gap-3 border-b border-border px-4 py-3">
          <span className="mt-0.5 text-muted-foreground">
            <Download aria-hidden="true" className="size-4" />
          </span>
          <div className="flex min-w-0 flex-1 flex-col gap-0.5">
            <h2
              id="td-import-title"
              className="text-sm font-semibold text-foreground"
            >
              导入旧版 cloudflared 配置
            </h2>
            <p className="text-xs leading-relaxed text-muted-foreground">
              扫描 <span className="font-mono">%USERPROFILE%\.cloudflared</span>{" "}
              与 APPDATA 下的 config.yml / config*.yml 备份；导入前会备份
              tunnels.json，重复导入不会产生副本。
            </p>
          </div>
          <Button
            type="button"
            variant="ghost"
            size="icon"
            className="size-7 shrink-0"
            aria-label="关闭导入对话框"
            disabled={importing}
            onClick={onClose}
          >
            <X aria-hidden="true" />
          </Button>
        </header>

        <div className="flex flex-col gap-3 px-4 py-3">
          {loading ? (
            <div className="flex items-center gap-2 py-8 text-sm text-muted-foreground">
              <Loader2 aria-hidden="true" className="size-4 animate-spin" />
              正在扫描本机旧配置…
            </div>
          ) : error ? (
            <Alert
              variant="destructive"
              title="扫描失败"
              description={error}
              action={
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  onClick={() => void scan()}
                >
                  <RefreshCw aria-hidden="true" />
                  重试
                </Button>
              }
            />
          ) : list.length === 0 ? (
            <div className="flex flex-col items-center gap-2 py-8 text-center">
              <FolderSearch
                aria-hidden="true"
                className="size-6 text-muted-foreground"
              />
              <span className="text-sm font-medium text-foreground">
                没有找到可导入的配置
              </span>
              <span className="max-w-md text-xs text-muted-foreground">
                已检查 ~/.cloudflared/config.yml 及同目录下的 config*.yml 备份。
                如果你是刚安装 cloudflared，可以先新建隧道。
              </span>
              <Button
                type="button"
                size="sm"
                variant="outline"
                onClick={() => void scan()}
              >
                <RefreshCw aria-hidden="true" />
                重新扫描
              </Button>
            </div>
          ) : (
            <>
              <div className="flex items-center justify-between gap-2">
                <label className="flex items-center gap-2 text-xs text-muted-foreground">
                  <Checkbox
                    checked={allSelected}
                    disabled={selectable.length === 0}
                    onCheckedChange={(checked) => toggleAll(checked === true)}
                  />
                  全选（{selected.size}/{selectable.length}）
                </label>
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  onClick={() => void scan()}
                >
                  <RefreshCw aria-hidden="true" />
                  重新扫描
                </Button>
              </div>

              <div className="grid gap-3 lg:grid-cols-[minmax(0,1fr)_320px]">
                <ul className="flex max-h-[46vh] flex-col gap-2 overflow-y-auto pr-1">
                {list.map((item) => {
                  const checked = selected.has(item.path);
                  const blocked = Boolean(item.parseError);
                  const previewing = previewPath === item.path;
                  return (
                    <li
                      key={item.path}
                      onClick={() => setPreviewPath(item.path)}
                      title="点击预览这条配置的规则"
                      className={
                        previewing
                          ? "flex cursor-pointer items-start gap-3 rounded-lg border border-primary/60 bg-muted/30 p-3"
                          : "flex cursor-pointer items-start gap-3 rounded-lg border border-border p-3 hover:bg-muted/20"
                      }
                    >
                      <Checkbox
                        className="mt-0.5"
                        checked={checked}
                        disabled={blocked}
                        aria-label={`选择 ${item.path}`}
                        onCheckedChange={() => toggle(item.path)}
                      />
                      <div className="flex min-w-0 flex-1 flex-col gap-1">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="break-all font-mono text-xs text-foreground">
                            {item.path}
                          </span>
                          <Badge
                            variant={
                              item.kind === "main" ? "secondary" : "outline"
                            }
                          >
                            {LEGACY_CONFIG_KIND_LABEL[item.kind]}
                          </Badge>
                          {item.alreadyImported ? (
                            <Badge variant="outline" className="text-muted-foreground">
                              已导入
                            </Badge>
                          ) : null}
                          {item.credentialsExists ? null : (
                            <Badge variant="destructive">缺凭据</Badge>
                          )}
                        </div>
                        <div className="flex flex-wrap gap-x-3 gap-y-0.5 text-2xs text-muted-foreground">
                          <span className="num">{formatSize(item.size)}</span>
                          <span>修改于 {formatWhen(item.modifiedMs)}</span>
                          <span className="num">
                            {item.routes.length} 条路由
                          </span>
                          <span>
                            兜底{" "}
                            <span className="font-mono">
                              {item.catchAll ?? "http_status:404"}
                            </span>
                          </span>
                          {item.tunnel ? (
                            <span className="font-mono">
                              uuid {item.tunnel.slice(0, 8)}…
                            </span>
                          ) : null}
                        </div>
                        {item.parseError ? (
                          <div className="flex items-start gap-1.5 text-2xs text-destructive">
                            <CircleAlert
                              aria-hidden="true"
                              className="mt-0.5 size-3 shrink-0"
                            />
                            <span className="break-all">{item.parseError}</span>
                          </div>
                        ) : null}
                        {item.warnings.length > 0 ? (
                          <div className="flex items-start gap-1.5 text-2xs text-muted-foreground">
                            <FileWarning
                              aria-hidden="true"
                              className="mt-0.5 size-3 shrink-0"
                            />
                            <span className="break-all">
                              {item.warnings.join("；")}
                            </span>
                          </div>
                        ) : null}
                      </div>
                    </li>
                  );
                })}
                </ul>
                <div className="lg:sticky lg:top-0 lg:self-start">
                  {preview ? (
                    <ImportPreview candidate={preview} />
                  ) : (
                    <aside className="flex flex-col gap-1.5 rounded-lg border border-dashed border-border p-3 text-2xs text-muted-foreground">
                      <span className="text-xs font-medium text-foreground">
                        导入预览
                      </span>
                      点击左侧任一配置，查看它的隧道名、UUID 与规则。
                    </aside>
                  )}
                </div>
              </div>

              <div className="flex flex-col gap-2 rounded-lg border border-border p-3">
                <span className="text-xs font-medium text-foreground">
                  导入模式
                </span>
                <SegmentedControl<ImportMode>
                  options={MODE_OPTIONS}
                  value={mode}
                  onValueChange={setMode}
                  label="选择导入模式"
                />
                <span className="text-2xs leading-relaxed text-muted-foreground">
                  {MODE_HINT[mode]}
                </span>
              </div>
            </>
          )}

          {report && report.failed > 0 ? (
            <Alert
              variant="warning"
              title="部分配置未能导入"
              description={report.warnings.join("；") || "请查看日志后重试。"}
            />
          ) : null}

          {report && report.credentialsMissing.length > 0 ? (
            <Alert
              variant="warning"
              title="以下凭据文件不存在"
              description={`${report.credentialsMissing.join("；")}。缺失凭据的隧道在补回 JSON 前无法启动。`}
            />
          ) : null}

          {report ? (
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-2xs text-muted-foreground">
              <span>新增 {report.created}</span>
              <span>更新 {report.updated}</span>
              <span>跳过 {report.skipped}</span>
              <span>失败 {report.failed}</span>
              {report.backupPath ? (
                <span className="break-all font-mono">
                  已备份 {report.backupPath}
                </span>
              ) : null}
            </div>
          ) : null}
        </div>

        <footer className="flex items-center justify-end gap-2 border-t border-border bg-muted/30 px-4 py-2.5">
          <Button
            type="button"
            variant="ghost"
            size="sm"
            disabled={importing}
            onClick={onClose}
          >
            取消
          </Button>
          <Button
            type="button"
            size="sm"
            disabled={importing || loading || selected.size === 0}
            onClick={() => void runImport()}
          >
            {importing ? (
              <Loader2 aria-hidden="true" className="animate-spin" />
            ) : (
              <Import aria-hidden="true" />
            )}
            {importing ? "导入中…" : `导入选中（${selected.size}）`}
          </Button>
        </footer>
      </Card>
    </div>
  );
}
