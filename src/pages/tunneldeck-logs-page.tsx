import * as React from "react";
import {
  Copy,
  Download,
  Pause,
  Play,
  RefreshCw,
  Search,
  Trash2,
} from "lucide-react";

import { SectionHeader } from "@/components/section-header";
import { Alert } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader } from "@/components/ui/card";
import { Empty } from "@/components/ui/empty";
import { Input } from "@/components/ui/input";
import { SegmentedControl } from "@/components/ui/segmented";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import { Switch } from "@/components/ui/switch";
import { hashForRoute } from "@/lib/navigation";
import { notify } from "@/lib/notify";

import {
  copyText,
  formatClock,
  logsToText,
} from "@/apps/tunneldeck/format";
import {
  loadActiveTunnelId,
  loadLogTunnelId,
  saveLogTunnelId,
} from "@/apps/tunneldeck/persistence";
import { tunnelDeckActions, useTunnelDeck } from "@/apps/tunneldeck/store";
import {
  LOG_LEVEL_LABEL,
  RUN_STATE_LABEL,
  type LogExportResult,
  type RuntimeLogLevel,
  type TunnelRunState,
} from "@/apps/tunneldeck/types";

const LEVEL_FILTERS = [
  { value: "all", label: "全部" },
  { value: "info", label: "信息" },
  { value: "warn", label: "警告" },
  { value: "error", label: "错误" },
  { value: "debug", label: "调试" },
] as const;

type LevelFilter = (typeof LEVEL_FILTERS)[number]["value"];

const LEVEL_ORDER: Record<RuntimeLogLevel, number> = {
  debug: 0,
  info: 1,
  warn: 2,
  error: 3,
};

