import * as React from "react";
import {
  ArrowUpRight,
  Check,
  Copy,
  FileText,
  ListChecks,
  Search,
} from "lucide-react";

import { SectionHeader } from "@/components/section-header";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import { log } from "@/lib/logs";
import { notify } from "@/lib/notify";
import type { PageMeta } from "@/lib/page-meta";
import { cn } from "@/lib/utils";

export const route: PageMeta = {
  path: "/catalog",
  title: "组件清单",
  icon: "ListChecks",
  group: "工具",
  order: 10,
  desc: "全仓组件/页面的用途、状态与删留建议",
  status: "core",
  edition: "suite",
};

type CatalogStatus = "core" | "keep" | "demo";

interface CatalogEntry {
  name: string;
  kind: string;
  file: string;
  status: string;
  use: string;
  remove: string;
  /** Optional explicit hash path; otherwise derived from the file name. */
  path?: string;
}

const STATUS_RANK: Record<string, number> = { core: 0, keep: 1, demo: 2 };

const STATUS_LABEL: Record<string, string> = {
  core: "core · 地基",
  keep: "keep · 保留",
  demo: "demo · 示例",
};

const STATUS_CLASS: Record<string, string> = {
  core: "border-transparent bg-primary/10 text-foreground",
  keep: "border-transparent bg-muted text-muted-foreground",
  demo: "border-transparent bg-amber-500/15 text-amber-700 dark:text-amber-400",
};

/**
 * Every `src/catalog/*.ts` module exports an `entries` array. The glob is eager
 * so the list is available on first paint, but the files are owned by several
 * agents: any module that is missing, half-written, or exports something else
 * must be skipped instead of blanking the page.
 */
