import * as React from "react";
import {
  Bell,
  CheckCheck,
  ChevronDown,
  CircleAlert,
  Info,
  Trash2,
  TriangleAlert,
} from "lucide-react";

import { SectionHeader } from "@/components/section-header";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { log } from "@/lib/logs";
import type { LogEntry, LogLevel } from "@/lib/logs";
import { useLogs } from "@/lib/logs";
import { notify } from "@/lib/notify";
import type { PageMeta } from "@/lib/page-meta";
import { cn } from "@/lib/utils";

export const route: PageMeta = {
  path: "/notifications",
  title: "通知",
  icon: "Bell",
  group: "工具",
  order: 30,
  desc: "运行日志的只读通知视图：未读追踪、级别筛选与页内清空",
  status: "keep",
  edition: "suite",
};

const READ_KEY = "forui.notifications.read";
const CLEARED_KEY = "forui.notifications.clearedBefore";
const READ_LIMIT = 500;

type LevelFilter = "all" | LogLevel;

const LEVEL_META: Record<
  LogLevel,
  { label: string; icon: typeof Info; tone: string; chip: string }
> = {
  info: {
    label: "信息",
    icon: Info,
    tone: "text-muted-foreground",
    chip: "bg-muted text-muted-foreground",
  },
  warn: {
    label: "警告",
    icon: TriangleAlert,
    tone: "text-amber-700 dark:text-amber-400",
    chip: "bg-amber-500/15 text-amber-700 dark:text-amber-400",
  },
  error: {
    label: "错误",
    icon: CircleAlert,
    tone: "text-destructive",
    chip: "bg-destructive/15 text-destructive",
  },
};

const LEVEL_OPTIONS: { value: LevelFilter; label: string }[] = [
  { value: "all", label: "全部级别" },
  { value: "info", label: "信息" },
  { value: "warn", label: "警告" },
  { value: "error", label: "错误" },
];

function loadReadIds(): Set<number> {
  try {
    const raw = window.localStorage.getItem(READ_KEY);
    if (!raw) return new Set();
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return new Set();
    return new Set(
      parsed.filter((value): value is number => typeof value === "number"),
    );
  } catch {
    return new Set();
  }
}

function loadClearedBefore(): number {
  try {
    const raw = window.localStorage.getItem(CLEARED_KEY);
    const value = Number(raw);
    return Number.isFinite(value) && value > 0 ? value : 0;
  } catch {
    return 0;
  }
}

function stampOf(entry: LogEntry): string {
  try {
    return new Date(entry.timestamp).toLocaleString("zh-CN", {
      hour12: false,
    });
  } catch {
    return entry.time;
  }
}

