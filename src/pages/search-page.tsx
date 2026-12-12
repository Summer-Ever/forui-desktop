import * as React from "react";
import { CornerDownLeft, Search, SearchX } from "lucide-react";

import { SectionHeader } from "@/components/section-header";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { log, useLogs } from "@/lib/logs";
import type { PageMeta } from "@/lib/page-meta";
import { PAGES } from "@/lib/page-meta";
import { SETTING_FOCUS_LABELS } from "@/lib/ui-focus";
import { cn } from "@/lib/utils";

export const route: PageMeta = {
  path: "/search",
  title: "搜索",
  icon: "Search",
  group: "示例",
  order: 40,
  desc: "演示：跨页面、设置项与运行日志的全局搜索（正式入口是 Ctrl+K 命令面板）",
  status: "demo",
  edition: "suite",
};

type ResultGroup = "页面" | "设置" | "日志";

interface SearchItem {
  id: string;
  group: ResultGroup;
  title: string;
  detail: string;
  /** Hash path to navigate to on Enter. */
  path: string;
}

const GROUP_ORDER: ResultGroup[] = ["页面", "设置", "日志"];
const GROUP_LIMIT = 30;
const DEBOUNCE_MS = 150;

function buildItems(): SearchItem[] {
  const items: SearchItem[] = [];

  for (const page of PAGES) {
    items.push({
      id: `page:${page.path}`,
      group: "页面",
      title: page.title,
      detail: `${page.path} · ${page.desc}`,
      path: page.path,
    });
  }

  for (const [key, label] of Object.entries(SETTING_FOCUS_LABELS)) {
    items.push({
      id: `setting:${key}`,
      group: "设置",
      title: label,
      detail: "设置 · 外观与显示",
      path: "/settings",
    });
  }

  return items;
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function Highlight({ text, term }: { text: string; term: string }) {
  const needle = term.trim();
  if (!needle) return <>{text}</>;
  let pattern: RegExp;
  try {
    pattern = new RegExp(`(${escapeRegExp(needle)})`, "gi");
  } catch {
    return <>{text}</>;
  }
  const parts = text.split(pattern);
  if (parts.length <= 1) return <>{text}</>;
  return (
    <>
      {parts.map((part, index) =>
        part.toLowerCase() === needle.toLowerCase() ? (
          <mark
            key={index}
            className="rounded bg-primary/15 px-0.5 text-foreground"
          >
            {part}
          </mark>
        ) : (
          <React.Fragment key={index}>{part}</React.Fragment>
        ),
      )}
    </>
  );
}

interface GroupedResults {
  group: ResultGroup;
  total: number;
  items: SearchItem[];
}

function groupResults(items: SearchItem[]): GroupedResults[] {
  return GROUP_ORDER.map((group) => {
    const matches = items.filter((item) => item.group === group);
    return { group, total: matches.length, items: matches.slice(0, GROUP_LIMIT) };
  }).filter((entry) => entry.items.length > 0);
}

export function SearchPage() {
  const logs = useLogs();
  const [query, setQuery] = React.useState("");
  const [debounced, setDebounced] = React.useState("");
  const [selected, setSelected] = React.useState(0);
  const inputRef = React.useRef<HTMLInputElement | null>(null);

  const baseItems = React.useMemo(() => buildItems(), []);

  // 150 ms debounce: typing never re-filters a 500-entry log on every keystroke.
  React.useEffect(() => {
    if (query === debounced) return;
    const timer = window.setTimeout(() => setDebounced(query), DEBOUNCE_MS);
    return () => window.clearTimeout(timer);
  }, [query, debounced]);

  React.useEffect(() => {
    inputRef.current?.focus();
  }, []);

  const needle = debounced.trim().toLowerCase();

  const results = React.useMemo<SearchItem[]>(() => {
    if (!needle) return [];
    const pageSettings = baseItems.filter((item) =>
      `${item.title} ${item.detail} ${item.group}`.toLowerCase().includes(needle),
    );
    const logItems: SearchItem[] = logs
      .filter((entry) =>
        `${entry.level} ${entry.scope} ${entry.message}`.toLowerCase().includes(needle),
      )
      .slice(-GROUP_LIMIT)
      .reverse()
      .map((entry) => ({
        id: `log:${entry.id}`,
        group: "日志",
        title: entry.message,
        detail: `${entry.time} · ${entry.scope} · ${entry.level.toUpperCase()}`,
        path: "/diagnostics",
      }));
    return [...pageSettings, ...logItems];
  }, [baseItems, logs, needle]);

  const groups = React.useMemo(() => groupResults(results), [results]);
  const flat = React.useMemo(() => groups.flatMap((group) => group.items), [groups]);
  const activeIndex = flat.length === 0 ? 0 : Math.min(selected, flat.length - 1);

  React.useEffect(() => {
    setSelected(0);
  }, [needle]);

  const navigate = (item: SearchItem) => {
    window.location.hash = `#${item.path}`;
    log("info", "搜索", `打开「${item.title}」→ ${item.path}`);
  };

  const onKeyDown = (event: React.KeyboardEvent<HTMLInputElement>) => {
    if (event.key === "ArrowDown") {
      event.preventDefault();
      setSelected((value) => (flat.length === 0 ? 0 : (value + 1) % flat.length));
    } else if (event.key === "ArrowUp") {
      event.preventDefault();
      setSelected((value) =>
        flat.length === 0 ? 0 : (value - 1 + flat.length) % flat.length,
      );
    } else if (event.key === "Enter") {
      event.preventDefault();
      const item = flat[activeIndex] ?? flat[0];
      if (item) navigate(item);
    } else if (event.key === "Escape") {
      setQuery("");
    }
  };

  let cursor = -1;

  return (
    <div className="page-pad flex h-full flex-col overflow-hidden">
      <div className="mx-auto flex min-h-0 w-full max-w-[900px] flex-1 flex-col gap-4">
        <SectionHeader
          title="搜索"
          subtitle="页面标题与说明、设置项、运行日志一次搜完；↑↓ 选择，Enter 打开。"
          trailing={
            <Badge variant="outline" className="border-0 bg-muted text-muted-foreground">
              {flat.length} 条结果
            </Badge>
          }
        />

        <div className="relative">
          <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
          <Input
            ref={inputRef}
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            onKeyDown={onKeyDown}
            placeholder="搜索页面、设置项或日志关键词…"
            aria-label="全局搜索"
            className="h-10 pl-9 text-sm"
            data-search-input
          />
        </div>

        <div className="flex flex-wrap items-center gap-2 text-[length:var(--fs-2xs)] text-muted-foreground">
          <span>
            <kbd className="num rounded border border-border bg-muted px-1 py-0.5">↑</kbd>{" "}
            <kbd className="num rounded border border-border bg-muted px-1 py-0.5">↓</kbd>{" "}
            选择
          </span>
          <span>
            <kbd className="num rounded border border-border bg-muted px-1 py-0.5">Enter</kbd>{" "}
            打开
          </span>
          <span>
            <kbd className="num rounded border border-border bg-muted px-1 py-0.5">Esc</kbd>{" "}
            清空
          </span>
          <span className="ml-auto">输入后 150ms 自动搜索</span>
        </div>

        <div
          className="min-h-0 flex-1 overflow-y-auto rounded-xl bg-card shadow-sm"
          data-search-results
        >
          {!needle ? (
            <EmptyHint
              icon={Search}
              title="输入关键词开始搜索"
              body="可以搜「主题」「字体」「缩放」「导航」「错误」等；页面、设置项和日志会被一起匹配。"
            />
          ) : flat.length === 0 ? (
            <EmptyHint
              icon={SearchX}
              title="没有匹配结果"
              body="尝试更短的关键词，或换一个说法（例如「主题」而不是「主题模式设置」）。"
            />
          ) : (
            groups.map((group) => (
              <section key={group.group} aria-labelledby={`search-group-${group.group}`}>
                <div className="sticky top-0 z-10 flex items-baseline gap-2 bg-card px-3.5 pb-1.5 pt-3">
                  <h3
                    id={`search-group-${group.group}`}
                    className="text-sm font-semibold text-foreground"
                  >
                    {group.group}
                  </h3>
                  <span className="text-[length:var(--fs-2xs)] text-muted-foreground">
                    {group.total} 条
                    {group.total > GROUP_LIMIT ? ` · 仅显示前 ${GROUP_LIMIT} 条` : ""}
                  </span>
                </div>
                <ul className="divide-y divide-border/60">
                  {group.items.map((item) => {
                    cursor += 1;
                    const index = cursor;
                    const active = index === activeIndex;
                    return (
                      <li key={item.id}>
                        <button
                          type="button"
                          onMouseEnter={() => setSelected(index)}
                          onClick={() => navigate(item)}
                          className={cn(
                            "flex w-full items-start gap-2.5 px-3.5 py-2.5 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/50",
                            active ? "bg-muted/70" : "hover:bg-muted/40",
                          )}
                          data-search-item
                          data-active={active}
                        >
                          <span
                            className={cn(
                              "mt-1.5 size-1.5 shrink-0 rounded-full",
                              active ? "bg-primary" : "bg-border",
                            )}
                          />
                          <span className="min-w-0 flex-1">
                            <span className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
                              <span className="text-sm text-foreground">
                                <Highlight text={item.title} term={needle} />
                              </span>
                              <span className="text-[length:var(--fs-2xs)] text-muted-foreground">
                                <Highlight text={item.detail} term={needle} />
                              </span>
                            </span>
                          </span>
                          {active ? (
                            <CornerDownLeft className="mt-0.5 size-3.5 shrink-0 text-muted-foreground" />
                          ) : null}
                        </button>
                      </li>
                    );
                  })}
                </ul>
              </section>
            ))
          )}
        </div>

        <p className="pb-1 text-[length:var(--fs-2xs)] leading-relaxed text-muted-foreground">
          页面数据来自 <code className="num rounded bg-muted px-1">src/lib/page-meta.ts</code>
          （自动收录 <code className="num rounded bg-muted px-1">src/pages/*-page.tsx</code>
          的 route 元数据），日志来自 <code className="num rounded bg-muted px-1">src/lib/logs.ts</code>
          ，设置项名称来自 <code className="num rounded bg-muted px-1">src/lib/ui-focus.ts</code>。
        </p>
      </div>
    </div>
  );
}

function EmptyHint({
  icon: Icon,
  title,
  body,
}: {
  icon: typeof Search;
  title: string;
  body: string;
}) {
  return (
    <div className="flex min-h-56 flex-col items-center justify-center gap-1 px-6 py-12 text-center">
      <Icon className="size-5 text-muted-foreground" />
      <span className="text-sm font-medium text-foreground">{title}</span>
      <span className="max-w-[460px] text-xs leading-relaxed text-muted-foreground">
        {body}
      </span>
    </div>
  );
}

export default SearchPage;