function errorText(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function stateBadge(state: TunnelRunState): React.ReactNode {
  if (state === "running") {
    return (
      <Badge variant="secondary" className="gap-1.5">
        <span aria-hidden="true" className="size-1.5 rounded-full bg-primary" />
        {RUN_STATE_LABEL[state]}
      </Badge>
    );
  }
  if (state === "error") {
    return <Badge variant="destructive">{RUN_STATE_LABEL[state]}</Badge>;
  }
  return (
    <Badge variant="outline" className="text-muted-foreground">
      {RUN_STATE_LABEL[state]}
    </Badge>
  );
}

function levelBadge(level: RuntimeLogLevel): React.ReactNode {
  if (level === "error") {
    return (
      <Badge variant="destructive" className="justify-center px-1 text-2xs">
        {LOG_LEVEL_LABEL[level]}
      </Badge>
    );
  }
  if (level === "warn") {
    return (
      <Badge variant="secondary" className="justify-center px-1 text-2xs">
        {LOG_LEVEL_LABEL[level]}
      </Badge>
    );
  }
  if (level === "info") {
    return (
      <Badge variant="outline" className="justify-center px-1 text-2xs">
        {LOG_LEVEL_LABEL[level]}
      </Badge>
    );
  }
  return (
    <Badge
      variant="outline"
      className="justify-center border-transparent px-1 text-2xs text-muted-foreground"
    >
      {LOG_LEVEL_LABEL[level]}
    </Badge>
  );
}

/** 把命中的关键词包进 <mark>；大小写不敏感，按字面量匹配（与筛选逻辑一致）。 */
function highlightMessage(message: string, keyword: string): React.ReactNode {
  const needle = keyword.trim();
  if (!needle) return message;
  const lowered = needle.toLowerCase();
  const escaped = needle.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const parts = message.split(new RegExp(`(${escaped})`, "gi"));
  if (parts.length === 1) return message;
  return parts.map((part, index) =>
    part.toLowerCase() === lowered ? (
      <mark
        key={index}
        className="rounded-sm bg-primary/20 px-0.5 text-foreground"
        data-log-hit
      >
        {part}
      </mark>
    ) : (
      part
    ),
  );
}

export const route = {
  path: "/tunneldeck/logs",
  title: "运行日志",
  icon: "ScrollText",
  group: "主导航",
  app: "tunneldeck",
  parent: "/tunneldeck/tunnels",
  order: 13,
  desc: "实时查看 cloudflared 的 stdout/stderr，支持级别筛选、搜索高亮、暂停、复制、导出与清空。",
  status: "keep",
} as const;

export const title = route.title;
export const group = route.group;
export const icon = route.icon;

export default function TunnelDeckLogsPage() {
  const deck = useTunnelDeck();
  const [storedId, setStoredId] = React.useState<string | null>(
    () => loadLogTunnelId() ?? loadActiveTunnelId(),
  );
  const [paused, setPaused] = React.useState(false);
  const [autoScroll, setAutoScroll] = React.useState(true);
  const [level, setLevel] = React.useState<LevelFilter>("all");
  const [query, setQuery] = React.useState("");
  // 搜索是纯前端过滤：用 deferred 值让输入保持跟手，命中计数滞后一帧可接受。
  const deferredQuery = React.useDeferredValue(query);
  const [confirmingClear, setConfirmingClear] = React.useState(false);
  const [clearing, setClearing] = React.useState(false);
  const [copying, setCopying] = React.useState(false);
  const [exporting, setExporting] = React.useState(false);
  const [exported, setExported] = React.useState<LogExportResult | null>(null);
  const [clearedAt, setClearedAt] = React.useState<string | null>(null);
  const viewportRef = React.useRef<HTMLDivElement | null>(null);

  const tunnel =
    deck.tunnels.find((item) => item.id === storedId) ??
    deck.tunnels[0] ??
    null;
  const tunnelId = tunnel?.id ?? null;

  React.useEffect(() => {
    if (!tunnelId) return;
    saveLogTunnelId(tunnelId);
    // 页面不可见时不拉取；paused 时不建立轮询（保留原有「paused 停止」行为）。
    const pull = () => {
      if (document.hidden) return;
      void tunnelDeckActions.loadLogs(tunnelId, true);
    };
    pull();
    if (paused) return;
    const timer = window.setInterval(pull, 2000);
    return () => window.clearInterval(timer);
  }, [tunnelId, paused, clearedAt]);

  const logs = deck.logs;

  // 设置项 log_buffer_lines 决定渲染上限（100–5000）；后端一次最多给 5000 行，
  // 超出上限时只渲染最新的 N 行，并在下方提示「已截断到 N 行」。
  const lineCap = Math.min(5000, Math.max(100, deck.settings.logBufferLines));
  const visibleLogs = React.useMemo(
    () => (logs.length > lineCap ? logs.slice(logs.length - lineCap) : logs),
    [logs, lineCap],
  );
  const truncated = logs.length > lineCap;

  const filtered = React.useMemo(() => {
    const keyword = deferredQuery.trim().toLowerCase();
    return visibleLogs.filter((line) => {
      if (level !== "all" && line.level !== level) return false;
      if (keyword && !line.message.toLowerCase().includes(keyword)) {
        return false;
      }
      return true;
    });
  }, [visibleLogs, level, deferredQuery]);

  React.useEffect(() => {
    if (!autoScroll || paused) return;
    const node = viewportRef.current;
    if (node) node.scrollTop = node.scrollHeight;
  }, [filtered.length, autoScroll, paused, tunnelId]);

  const counts = React.useMemo(() => {
    const result: Record<RuntimeLogLevel, number> = {
      debug: 0,
      info: 0,
      warn: 0,
      error: 0,
    };
    for (const line of visibleLogs) result[line.level] += 1;
    return result;
  }, [visibleLogs]);

  const highest = React.useMemo<RuntimeLogLevel | null>(() => {
    let result: RuntimeLogLevel | null = null;
    for (const line of visibleLogs) {
      if (result === null || LEVEL_ORDER[line.level] > LEVEL_ORDER[result]) {
        result = line.level;
      }
    }
    return result;
  }, [visibleLogs]);

  async function copyVisible(): Promise<void> {
    setCopying(true);
    try {
      await copyText(logsToText(filtered));
      notify({ title: `已复制 ${filtered.length} 行日志` });
    } catch (error) {
      notify({
        title: "复制失败",
        description: errorText(error),
        destructive: true,
      });
    } finally {
      setCopying(false);
    }
  }

  async function exportFiltered(): Promise<void> {
    if (!tunnelId) return;
    setExporting(true);
    try {
      const result = await tunnelDeckActions.exportLogs(
        tunnelId,
        logsToText(filtered),
      );
      setExported(result);
      notify({
        title: `已导出 ${result.lines} 条日志`,
        description: result.path,
      });
    } catch (error) {
      notify({
        title: "导出失败",
        description: errorText(error),
        destructive: true,
      });
    } finally {
      setExporting(false);
    }
  }

  async function clearLogs(): Promise<void> {
    if (!tunnelId) return;
    setClearing(true);
    try {
      await tunnelDeckActions.clearLogs(tunnelId);
      setConfirmingClear(false);
      setClearedAt(new Date().toISOString());
      notify({ title: "已清空本地日志文件" });
    } catch (error) {
      notify({
        title: "清空失败",
        description: errorText(error),
        destructive: true,
      });
    } finally {
      setClearing(false);
    }
  }

  if (!tunnel) {
    return (
      <div className="page-pad flex flex-col gap-4">
        <SectionHeader title="运行日志" subtitle="还没有可查看的隧道。" />
        <Empty
          title="还没有隧道"
          description="先创建一个隧道，运行后这里会出现 cloudflared 的实时日志。"
          action={
            <Button
              type="button"
              onClick={() => {
                window.location.hash = hashForRoute("/tunneldeck/new");
              }}
            >
              新建隧道
            </Button>
          }
        />
      </div>
    );
  }

  return (
    <div className="page-pad flex flex-col gap-4">
      <SectionHeader
        title="运行日志"
        subtitle="每 2 秒拉取一次本地日志；暂停只冻结界面，不会停止 cloudflared 进程。"
        trailing={
          <>
            <Button
              type="button"
              variant="outline"
              onClick={() => void tunnelDeckActions.loadLogs(tunnel.id)}
            >
              <RefreshCw aria-hidden="true" />
              刷新
            </Button>
            <Button
              type="button"
              variant="outline"
              disabled={copying || filtered.length === 0}
              onClick={() => void copyVisible()}
            >
              <Copy aria-hidden="true" />
              复制可见
            </Button>
            <Button
              type="button"
              variant="outline"
              disabled={exporting || filtered.length === 0}
              aria-label="导出筛选结果"
              onClick={() => void exportFiltered()}
            >
              <Download aria-hidden="true" />
              {exporting ? "导出中…" : "导出"}
            </Button>
            <Button
              type="button"
              variant="destructive"
              disabled={logs.length === 0 || clearing}
              onClick={() => setConfirmingClear(true)}
            >
              <Trash2 aria-hidden="true" />
              清空
            </Button>
          </>
        }
      />

      {deck.logsError ? (
        <Alert
          variant="destructive"
          title="日志读取失败"
          description={deck.logsError}
          action={
            <Button
              type="button"
              size="sm"
              variant="outline"
              onClick={() => void tunnelDeckActions.loadLogs(tunnel.id)}
            >
              重试
            </Button>
          }
        />
      ) : null}

      {confirmingClear ? (
        <Alert
          variant="destructive"
          title="清空这个隧道的本地日志？"
          description={`将清空 ${tunnel.logPath}；正在运行的进程会继续写入新日志。`}
          action={
            <div className="flex items-center gap-2">
              <Button
                type="button"
                size="sm"
                variant="ghost"
                disabled={clearing}
                onClick={() => setConfirmingClear(false)}
              >
                取消
              </Button>
              <Button
                type="button"
                size="sm"
                variant="destructive"
                disabled={clearing}
                onClick={() => void clearLogs()}
              >
                {clearing ? "清空中…" : "确认清空"}
              </Button>
            </div>
          }
        />
      ) : null}

      <Card>
        <CardHeader className="flex-row flex-wrap items-center justify-between gap-3 p-4 pb-2">
          <div className="flex min-w-0 flex-wrap items-center gap-3">
            <Select
              value={tunnel.id}
              onValueChange={(value) => {
                setStoredId(value);
                tunnelDeckActions.logsFor(value);
              }}
            >
              <SelectTrigger className="h-8 w-56">
                <SelectValue placeholder="选择隧道" />
              </SelectTrigger>
              <SelectContent>
                {deck.tunnels.map((item) => (
                  <SelectItem key={item.id} value={item.id}>
                    {item.name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            {stateBadge(tunnel.state)}
            <span className="truncate font-mono text-2xs text-muted-foreground">
              {tunnel.logPath}
            </span>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <Badge variant={paused ? "outline" : "secondary"} className="gap-1.5">
              <span
                aria-hidden="true"
                className={
                  paused
                    ? "size-1.5 rounded-full bg-muted-foreground"
                    : "size-1.5 animate-pulse rounded-full bg-primary"
                }
              />
              {paused ? "已暂停" : "实时"}
            </Badge>
            <Button
              type="button"
              size="sm"
              variant="outline"
              onClick={() => setPaused((current) => !current)}
            >
              {paused ? (
                <Play aria-hidden="true" />
              ) : (
                <Pause aria-hidden="true" />
              )}
              {paused ? "继续" : "暂停"}
            </Button>
            <label className="flex items-center gap-2 text-xs text-muted-foreground">
              <Switch
                checked={autoScroll}
                onCheckedChange={setAutoScroll}
                aria-label="自动滚动到最新日志"
              />
              自动滚动
            </label>
          </div>
        </CardHeader>
        <CardContent className="flex flex-col gap-3 p-4 pt-2">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <SegmentedControl
              label="日志级别"
              options={LEVEL_FILTERS}
              value={level}
              onValueChange={setLevel}
              size="sm"
            />
            <div className="relative w-64 max-w-full">
              <Search
                aria-hidden="true"
                className="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-muted-foreground"
              />
              <Input
                value={query}
                onChange={(event) => setQuery(event.target.value)}
                placeholder="搜索日志内容…"
                aria-label="搜索日志内容"
                className="h-8 pl-8 text-xs"
              />
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2 text-2xs text-muted-foreground">
            <Badge
              variant="outline"
              className="num"
              data-log-count
              data-log-matched={filtered.length}
              data-log-total={visibleLogs.length}
            >
              {filtered.length} / {visibleLogs.length} 条
            </Badge>
            {truncated ? (
              <Badge variant="secondary" className="num" data-log-truncated>
                已截断到 {lineCap} 行
              </Badge>
            ) : null}
            <Badge variant="outline" className="num">
              调试 {counts.debug}
            </Badge>
            <Badge variant="outline" className="num">
              信息 {counts.info}
            </Badge>
            <Badge variant="outline" className="num">
              警告 {counts.warn}
            </Badge>
            <Badge variant="destructive" className="num">
              错误 {counts.error}
            </Badge>
            {highest === "error" ? (
              <span className="text-destructive">
                最近日志包含错误，先检查 cloudflared 输出。
              </span>
            ) : null}
            {clearedAt ? (
              <span className="num">
                上次清空：{formatClock(clearedAt)}
              </span>
            ) : null}
            {exported ? (
              <span
                className="max-w-full truncate font-mono"
                title={exported.path}
                data-export-path
              >
                已导出 {exported.lines} 条 → {exported.path}
              </span>
            ) : null}
          </div>

          <div
            ref={viewportRef}
            className="max-h-[560px] min-h-[240px] overflow-auto rounded-md border border-border bg-muted/30"
            role="log"
            aria-label="cloudflared 运行日志"
          >
            {deck.logsStatus === "loading" && logs.length === 0 ? (
              <div className="flex flex-col gap-2 p-3">
                {Array.from({ length: 6 }, (_, index) => (
                  <Skeleton key={index} className="h-3.5 w-full" />
                ))}
              </div>
            ) : filtered.length === 0 ? (
              <div className="flex h-60 items-center justify-center px-6 text-center text-xs text-muted-foreground">
                {logs.length === 0
                  ? "还没有日志。启动隧道后，cloudflared 的输出会出现在这里。"
                  : "当前筛选条件下没有匹配的日志行。"}
              </div>
            ) : (
              <div className="flex flex-col">
                {filtered.map((line) => (
                  <div
                    key={line.id}
                    className="grid grid-cols-[64px_48px_1fr] items-start gap-2 border-b border-border/60 px-3 py-1.5 font-mono text-2xs leading-relaxed last:border-b-0 hover:bg-muted/60"
                  >
                    <span className="num text-muted-foreground">
                      {formatClock(line.at)}
                    </span>
                    {levelBadge(line.level)}
                    <span className="break-all whitespace-pre-wrap text-foreground">
                      {highlightMessage(line.message, deferredQuery)}
                      {line.stream === "stderr" ? (
                        <span className="ml-2 text-muted-foreground">
                          [stderr]
                        </span>
                      ) : null}
                    </span>
                  </div>
                ))}
              </div>
            )}
          </div>

          <span className="text-2xs text-muted-foreground">
            按设置页「日志保留行数」只渲染最近 {lineCap} 行
            {truncated ? `（已截断到 ${lineCap} 行）` : ""}
            ；更大的历史请直接查看日志文件。
          </span>
        </CardContent>
      </Card>
    </div>
  );
}


