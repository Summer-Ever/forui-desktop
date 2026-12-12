import * as React from "react";
import {
  ArrowDownToLine,
  Bug,
  CircleCheck,
  CircleAlert,
  CircleX,
  Copy,
  Trash2,
  type LucideIcon,
} from "lucide-react";

import { SectionHeader } from "@/components/section-header";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  clearLogs,
  logsToJson,
  logsToText,
  useLogs,
  type LogEntry,
  type LogLevel,
} from "@/lib/logs";
import { notify } from "@/lib/notify";
import { cn } from "@/lib/utils";

const LEVEL_FILTERS: { value: LogLevel | "all"; label: string }[] = [
  { value: "all", label: "全部级别" },
  { value: "info", label: "仅 info" },
  { value: "warn", label: "仅 warn" },
  { value: "error", label: "仅 error" },
];

const LEVEL_STYLES: Record<
  LogLevel,
  { icon: LucideIcon; badge: string; text: string }
> = {
  info: {
    icon: CircleCheck,
    badge: "bg-muted text-muted-foreground",
    text: "text-muted-foreground",
  },
  warn: {
    icon: CircleAlert,
    badge: "bg-amber-500/15 text-amber-700 dark:text-amber-400",
    text: "text-amber-700 dark:text-amber-400",
  },
  error: {
    icon: CircleX,
    badge: "bg-destructive/15 text-destructive",
    text: "text-destructive",
  },
};

/** Throws on `armed` — the "注入一次测试错误" button drives the error boundary. */
function CrashProbe({ armed }: { armed: number }) {
  if (armed > 0) {
    throw new Error(`手动触发的测试错误 #${armed}`);
  }
  return null;
}

export function DiagnosticsPage() {
  const entries = useLogs();
  const [level, setLevel] = React.useState<LogLevel | "all">("all");
  const [query, setQuery] = React.useState("");
  const [autoScroll, setAutoScroll] = React.useState(true);
  const [crashArmed, setCrashArmed] = React.useState(0);
  const listRef = React.useRef<HTMLDivElement | null>(null);

  const filtered = React.useMemo(() => {
    const needle = query.trim().toLowerCase();
    return entries.filter((entry) => {
      if (level !== "all" && entry.level !== level) return false;
      if (!needle) return true;
      return `${entry.scope} ${entry.message}`.toLowerCase().includes(needle);
    });
  }, [entries, level, query]);

  // Auto-scroll pins the newest entry into view; switching it off lets the user
  // read a stack trace without the list jumping under the cursor.
  React.useEffect(() => {
    if (!autoScroll) return;
    const node = listRef.current;
    if (node) node.scrollTop = node.scrollHeight;
  }, [filtered.length, autoScroll]);

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(logsToText(filtered));
      notify({
        icon: <Copy className="size-4" />,
        title: "日志已复制",
        description: `共 ${filtered.length} 条（当前筛选）。`,
      });
    } catch {
      notify({
        icon: <CircleX className="size-4" />,
        title: "复制失败",
        description: "剪贴板不可用。",
      });
    }
  };

  const handleExport = () => {
    const blob = new Blob([logsToJson()], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = `forui-logs-${new Date()
      .toISOString()
      .replace(/[:.]/g, "-")}.json`;
    anchor.click();
    URL.revokeObjectURL(url);
    notify({
      icon: <ArrowDownToLine className="size-4" />,
      title: "已导出 JSON",
      description: `${entries.length} 条日志已下载。`,
    });
  };

  const handleClear = () => {
    clearLogs();
    notify({
      icon: <Trash2 className="size-4" />,
      title: "日志已清空",
      description: "环形缓冲已重置（上限 500 条）。",
    });
  };

  return (
    <div className="page-pad flex h-full flex-col gap-4 overflow-hidden">
      <CrashProbe armed={crashArmed} />

      <div className="mx-auto flex min-h-0 w-full max-w-[880px] flex-1 flex-col gap-4">
        <SectionHeader
          title="诊断"
          subtitle="本机运行日志与渲染链路自检，便于定位白屏与缩放问题"
        />

        <div className="flex flex-wrap items-center gap-2">
          <Select
            value={level}
            onValueChange={(value) => setLevel(value as LogLevel | "all")}
          >
            <SelectTrigger className="h-8 w-[132px] text-xs" aria-label="日志级别筛选">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {LEVEL_FILTERS.map((option) => (
                <SelectItem key={option.value} value={option.value}>
                  {option.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>

          <Input
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder="搜索 scope 或内容…"
            className="h-8 w-[220px] text-xs"
            aria-label="搜索日志"
          />

          <label className="ml-1 flex shrink-0 items-center gap-2 text-sm text-muted-foreground">
            <Switch
              checked={autoScroll}
              onCheckedChange={setAutoScroll}
              aria-label="自动滚动"
            />
            自动滚动
          </label>

          <div className="ml-auto flex flex-wrap items-center gap-2">
            <Button size="sm" variant="outline" onClick={handleCopy}>
              <Copy className="size-4" />
              复制全部
            </Button>
            <Button size="sm" variant="outline" onClick={handleExport}>
              <ArrowDownToLine className="size-4" />
              导出 JSON
            </Button>
            <Button size="sm" variant="outline" onClick={handleClear}>
              <Trash2 className="size-4" />
              清空
            </Button>
            <Button
              size="sm"
              variant="outline"
              onClick={() => setCrashArmed((value) => value + 1)}
              title="验证错误边界：页面区域应显示错误面板而不是白屏"
            >
              <Bug className="size-4" />
              触发测试错误
            </Button>
          </div>
        </div>

        <div className="flex items-center gap-2 text-xs text-muted-foreground">
          <Badge variant="secondary" className="num">
            {filtered.length}
          </Badge>
          <span>
            / {entries.length} 条，环形缓冲上限 500；日志仅存于内存，重启即清空。
          </span>
        </div>

        <div
          ref={listRef}
          className="min-h-0 flex-1 overflow-y-auto rounded-xl bg-card shadow-sm"
          data-log-list
        >
          {filtered.length === 0 ? (
            <div className="flex h-full min-h-40 flex-col items-center justify-center gap-1 text-sm text-muted-foreground">
              <CircleAlert className="size-5" />
              没有匹配的日志
            </div>
          ) : (
            <ul className="divide-y divide-border/60">
              {filtered.map((entry) => (
                <LogRow key={entry.id} entry={entry} />
              ))}
            </ul>
          )}
        </div>
      </div>
    </div>
  );
}

function LogRow({ entry }: { entry: LogEntry }) {
  const style = LEVEL_STYLES[entry.level];
  const Icon = style.icon;
  return (
    <li className="flex flex-wrap items-start gap-x-3 gap-y-1 px-3.5 py-2">
      <span className="num mt-0.5 shrink-0 text-xs tabular-nums text-muted-foreground">
        {entry.time}
      </span>
      <span
        className={cn(
          "mt-0.5 flex shrink-0 items-center gap-1 rounded-md px-1.5 py-0.5 text-[length:var(--fs-2xs)] font-medium uppercase",
          style.badge,
        )}
      >
        <Icon className="size-3" />
        {entry.level}
      </span>
      <span className="min-w-0 flex-1 basis-56 text-sm leading-relaxed text-foreground">
        <span className="text-muted-foreground">[{entry.scope}] </span>
        {entry.message}
      </span>
    </li>
  );
}

export default DiagnosticsPage;

export const route: import("@/lib/page-meta").PageMeta = { path: "/diagnostics", title: "诊断", icon: "ScrollText", group: "工具", order: 10, desc: "本机运行日志与渲染链路自检", status: "keep", edition: "suite" };