const catalogModules = import.meta.glob("../catalog/*.ts", { eager: true });

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function readText(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

function normalizeEntry(raw: unknown): CatalogEntry | null {
  if (!isRecord(raw)) return null;
  const name = readText(raw.name);
  const file = readText(raw.file);
  const use = readText(raw.use);
  if (!name || !file || !use) return null;
  return {
    name,
    kind: readText(raw.kind) || "component",
    file,
    status: readText(raw.status).toLowerCase() || "keep",
    use,
    remove: readText(raw.remove),
    path: readText(raw.path) || undefined,
  };
}

/** Tolerant collector: one bad entry never costs the rest of the list. */
function collectEntries(): CatalogEntry[] {
  const collected: CatalogEntry[] = [];
  const seen = new Set<string>();

  for (const moduleValue of Object.values(catalogModules)) {
    try {
      if (!isRecord(moduleValue)) continue;
      const rawEntries = moduleValue.entries;
      if (!Array.isArray(rawEntries)) continue;
      for (const raw of rawEntries) {
        const entry = normalizeEntry(raw);
        if (!entry) continue;
        const key = `${entry.kind}|${entry.file}|${entry.name}`;
        if (seen.has(key)) continue;
        seen.add(key);
        collected.push(entry);
      }
    } catch {
      /* a malformed module must not break the whole page */
    }
  }

  return collected.sort((a, b) => {
    const rank = (STATUS_RANK[a.status] ?? 9) - (STATUS_RANK[b.status] ?? 9);
    if (rank !== 0) return rank;
    const kind = (a.kind === "page" ? 0 : 1) - (b.kind === "page" ? 0 : 1);
    if (kind !== 0) return kind;
    return a.name.localeCompare(b.name, "zh-Hans-CN");
  });
}

/** Never-delete hints win over a stray "可删" word in the suggestion. */
const KEEP_HINT = /(不要删|不可删|别删|保留|无需删|不要动|暂不)/;

function isDeletable(entry: CatalogEntry): boolean {
  if (entry.status === "demo") return true;
  const advice = entry.remove.trim();
  if (!advice) return false;
  return !KEEP_HINT.test(advice);
}

/** `src/pages/foo-page.tsx` → `/foo`; explicit `path` always wins. */
function routePathOf(entry: CatalogEntry): string {
  if (entry.path) return entry.path.startsWith("/") ? entry.path : `/${entry.path}`;
  const base = entry.file.split("/").pop() ?? "";
  const slug = base.replace(/-page\.tsx?$/i, "").replace(/\.tsx?$/i, "");
  return `/${slug}`;
}

function entryMatches(entry: CatalogEntry, needle: string): boolean {
  if (!needle) return true;
  return `${entry.name} ${entry.kind} ${entry.file} ${entry.status} ${entry.use} ${entry.remove}`
    .toLowerCase()
    .includes(needle);
}

interface CatalogGroup {
  key: "page" | "component";
  label: string;
  hint: string;
  items: CatalogEntry[];
}

export function CatalogPage() {
  const [entries] = React.useState<CatalogEntry[]>(collectEntries);
  const [query, setQuery] = React.useState("");
  const [onlyDemo, setOnlyDemo] = React.useState(false);
  const [onlyDeletable, setOnlyDeletable] = React.useState(false);
  const [copied, setCopied] = React.useState<string | null>(null);
  const searchRef = React.useRef<HTMLInputElement | null>(null);
  const copyTimer = React.useRef<number | null>(null);

  const stats = React.useMemo(() => {
    const counts: Record<string, number> = { core: 0, keep: 0, demo: 0 };
    for (const entry of entries) {
      counts[entry.status] = (counts[entry.status] ?? 0) + 1;
    }
    return counts;
  }, [entries]);

  const deletableCount = React.useMemo(
    () => entries.filter(isDeletable).length,
    [entries],
  );

  const needle = query.trim().toLowerCase();

  const groups = React.useMemo<CatalogGroup[]>(() => {
    const visible = entries.filter((entry) => {
      if (onlyDemo && entry.status !== "demo") return false;
      if (onlyDeletable && !isDeletable(entry)) return false;
      return entryMatches(entry, needle);
    });
    const pages = visible.filter((entry) => entry.kind === "page");
    const rest = visible.filter((entry) => entry.kind !== "page");
    const pageGroup: CatalogGroup = {
      key: "page",
      label: "页面",
      hint: "可路由的整页",
      items: pages,
    };
    const componentGroup: CatalogGroup = {
      key: "component",
      label: "组件与脚本",
      hint: "可复用的部件",
      items: rest,
    };
    return [pageGroup, componentGroup].filter((group) => group.items.length > 0);
  }, [entries, needle, onlyDemo, onlyDeletable]);

  const visibleCount = groups.reduce((sum, group) => sum + group.items.length, 0);

  React.useEffect(
    () => () => {
      if (copyTimer.current !== null) window.clearTimeout(copyTimer.current);
    },
    [],
  );

  const flashCopied = React.useCallback((value: string) => {
    setCopied(value);
    if (copyTimer.current !== null) window.clearTimeout(copyTimer.current);
    copyTimer.current = window.setTimeout(() => setCopied(null), 1600);
  }, []);

  const copyText = React.useCallback(
    async (value: string, label: string) => {
      try {
        await navigator.clipboard.writeText(value);
        flashCopied(value);
        log("info", "组件清单", label);
      } catch {
        notify({
          icon: <Copy className="size-4" />,
          title: "复制失败",
          description: "剪贴板不可用，请手动选中路径。",
        });
      }
    },
    [flashCopied],
  );

  // "/" is the usual "focus search" shortcut; it must never fire while typing.
  React.useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null;
      const typing =
        target instanceof HTMLInputElement ||
        target instanceof HTMLTextAreaElement ||
        Boolean(target?.isContentEditable);
      if (event.key === "/" && !typing) {
        event.preventDefault();
        searchRef.current?.focus();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);

  const deletableList = React.useMemo(
    () =>
      entries
        .filter(isDeletable)
        .map((entry) => `${entry.name}\t${entry.file}\t${entry.remove}`),
    [entries],
  );

  return (
    <div className="page-pad flex h-full flex-col gap-4 overflow-hidden">
      <div className="mx-auto flex min-h-0 w-full max-w-[1000px] flex-1 flex-col gap-4">
        <SectionHeader
          title="组件清单"
          subtitle="全仓页面与组件的用途、状态和删留建议；改动看本页页脚指向的源文件。"
          trailing={
            <>
              <Button
                size="sm"
                variant="outline"
                className="gap-1.5"
                onClick={() => void copyText(collectedPaths(entries), "已复制全部路径")}
                disabled={entries.length === 0}
              >
                <FileText className="size-3.5" />
                复制全部路径
              </Button>
              <Button
                size="sm"
                className="gap-1.5"
                onClick={() => void copyText(deletableList.join("\n"), "已复制可删清单")}
                disabled={deletableList.length === 0}
              >
                <Copy className="size-3.5" />
                复制可删清单
              </Button>
            </>
          }
        />

        <div className="flex flex-wrap items-center gap-2" data-catalog-stats>
          <StatPill label="core 地基" value={stats.core} emphasis="core" />
          <StatPill label="keep 保留" value={stats.keep} emphasis="keep" />
          <StatPill label="demo 示例" value={stats.demo} emphasis="demo" />
          <span className="text-xs text-muted-foreground">
            共 {entries.length} 条 · 建议可删 {deletableCount} 条
            {visibleCount !== entries.length
              ? ` · 当前显示 ${visibleCount} 条`
              : ""}
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-x-3 gap-y-2 rounded-xl bg-card px-3 py-2.5 shadow-sm">
          <div className="relative min-w-[180px] flex-1">
            <Search className="pointer-events-none absolute left-2.5 top-1/2 size-3.5 -translate-y-1/2 text-muted-foreground" />
            <Input
              ref={searchRef}
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === "Escape") setQuery("");
              }}
              placeholder="搜索名称、路径、用途或删留建议…（按 / 聚焦）"
              aria-label="搜索组件清单"
              className="h-8 pl-8 text-xs"
              data-catalog-search
            />
          </div>
          <label className="flex shrink-0 items-center gap-2 text-xs text-muted-foreground">
            <Switch
              checked={onlyDemo}
              onCheckedChange={setOnlyDemo}
              aria-label="只看 demo"
            />
            只看 demo
          </label>
          <label className="flex shrink-0 items-center gap-2 text-xs text-muted-foreground">
            <Switch
              checked={onlyDeletable}
              onCheckedChange={setOnlyDeletable}
              aria-label="只看可删"
            />
            只看可删
          </label>
        </div>

        <div
          className="min-h-0 flex-1 overflow-y-auto rounded-xl bg-card shadow-sm"
          data-catalog-list
        >
          {entries.length === 0 ? (
            <EmptyHint
              title="还没有清单条目"
              body="在 src/catalog/*.ts 里 export const entries = [...]，本页会自动收录。"
            />
          ) : groups.length === 0 ? (
            <EmptyHint
              title="没有匹配的条目"
              body="清空搜索框或关闭「只看 demo / 只看可删」再试。"
            />
          ) : (
            groups.map((group) => (
              <section key={group.key} aria-labelledby={`catalog-group-${group.key}`}>
                <div className="sticky top-0 z-10 flex flex-wrap items-baseline gap-x-2 gap-y-0.5 bg-card px-3.5 pb-1.5 pt-3">
                  <h3
                    id={`catalog-group-${group.key}`}
                    className="text-sm font-semibold text-foreground"
                  >
                    {group.label}
                  </h3>
                  <span className="text-xs text-muted-foreground">
                    {group.items.length} 条 · {group.hint}
                  </span>
                </div>
                <ul className="divide-y divide-border/60">
                  {group.items.map((entry) => (
                    <CatalogRow
                      key={`${entry.kind}-${entry.file}-${entry.name}`}
                      entry={entry}
                      copied={copied === entry.file}
                      onCopyPath={() => void copyText(entry.file, `已复制路径 ${entry.file}`)}
                      onOpen={() => {
                        const path = routePathOf(entry);
                        window.location.hash = `#${path}`;
                        log("info", "组件清单", `打开页面 ${path}`);
                      }}
                    />
                  ))}
                </ul>
              </section>
            ))
          )}
        </div>

        <p className="pb-1 text-xs leading-relaxed text-muted-foreground">
          这份清单由 <code className="num rounded bg-muted px-1">tools/gen-catalog.mjs</code>{" "}
          生成，改动请改 <code className="num rounded bg-muted px-1">src/catalog/*.ts</code>
          ；改完重跑一次脚本即可。
        </p>
      </div>
    </div>
  );
}

function collectedPaths(entries: CatalogEntry[]): string {
  return entries.map((entry) => entry.file).join("\n");
}

interface StatPillProps {
  label: string;
  value: number;
  emphasis: CatalogStatus;
}

function StatPill({ label, value, emphasis }: StatPillProps) {
  return (
    <span
      className={cn(
        "inline-flex items-center gap-1.5 rounded-md px-2 py-1 text-xs",
        STATUS_CLASS[emphasis],
      )}
    >
      <span className="num font-semibold">{value}</span>
      <span>{label}</span>
    </span>
  );
}

interface CatalogRowProps {
  entry: CatalogEntry;
  copied: boolean;
  onCopyPath: () => void;
  onOpen: () => void;
}

function CatalogRow({ entry, copied, onCopyPath, onOpen }: CatalogRowProps) {
  const deletable = isDeletable(entry);

  return (
    <li className="px-3.5 py-3" data-catalog-row data-status={entry.status}>
      <div className="flex flex-wrap items-start gap-x-3 gap-y-2">
        <div className="flex min-w-0 flex-1 basis-56 flex-col gap-1">
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-sm font-medium text-foreground">{entry.name}</span>
            <Badge
              variant="outline"
              className={cn("border-0 px-1.5 py-0", STATUS_CLASS[entry.status])}
            >
              {STATUS_LABEL[entry.status] ?? entry.status}
            </Badge>
            <span className="text-[length:var(--fs-2xs)] uppercase tracking-wide text-muted-foreground">
              {entry.kind === "page" ? "页面" : entry.kind}
            </span>
          </div>

          <button
            type="button"
            onClick={onCopyPath}
            title="点击复制文件路径"
            className="group flex min-w-0 items-center gap-1.5 self-start rounded text-left text-xs text-muted-foreground transition-colors hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/50"
            data-catalog-copy={entry.file}
          >
            <FileText className="size-3 shrink-0" />
            <span className="num truncate">{entry.file}</span>
            {copied ? (
              <Check className="size-3 shrink-0 text-primary" />
            ) : (
              <Copy className="size-3 shrink-0 opacity-0 transition-opacity group-hover:opacity-100" />
            )}
            {copied ? <span className="shrink-0 text-primary">已复制</span> : null}
          </button>
        </div>

        <div className="flex shrink-0 flex-wrap items-center gap-1.5">
          {entry.kind === "page" ? (
            <Button
              size="sm"
              variant="ghost"
              className="h-7 gap-1 px-2 text-xs"
              onClick={onOpen}
              data-catalog-open={routePathOf(entry)}
            >
              在页面打开
              <ArrowUpRight className="size-3.5" />
            </Button>
          ) : null}
        </div>
      </div>

      <div className="mt-1.5 flex flex-col gap-0.5">
        <p className="text-xs leading-relaxed text-muted-foreground">
          <span className="text-foreground/80">用途：</span>
          {entry.use}
        </p>
        <p
          className={cn(
            "text-xs leading-relaxed",
            deletable
              ? "text-amber-700 dark:text-amber-400"
              : "text-muted-foreground",
          )}
        >
          <span className={deletable ? undefined : "text-foreground/80"}>
            {deletable ? "删留建议：" : "保留原因："}
          </span>
          {entry.remove || "（未填写）"}
        </p>
      </div>
    </li>
  );
}

function EmptyHint({ title, body }: { title: string; body: string }) {
  return (
    <div className="flex min-h-48 flex-col items-center justify-center gap-1 px-6 py-12 text-center">
      <ListChecks className="size-5 text-muted-foreground" />
      <span className="text-sm font-medium text-foreground">{title}</span>
      <span className="max-w-[420px] text-xs leading-relaxed text-muted-foreground">
        {body}
      </span>
    </div>
  );
}

export default CatalogPage;