export function NotificationsPage() {
  const entries = useLogs();
  const [level, setLevel] = React.useState<LevelFilter>("all");
  const [onlyUnread, setOnlyUnread] = React.useState(false);
  const [readIds, setReadIds] = React.useState<Set<number>>(loadReadIds);
  const [clearedBefore, setClearedBefore] = React.useState<number>(loadClearedBefore);
  const [confirming, setConfirming] = React.useState(false);
  const [expandedId, setExpandedId] = React.useState<number | null>(null);

  React.useEffect(() => {
    try {
      window.localStorage.setItem(
        READ_KEY,
        JSON.stringify(Array.from(readIds).slice(-READ_LIMIT)),
      );
    } catch {
      /* storage full / disabled — unread state is a nicety, never fatal */
    }
  }, [readIds]);

  React.useEffect(() => {
    try {
      window.localStorage.setItem(CLEARED_KEY, String(clearedBefore));
    } catch {
      /* ignore */
    }
  }, [clearedBefore]);

  const visible = React.useMemo(
    () => entries.filter((entry) => entry.timestamp > clearedBefore),
    [entries, clearedBefore],
  );

  const unreadCount = React.useMemo(
    () => visible.filter((entry) => !readIds.has(entry.id)).length,
    [visible, readIds],
  );

  const filtered = React.useMemo(
    () =>
      visible.filter((entry) => {
        if (level !== "all" && entry.level !== level) return false;
        if (onlyUnread && readIds.has(entry.id)) return false;
        return true;
      }),
    [visible, level, onlyUnread, readIds],
  );

  const markRead = React.useCallback((id: number) => {
    setReadIds((current) => {
      if (current.has(id)) return current;
      const next = new Set(current);
      next.add(id);
      return next;
    });
  }, []);

  const markAllRead = () => {
    setReadIds((current) => {
      if (entries.length > 0 && entries.every((entry) => current.has(entry.id))) {
        return current;
      }
      const next = new Set(current);
      for (const entry of entries) next.add(entry.id);
      return next;
    });
    setConfirming(false);
    notify({
      icon: <CheckCheck className="size-4" />,
      title: "已全部标记为已读",
      description: `${entries.length} 条运行日志`,
    });
    log("info", "通知", "全部标记为已读");
  };

  const clearView = () => {
    setClearedBefore(Date.now());
    setConfirming(false);
    setExpandedId(null);
    notify({
      icon: <Trash2 className="size-4" />,
      title: "本页通知已清空",
      description: "诊断页的日志不受影响。",
    });
    log("info", "通知", "清空本页通知视图");
  };

  return (
    <div className="page-pad flex h-full flex-col gap-4 overflow-hidden">
      <div className="mx-auto flex min-h-0 w-full max-w-[1000px] flex-1 flex-col gap-4">
        <SectionHeader
          title="通知"
          subtitle="运行日志的只读通知视图。已读与清空只影响本页，日志仍留在诊断页。"
          trailing={
            <>
              <Button
                size="sm"
                variant="outline"
                className="gap-1.5"
                onClick={markAllRead}
                disabled={unreadCount === 0}
                data-notifications-read-all
              >
                <CheckCheck className="size-3.5" />
                全部已读
              </Button>
              <Button
                size="sm"
                variant="outline"
                className="gap-1.5"
                onClick={() => setConfirming((value) => !value)}
                disabled={visible.length === 0}
                data-notifications-clear
              >
                <Trash2 className="size-3.5" />
                清空
              </Button>
            </>
          }
        />

        {confirming ? (
          <div
            className="flex flex-wrap items-center gap-3 rounded-lg bg-destructive/10 px-3.5 py-2.5"
            role="alert"
            data-notifications-confirm
          >
            <CircleAlert className="size-4 shrink-0 text-destructive" />
            <p className="min-w-0 flex-1 basis-56 text-xs leading-relaxed text-foreground">
              清空后本页只显示新产生的通知；诊断页的完整日志不会被删除。确定清空？
            </p>
            <div className="flex shrink-0 items-center gap-1.5">
              <Button size="sm" variant="destructive" onClick={clearView} data-notifications-confirm-yes>
                确认清空
              </Button>
              <Button size="sm" variant="ghost" onClick={() => setConfirming(false)}>
                取消
              </Button>
            </div>
          </div>
        ) : null}

        <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
          <Badge
            variant="outline"
            className="border-0 bg-primary/10 text-foreground"
            data-notifications-unread
          >
            未读 {unreadCount}
          </Badge>
          <Badge variant="outline" className="border-0 bg-muted text-muted-foreground">
            全部 {visible.length}
          </Badge>
          <span className="text-xs text-muted-foreground">
            {filtered.length !== visible.length ? `当前显示 ${filtered.length} 条 · ` : ""}
            数据来自 src/lib/logs.ts
          </span>
          <span className="flex-1" />
          <Select value={level} onValueChange={(value) => setLevel(value as LevelFilter)}>
            <SelectTrigger className="h-8 w-[132px] text-xs" aria-label="通知级别筛选">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {LEVEL_OPTIONS.map((option) => (
                <SelectItem key={option.value} value={option.value}>
                  {option.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          <label className="flex shrink-0 items-center gap-2 text-xs text-muted-foreground">
            <Switch
              checked={onlyUnread}
              onCheckedChange={setOnlyUnread}
              aria-label="只看未读"
            />
            只看未读
          </label>
        </div>

        <div
          className="min-h-0 flex-1 overflow-y-auto rounded-xl bg-card shadow-sm"
          data-notifications-list
        >
          {visible.length === 0 ? (
            <EmptyHint title="还没有通知" body="操作应用（切换页面、改设置、执行命令）后会在这里出现。" />
          ) : filtered.length === 0 ? (
            <EmptyHint title="没有匹配的通知" body="关闭「只看未读」或把级别切回「全部级别」。" />
          ) : (
            <ul className="divide-y divide-border/60">
              {filtered.map((entry) => {
                const meta = LEVEL_META[entry.level];
                const Icon = meta.icon;
                const unread = !readIds.has(entry.id);
                const expanded = expandedId === entry.id;
                return (
                  <li
                    key={entry.id}
                    className="px-3.5 py-2.5"
                    data-notifications-row
                    data-level={entry.level}
                    data-unread={unread}
                  >
                    <button
                      type="button"
                      aria-expanded={expanded}
                      onClick={() => {
                        setExpandedId(expanded ? null : entry.id);
                        if (!expanded) markRead(entry.id);
                      }}
                      className="flex w-full items-start gap-2.5 rounded text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/50"
                    >
                      <span
                        className={cn(
                          "mt-1.5 size-1.5 shrink-0 rounded-full",
                          unread ? "bg-primary" : "bg-transparent",
                        )}
                        aria-label={unread ? "未读" : undefined}
                      />
                      <Icon className={cn("mt-0.5 size-3.5 shrink-0", meta.tone)} />
                      <span className="num shrink-0 pt-px text-[length:var(--fs-2xs)] text-muted-foreground">
                        {entry.time}
                      </span>
                      <span className="min-w-0 flex-1">
                        <span className="flex flex-wrap items-center gap-x-2 gap-y-1">
                          <span
                            className={cn(
                              "inline-flex items-center rounded px-1.5 py-0.5 text-[length:var(--fs-2xs)]",
                              meta.chip,
                            )}
                          >
                            {meta.label}
                          </span>
                          <span className="rounded bg-muted px-1.5 py-0.5 text-[length:var(--fs-2xs)] text-muted-foreground">
                            {entry.scope}
                          </span>
                          <span
                            className={cn(
                              "text-xs leading-relaxed",
                              unread ? "font-medium text-foreground" : "text-muted-foreground",
                            )}
                          >
                            {entry.message}
                          </span>
                        </span>
                      </span>
                      <ChevronDown
                        className={cn(
                          "mt-0.5 size-3.5 shrink-0 text-muted-foreground transition-transform",
                          expanded ? "rotate-180" : "",
                        )}
                      />
                    </button>

                    {expanded ? (
                      <dl
                        className="ml-[26px] mt-2 grid gap-x-4 gap-y-0.5 rounded-md bg-muted/50 px-2.5 py-2 text-[length:var(--fs-2xs)] sm:grid-cols-[72px_1fr]"
                        data-notifications-detail
                      >
                        <dt className="text-muted-foreground">时间</dt>
                        <dd className="num text-foreground">{stampOf(entry)}</dd>
                        <dt className="text-muted-foreground">级别</dt>
                        <dd className="text-foreground">
                          {entry.level.toUpperCase()} · {meta.label}
                        </dd>
                        <dt className="text-muted-foreground">来源</dt>
                        <dd className="text-foreground">{entry.scope}</dd>
                        <dt className="text-muted-foreground">日志 ID</dt>
                        <dd className="num text-foreground">#{entry.id}</dd>
                        <dt className="text-muted-foreground">状态</dt>
                        <dd className="text-foreground">{unread ? "未读" : "已读"}</dd>
                        <dt className="text-muted-foreground">完整内容</dt>
                        <dd className="break-words text-foreground">{entry.message}</dd>
                      </dl>
                    ) : null}
                  </li>
                );
              })}
            </ul>
          )}
        </div>

        <p className="pb-1 text-[length:var(--fs-2xs)] leading-relaxed text-muted-foreground">
          日志缓冲上限 500 条，重载应用即清空；已读集合存在{" "}
          <code className="num rounded bg-muted px-1">localStorage</code> 的{" "}
          <code className="num rounded bg-muted px-1">forui.notifications.read</code>
          。需要导出原文请去诊断页。
        </p>
      </div>
    </div>
  );
}

function EmptyHint({ title, body }: { title: string; body: string }) {
  return (
    <div className="flex min-h-48 flex-col items-center justify-center gap-1 px-6 py-12 text-center">
      <Bell className="size-5 text-muted-foreground" />
      <span className="text-sm font-medium text-foreground">{title}</span>
      <span className="max-w-[420px] text-xs leading-relaxed text-muted-foreground">
        {body}
      </span>
    </div>
  );
}

export default NotificationsPage;