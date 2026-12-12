import * as React from "react";
import { AnimatePresence, motion } from "motion/react";
import {
  Bell,
  Copy,
  Eraser,
  Layers,
  Monitor,
  Moon,
  ChevronDown,
  PanelLeft,
  PanelLeftOpen,
  Rows3,
  Search,
  Sun,
  type LucideIcon,
} from "lucide-react";

import { ErrorBoundary } from "@/components/error-boundary";
import { WindowControls } from "@/components/window-controls";
import {
  CommandPalette,
  type SettingsFocusKey,
} from "@/components/command-palette";
import { focusSetting as publishFocusSetting } from "@/lib/ui-focus";

import { Button } from "@/components/ui/button";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import { copyDiagnostics } from "@/lib/diagnostics";
import { useDisplayMetrics } from "@/lib/display";
import {
  APP_SUBTITLE,
  APP_TITLE,
  hashForRoute,
  routeFromHash,
  type AppRoute,
} from "@/lib/navigation";
import {
  DEFAULT_PAGE_PATH,
  findPage,
  PAGES,
  pageIcon,
  pagesByGroup,
} from "@/lib/page-meta";
import { clearLogs, log } from "@/lib/logs";
import { notify } from "@/lib/notify";
import {
  THEME_MODE_LABELS,
  THEME_MODE_ORDER,
  usePreferences,
  type ThemeMode,
} from "@/lib/preferences";
import { cn } from "@/lib/utils";

function describePrefs(prefs: { fontScale: number; uiScale: number; density: string; themeMode: string; followSystemFontSize: boolean; notificationsEnabled: boolean }): string {
  return [
    `fontScale=${prefs.fontScale}`,
    `uiScale=${prefs.uiScale}`,
    `density=${prefs.density}`,
    `theme=${prefs.themeMode}`,
    `followSystem=${prefs.followSystemFontSize}`,
    `notifications=${prefs.notificationsEnabled}`,
  ].join(" ");
}

export const SIDEBAR_MIN_WIDTH = 200;
export const SIDEBAR_MAX_WIDTH = 380;
export const SIDEBAR_DEFAULT_WIDTH = 240;
const SIDEBAR_STORAGE_KEY = "forui:sidebarWidth";
/** Width of the icon-only rail (the collapsed sidebar). Fixed by design: the
 *  rail is 56 px — a 40 px square hit target with 8 px gutters — and it is
 *  deliberately *not* resizable, because "a slightly wider rail" trades away
 *  the whole point of the rail (one square icon column, nothing else). */
export const SIDEBAR_RAIL_WIDTH = 56;
/** Persisted rail state; the icon rail must survive a real app restart. */
const SIDEBAR_RAIL_KEY = "forui.sidebarRail";
/** Legacy key: when "collapsed" only ever meant "fully hidden", folding the
 *  sidebar wrote this one. It still opens the rail, so an existing install
 *  keeps the shape the user last asked for. */
const SIDEBAR_COLLAPSED_KEY = "forui.sidebarCollapsed";
/** Whether the rail prints group headings ("主导航" / "工具" …). Default on:
 *  the grouping is real information. Long names truncate (title tooltip) so a
 *  four-character group can never widen the fixed 56 px column. */
const SIDEBAR_RAIL_LABELS_KEY = "forui.sidebarRailGroupLabels";

function readSidebarRail(): boolean {
  try {
    return (
      window.localStorage.getItem(SIDEBAR_RAIL_KEY) === "true" ||
      window.localStorage.getItem(SIDEBAR_COLLAPSED_KEY) === "true"
    );
  } catch {
    return false;
  }
}

function readRailGroupLabels(): boolean {
  try {
    const raw = window.localStorage.getItem(SIDEBAR_RAIL_LABELS_KEY);
    return raw === null ? true : raw === "true";
  } catch {
    return true;
  }
}
/** Below this *layout* width (viewport / uiScale) the sidebar becomes a drawer. */
const COMPACT_LAYOUT_WIDTH = 900;

function clampSidebarWidth(value: number): number {
  return Math.min(SIDEBAR_MAX_WIDTH, Math.max(SIDEBAR_MIN_WIDTH, value));
}

function readSidebarWidth(): number {
  try {
    const raw = window.localStorage.getItem(SIDEBAR_STORAGE_KEY);
    const parsed = Number(raw);
    if (raw === null || !Number.isFinite(parsed)) return SIDEBAR_DEFAULT_WIDTH;
    return clampSidebarWidth(parsed);
  } catch {
    return SIDEBAR_DEFAULT_WIDTH;
  }
}

const THEME_ICONS: Record<ThemeMode, LucideIcon> = {
  system: Monitor,
  light: Sun,
  dark: Moon,
};

function nextThemeMode(current: ThemeMode): ThemeMode {
  const index = THEME_MODE_ORDER.indexOf(current);
  return THEME_MODE_ORDER[(index + 1) % THEME_MODE_ORDER.length];
}

export function AppShell() {
  const { layoutWidth } = useDisplayMetrics();

  const [route, setRoute] = React.useState<AppRoute>(
    () => routeFromHash(window.location.hash) || DEFAULT_PAGE_PATH,
  );
  // Groups collapse independently; 示例 starts collapsed so sample pages never
  // crowd the real navigation.
  const [samplesOpen, setSamplesOpen] = React.useState(false);
  const palettePages = React.useMemo(
    () =>
      PAGES.map((page) => ({
        path: page.path,
        title: page.title,
        desc: page.desc,
        icon: pageIcon(page.icon),
      })),
    [],
  );
  const toggleSamples = React.useCallback(() => {
    setSamplesOpen((open) => !open);
  }, []);
  const [sidebarWidth, setSidebarWidth] =
    React.useState<number>(readSidebarWidth);
  const [resizing, setResizing] = React.useState(false);
  const [pinnedCollapsed, setPinnedCollapsed] =
    React.useState<boolean>(readSidebarRail);
  const [railGroupLabels, setRailGroupLabels] =
    React.useState<boolean>(readRailGroupLabels);
  const [drawerOpen, setDrawerOpen] = React.useState(false);
  const [paletteOpen, setPaletteOpen] = React.useState(false);
  const [settingsFocus, setSettingsFocus] = React.useState<{
    key: SettingsFocusKey;
    nonce: number;
  } | null>(null);

  const compact = layoutWidth < COMPACT_LAYOUT_WIDTH;
  const pinnedExpanded = !compact && !pinnedCollapsed;
  const sidebarOpen = compact ? drawerOpen : pinnedExpanded;
  /** Only the compact layout needs the floating opener: there the sidebar is a
   *  drawer, so a closed drawer would otherwise be unreachable. The rail owns
   *  its own expander, and the content must not be pushed right for it. */
  const floatingExpander = compact && !drawerOpen;
  const drawerWidth = Math.min(320, Math.max(200, Math.round(layoutWidth * 0.78)));

  // Hash routing: the URL is the single source of truth, so `#/settings` can be
  // deep-linked (headless screenshots) and back/forward keep working.
  React.useEffect(() => {
    if (!window.location.hash) {
      window.history.replaceState(null, "", hashForRoute(DEFAULT_PAGE_PATH));
    }
    const onHashChange = () =>
      setRoute(routeFromHash(window.location.hash) || DEFAULT_PAGE_PATH);
    window.addEventListener("hashchange", onHashChange);
    return () => window.removeEventListener("hashchange", onHashChange);
  }, []);

  const navigate = React.useCallback((next: AppRoute) => {
    setRoute(next);
    if (window.location.hash !== hashForRoute(next)) {
      window.location.hash = hashForRoute(next);
    }
  }, []);

  // A drawer never survives a resize back to the pinned layout.
  React.useEffect(() => {
    if (!compact) setDrawerOpen(false);
  }, [compact]);

  // Every navigation lands in the log, so the 诊断 page shows a real trail.
  const lastRoute = React.useRef<AppRoute | null>(null);
  React.useEffect(() => {
    if (lastRoute.current === route) return;
    if (lastRoute.current !== null) {
      log("info", "导航", `切换到「${findPage(route)?.title ?? route}」`);
    }
    lastRoute.current = route;
  }, [route]);

  // Preference changes are logged from one place instead of every control, so
  // slider drags (which do not commit until release) produce a single entry.
  const { prefs, setThemeMode, setAccent } = usePreferences();
  const lastPrefs = React.useRef<string | null>(null);
  React.useEffect(() => {
    const snapshot = describePrefs(prefs);
    if (lastPrefs.current === null) {
      lastPrefs.current = snapshot;
      return;
    }
    if (lastPrefs.current === snapshot) return;
    log("info", "设置", snapshot);
    lastPrefs.current = snapshot;
  }, [prefs]);

  // Global shortcut. Deliberately the *only* automatic listener: the palette
  // never opens on its own.
  React.useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "k") {
        event.preventDefault();
        setPaletteOpen((open) => !open);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);

  const focusSetting = React.useCallback((key: SettingsFocusKey) => {
    // Routes are registry paths now: a bare "settings" would miss `findPage`
    // and silently fall back to the first page (overview).
    const settingsPath = findPage("/settings")?.path ?? "/settings";
    setRoute(settingsPath);
    if (window.location.hash !== hashForRoute(settingsPath)) {
      window.location.hash = hashForRoute(settingsPath);
    }
    setSettingsFocus({ key, nonce: Date.now() });
    // Pages mounted from the registry hear the same request on the bus.
    publishFocusSetting(key);
  }, []);

  // Collapse state is a user preference: written on every toggle so a reload —
  // and a real app restart — restores exactly what the user last saw.
  React.useEffect(() => {
    try {
      window.localStorage.setItem(
        SIDEBAR_COLLAPSED_KEY,
        String(pinnedCollapsed),
      );
    } catch {
      /* storage unavailable — collapse state stays session-only */
    }
  }, [pinnedCollapsed]);

  // Persisted only once a drag settled — never per pointer-move frame.
  React.useEffect(() => {
    if (resizing) return;
    try {
      window.localStorage.setItem(
        SIDEBAR_STORAGE_KEY,
        String(Math.round(sidebarWidth)),
      );
    } catch {
      /* storage unavailable — the width simply stays session-only */
    }
  }, [sidebarWidth, resizing]);

  // Rail state and its group-label switch persist like the width does: the
  // shell must come back the way the user left it after a real restart.
  React.useEffect(() => {
    try {
      window.localStorage.setItem(SIDEBAR_RAIL_KEY, String(pinnedCollapsed));
    } catch {
      /* storage unavailable — the rail simply stays session-only */
    }
  }, [pinnedCollapsed]);

  React.useEffect(() => {
    try {
      window.localStorage.setItem(
        SIDEBAR_RAIL_LABELS_KEY,
        String(railGroupLabels),
      );
    } catch {
      /* storage unavailable — the labels simply stay session-only */
    }
  }, [railGroupLabels]);

  const toggleSidebar = () => {
    if (compact) setDrawerOpen((open) => !open);
    else setPinnedCollapsed((collapsed) => !collapsed);
  };

  const aboutPage = findPage("/about");

  return (
    <div className="flex h-full w-full flex-col overflow-hidden bg-chrome text-foreground">
      <div className="relative flex min-h-0 flex-1">
        {/* Pinned sidebar (wide layouts only) — same colour as the top band, so
            the shell reads as one L-shaped block with no separator line. */}
        {!compact ? (
          <aside
            aria-label={pinnedExpanded ? "侧边栏" : "图标栏"}
            style={{
              width: pinnedExpanded ? sidebarWidth : SIDEBAR_RAIL_WIDTH,
            }}
            className={cn(
              "relative h-full shrink-0 overflow-hidden",
              !resizing && "transition-[width] duration-200 ease-out",
            )}
          >
            <div
              className="flex h-full flex-col"
              style={{
                width: pinnedExpanded ? sidebarWidth : SIDEBAR_RAIL_WIDTH,
              }}
            >
              <SidebarContent
                route={route}
                onNavigate={navigate}
                onToggle={toggleSidebar}
                samplesOpen={samplesOpen}
                onToggleSamples={toggleSamples}
                onOpenCommand={() => setPaletteOpen(true)}
                rail={!pinnedExpanded}
                railGroupLabels={railGroupLabels}
                onToggleRailGroupLabels={() =>
                  setRailGroupLabels((labels) => !labels)
                }
              />
            </div>
            {pinnedExpanded ? (
              <ResizeHandle
                width={sidebarWidth}
                onWidthChange={setSidebarWidth}
                onResizingChange={setResizing}
                resizing={resizing}
              />
            ) : null}
          </aside>
        ) : null}

        {/* Drawer (compact layouts) */}
        <AnimatePresence initial={false}>
          {compact && drawerOpen ? (
            <React.Fragment key="drawer">
              <motion.div
                key="drawer-backdrop"
                initial={{ opacity: 0 }}
                animate={{ opacity: 1 }}
                exit={{ opacity: 0 }}
                transition={{ duration: 0.15 }}
                onClick={() => setDrawerOpen(false)}
                className="absolute inset-0 z-30 bg-foreground/25"
              />
              <motion.aside
                key="drawer-panel"
                initial={{ x: -24, opacity: 0 }}
                animate={{ x: 0, opacity: 1 }}
                exit={{ x: -24, opacity: 0 }}
                transition={{ duration: 0.18, ease: "easeOut" }}
                style={{ width: drawerWidth }}
                className="absolute left-0 top-0 z-40 h-full overflow-hidden bg-chrome shadow-2xl"
              >
                <div className="flex h-full flex-col">
                  <SidebarContent
                    route={route}
                    onNavigate={(next) => {
                      navigate(next);
                      setDrawerOpen(false);
                    }}
                    onToggle={toggleSidebar}
                    samplesOpen={samplesOpen}
                    onToggleSamples={toggleSamples}
                    rail={false}
                    railGroupLabels={railGroupLabels}
                    onToggleRailGroupLabels={() =>
                      setRailGroupLabels((labels) => !labels)
                    }
                    onOpenCommand={() => {
                      setDrawerOpen(false);
                      setPaletteOpen(true);
                    }}
                  />
                </div>
              </motion.aside>
            </React.Fragment>
          ) : null}
        </AnimatePresence>

        {/* Content column: chrome band on top, then one solid content block. */}
        <div className="flex min-h-0 min-w-0 flex-1 flex-col">
          {/* Top band: 36px of pure chrome. It exists so the shell keeps its
              L-shape and a drag area, and is deliberately empty — no fake
              title, no separator; only the window buttons float here. */}
          <div data-tauri-drag-region className="h-9 shrink-0" />

          <main className="content-container relative flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden rounded-tl-[10px] bg-background">
            <motion.div
              key={route}
              initial={{ opacity: 0, y: 4 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.16, ease: "easeOut" }}
              className={cn(
                "flex min-h-0 flex-1 flex-col",
                floatingExpander && "pl-14",
              )}
            >
              <ErrorBoundary resetKey={route}>
                <PageOutlet
                  route={route}
                  settingsFocus={settingsFocus}
                  onNavigate={navigate}
                />
              </ErrorBoundary>
            </motion.div>
          </main>
        </div>

        {/* Compact layouts only: the sidebar is a drawer there, so a closed
            drawer needs a floating opener. On the wide layout the rail already
            holds its own expander and its own 关于 item — rendering this block
            too would stack a second, invisible-looking button on top of the
            rail's (two overlapping hit areas at the same 24×24 spot). */}
        <AnimatePresence initial={false}>
          {compact && !drawerOpen ? (
            <React.Fragment key="collapsed-actions">
              <motion.button
                key="expand-sidebar"
                type="button"
                initial={{ opacity: 0 }}
                animate={{ opacity: 1 }}
                exit={{ opacity: 0 }}
                onClick={toggleSidebar}
                aria-label="展开侧边栏"
                data-collapsed-expand
                className="absolute left-3 top-1.5 z-30 flex size-6 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-accent hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/50"
              >
                <PanelLeft className="size-4" />
              </motion.button>
              {/* 关于 must stay reachable while the sidebar is collapsed, so it
                  gets a floating icon in the top band next to the expander. */}
              <motion.button
                key="collapsed-about"
                type="button"
                initial={{ opacity: 0 }}
                animate={{ opacity: 1 }}
                exit={{ opacity: 0 }}
                onClick={() => navigate(aboutPage?.path ?? "/about")}
                aria-label={aboutPage?.title ?? "关于"}
                aria-current={
                  route === (aboutPage?.path ?? "/about") ? "page" : undefined
                }
                data-collapsed-about
                className={cn(
                  "absolute left-11 top-1.5 z-30 flex size-6 items-center justify-center rounded-md transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/50",
                  route === (aboutPage?.path ?? "/about")
                    ? "bg-[var(--sidebar-item-active-bg)] text-[var(--sidebar-item-active-fg)]"
                    : "text-muted-foreground hover:bg-accent hover:text-foreground",
                )}
              >
                {aboutPage ? (
                  React.createElement(pageIcon(aboutPage.icon), {
                    className: "size-4",
                  })
                ) : null}
              </motion.button>
            </React.Fragment>
          ) : null}
        </AnimatePresence>

        {/* Fixed to the window's top-right corner, over the band. */}
        <WindowControls />

        <CommandPalette
          pages={palettePages}          open={paletteOpen}
          onOpenChange={setPaletteOpen}
          onNavigate={navigate}
          onFocusSetting={focusSetting}
          onToggleTheme={() =>
            setThemeMode(prefs.themeMode === "dark" ? "light" : "dark")
          }
          onToggleSidebar={toggleSidebar}
          onCopyDiagnostics={() => {
            void copyDiagnostics(prefs).then((ok) => {
              log(ok ? "info" : "warn", "命令面板", ok ? "已复制诊断信息" : "复制诊断信息失败");
              notify({
                icon: <Copy className="size-4" />,
                title: ok ? "诊断信息已复制" : "复制失败",
                description: ok
                  ? "版本、内核与缩放参数已写入剪贴板。"
                  : "剪贴板不可用，请到诊断页导出 JSON。",
              });
            });
          }}
          onClearLogs={() => {
            clearLogs();
            notify({
              icon: <Eraser className="size-4" />,
              title: "日志已清空",
              description: "环形缓冲已重置。",
            });
          }}
          themeLabel={
            prefs.themeMode === "dark"
              ? "深色"
              : prefs.themeMode === "light"
                ? "浅色"
                : "跟随系统"
          }
          sidebarLabel={sidebarOpen ? "收起" : "展开"}
          accent={prefs.accent}
          onSetAccent={setAccent}
        />
      </div>
    </div>
  );
}

interface SidebarContentProps {
  route: AppRoute;
  onNavigate: (route: AppRoute) => void;
  onToggle: () => void;
  onOpenCommand: () => void;
  samplesOpen: boolean;
  onToggleSamples: () => void;
  /** Icon-only rail: no labels, no brand text, no resize handle. */
  rail: boolean;
  /** Whether the rail still prints its group headings. */
  railGroupLabels: boolean;
  onToggleRailGroupLabels: () => void;
}

/**
 * Renders whichever page the registry says the current route belongs to.
 *
 * Routes are not hard-coded anywhere: `src/lib/page-meta.ts` collects every
 * `src/pages/*-page.tsx` that exports `route` + a default component, so pages
 * can be added or deleted without touching this file. The only per-page glue
 * here is the extra prop a page needs to talk back to the shell.
 */
function PageOutlet({
  route,
  settingsFocus,
  onNavigate,
}: {
  route: AppRoute;
  settingsFocus: { key: SettingsFocusKey; nonce: number } | null;
  onNavigate: (route: AppRoute) => void;
}) {
  const page = findPage(route) ?? PAGES[0];
  if (!page) return null;
  // The registry is deliberately prop-agnostic, so the shell widens the
  // component type once and passes page-specific props by route.
  const Page = page.component as React.ComponentType<
    Record<string, unknown>
  >;
  if (page.path === "/overview") {
    return <Page onNavigateToWorkspace={() => onNavigate("/workspace")} />;
  }
  if (page.path === "/settings") {
    return <Page focus={settingsFocus} />;
  }
  return <Page />;
}

function SidebarContent({
  route,
  onNavigate,
  onToggle,
  onOpenCommand,
  samplesOpen,
  onToggleSamples,
  rail,
  railGroupLabels,
  onToggleRailGroupLabels,
}: SidebarContentProps) {
  const { prefs, setThemeMode } = usePreferences();
  const ThemeIcon = THEME_ICONS[prefs.themeMode];
  const aboutPage = findPage("/about");
  const aboutPath = aboutPage?.path ?? "/about";
  const navRef = React.useRef<HTMLDivElement | null>(null);
  const [navOverflows, setNavOverflows] = React.useState(false);

  // On a 546 px tall window the 8 entries do not fit; rather than clipping
  // them invisibly, mark the list as scrollable so the fade + scrollbar show.
  React.useEffect(() => {
    const node = navRef.current;
    if (!node) return;
    const measure = () =>
      setNavOverflows(node.scrollHeight > node.clientHeight + 1);
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(node);
    window.addEventListener("resize", measure);
    return () => {
      observer.disconnect();
      window.removeEventListener("resize", measure);
    };
  }, [samplesOpen, prefs.fontScale, prefs.density]);

  return (
    <>
      {/* Product block — also the window's top-left drag area (Tauri only drags
          when the mousedown target itself carries `data-tauri-drag-region`).
          Stacked vertically per the desktop brief: collapse button at the very
          top-left corner, then the mark, the full product name, the subtitle
          and the version. Nothing here may truncate: the sidebar is allowed to
          grow (and the labels to wrap) instead of eliding the name. */}
      <div data-tauri-drag-region className="flex flex-col px-3 pb-3 pt-1.5">
        {/* Top-left cluster: collapse button first, then the theme and
            notification glyphs the user asked to keep beside it. */}
        <div
          className={cn(
            "flex items-center gap-0.5",
            // Four 28 px buttons cannot sit in a 56 px column: on the rail the
            // cluster stacks vertically instead of overflowing the fixed width.
            rail && "flex-col items-center gap-1",
          )}
        >
          <SidebarIconButton
            label={rail ? "展开侧边栏" : "收起侧边栏"}
            icon={rail ? PanelLeftOpen : PanelLeft}
            className={cn("opacity-60 hover:opacity-100", !rail && "-ml-1")}
            onClick={onToggle}
          />
          <SidebarIconButton
            label={`主题：${THEME_MODE_LABELS[prefs.themeMode]}`}
            icon={ThemeIcon}
            className="opacity-60 hover:opacity-100"
            onClick={() => setThemeMode(nextThemeMode(prefs.themeMode))}
          />
          <SidebarIconButton
            label="系统通知"
            icon={Bell}
            className="opacity-60 hover:opacity-100"
            onClick={() =>
              notify({
                icon: <Bell className="size-3.5" />,
                title: "暂无未读通知",
                description: "所有桌面任务运行正常。",
              })
            }
          />
          {rail ? (
            <SidebarIconButton
              label={railGroupLabels ? "隐藏分组名称" : "显示分组名称"}
              icon={Rows3}
              className="opacity-60 hover:opacity-100"
              onClick={onToggleRailGroupLabels}
            />
          ) : null}
        </div>
        <div
          className={cn("mt-1.5 flex flex-col gap-1", rail && "items-center")}
        >
          <div
            className={cn(
              "mb-0.5 flex size-8 shrink-0 items-center justify-center rounded-md bg-secondary text-secondary-foreground",
              rail && "mx-auto",
            )}
            title={rail ? APP_TITLE : undefined}
          >
            <Layers className="size-4" />
          </div>
          {!rail ? (
            <>
              <span
                data-brand-name
                className="font-display break-words text-sm font-semibold leading-snug text-sidebar-foreground"
              >
                {APP_TITLE}
              </span>
              <span className="break-words text-xs leading-snug text-muted-foreground">
                {APP_SUBTITLE}
              </span>
            </>
          ) : null}
        </div>
      </div>



      {/* Navigation: generated from the page registry, one section per
          `group` with 12px between sections. 关于 is pulled out and pinned
          below, so it never appears twice. */}
      <div
        ref={navRef}
        className="min-h-0 flex-1 overflow-y-auto px-2 pb-1"
        data-sidebar-nav
        data-nav-overflow={navOverflows ? "true" : "false"}
      >
        {pagesByGroup().map(({ group, pages }) => {
          const visible = pages.filter((page) => page.path !== aboutPath);
          if (visible.length === 0) return null;
          // Only 示例 folds: sample pages would otherwise crowd the real nav.
          // 主导航 / 工具 are plain labels — no chevron, not clickable.
          const collapsible = group === "示例";
          const open = collapsible ? samplesOpen : true;
          return (
            <div key={group} className="mb-2 last:mb-0" data-nav-group={group}>
              {collapsible ? (
                <button
                  type="button"
                  onClick={onToggleSamples}
                  aria-expanded={open}
                  data-nav-group-toggle={group}
                  className={cn(
                    "flex w-full items-center justify-between px-2 pb-1 pt-3 text-[length:var(--fs-2xs)] font-medium tracking-wide text-muted-foreground/80 transition-colors hover:text-muted-foreground",
                    rail && "justify-center gap-0",
                    rail && !railGroupLabels && "hidden",
                  )}
                >
                  <span>{group}</span>
                  {!rail ? (
                    <ChevronDown
                      className={cn(
                        "size-3 opacity-60 transition-transform duration-150",
                        !open && "-rotate-90",
                      )}
                    />
                  ) : null}
                </button>
              ) : (
                <div
                  data-nav-group-label={group}
                  data-rail-hidden={rail && !railGroupLabels ? "true" : undefined}
                  title={rail ? group : undefined}
                  className={cn(
                    "flex items-center gap-2 px-2 pb-1 pt-3",
                    rail && "justify-center gap-0 px-0",
                    rail && !railGroupLabels && "hidden",
                  )}
                >
                  <span
                    className={cn(
                      "text-[length:var(--fs-2xs)] font-medium tracking-wide text-muted-foreground/80",
                      rail && "block max-w-full truncate text-center",
                    )}
                  >
                    {group}
                  </span>
                  {!rail && group === "主导航" ? (
                    <Tooltip>
                      <TooltipTrigger asChild>
                        <button
                          type="button"
                          onClick={onOpenCommand}
                          aria-label="搜索"
                          title="搜索 · Ctrl K"
                          data-sidebar-search
                          className="ml-auto flex size-7 shrink-0 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/50"
                        >
                          <Search className="size-4" />
                        </button>
                      </TooltipTrigger>
                      <TooltipContent>搜索 · Ctrl K</TooltipContent>
                    </Tooltip>
                  ) : null}
                </div>
              )}
              {open ? (
                <div className="flex flex-col gap-0.5">
                  {visible.map((page) => (
                    <SidebarItem
                      key={page.path}
                      label={page.title}
                      icon={pageIcon(page.icon)}
                      selected={page.path === route}
                      onSelect={() => onNavigate(page.path)}
                      rail={rail}
                    />
                  ))}
                </div>
              ) : null}
            </div>
          );
        })}
      </div>

      {/* Pinned footer: 关于 sits *outside* the scrolling nav list, directly
          above the user card, so it is always reachable at the bottom. */}
      <div className="px-2" data-sidebar-about>
        <SidebarItem
          label={aboutPage?.title ?? "关于"}
          icon={pageIcon(aboutPage?.icon ?? "Box")}
          selected={route === aboutPath}
          onSelect={() => onNavigate(aboutPath)}
          rail={rail}
        />
      </div>

      {/* Pinned footer — user card */}
      <div className={cn("px-3 pb-3 pt-1", rail && "hidden")}>
        {/* Three rows instead of one: at 128 %+ text a 200 px sidebar cannot
            hold avatar + "Administrator" + two glyph buttons on one line, and
            eliding is not allowed — so the name/session take the full width and
            the glyph buttons sit on their own row, right-aligned. */}
        <div className="mt-2.5 flex flex-col gap-1.5 rounded-xl bg-background px-2.5 py-2 shadow-sm dark:bg-white/[0.06] dark:shadow-none">
          <div className="flex items-center gap-2">
            <div className="num flex size-[30px] shrink-0 items-center justify-center rounded-full bg-secondary text-xs font-semibold text-secondary-foreground">
              AD
            </div>
            <span className="text-sm font-medium leading-snug text-foreground">
              Administrator
            </span>
          </div>
          <span className="text-xs leading-snug text-muted-foreground">
            本地桌面会话
          </span>
        </div>
      </div>
    </>
  );
}

interface ResizeHandleProps {
  width: number;
  onWidthChange: (width: number) => void;
  onResizingChange: (resizing: boolean) => void;
  resizing: boolean;
}

/**
 * 6px hit-box on the sidebar's right edge.
 *
 * Pointer moves are throttled to one width update per animation frame, and the
 * width only reaches `localStorage` after the drag settles (the parent writes
 * it when `resizing` flips back to false), so dragging never floods the store
 * or re-renders the tree per mouse event.
 */
function ResizeHandle({
  width,
  onWidthChange,
  onResizingChange,
  resizing,
}: ResizeHandleProps) {
  const frame = React.useRef<number | null>(null);

  const handlePointerDown = (event: React.PointerEvent<HTMLDivElement>) => {
    if (event.button !== 0) return;
    event.preventDefault();

    const handle = event.currentTarget;
    const startX = event.clientX;
    const startWidth = width;
    // clientX arrives in zoomed visual pixels while `width` is layout pixels.
    // Divide the *delta* by the measured scale so one visual pixel moves the
    // edge by one visual pixel even at zoom 0.73 / 1.25.
    const aside = handle.parentElement;
    const visualAtStart = aside?.getBoundingClientRect().width ?? startWidth;
    const scale = visualAtStart > 0 ? visualAtStart / startWidth : 1;
    let latest = width;

    onResizingChange(true);
    handle.setPointerCapture?.(event.pointerId);

    const onMove = (moveEvent: PointerEvent) => {
      latest = clampSidebarWidth(startWidth + (moveEvent.clientX - startX) / scale);
      if (frame.current !== null) return;
      frame.current = window.requestAnimationFrame(() => {
        frame.current = null;
        onWidthChange(latest);
      });
    };

    const finish = () => {
      handle.removeEventListener("pointermove", onMove);
      handle.removeEventListener("pointerup", finish);
      handle.removeEventListener("pointercancel", finish);
      if (frame.current !== null) {
        window.cancelAnimationFrame(frame.current);
        frame.current = null;
        onWidthChange(latest);
      }
      onResizingChange(false);
    };

    handle.addEventListener("pointermove", onMove);
    handle.addEventListener("pointerup", finish);
    handle.addEventListener("pointercancel", finish);
  };

  return (
    <div
      role="separator"
      aria-orientation="vertical"
      aria-label="调整侧边栏宽度"
      aria-valuemin={SIDEBAR_MIN_WIDTH}
      aria-valuemax={SIDEBAR_MAX_WIDTH}
      aria-valuenow={Math.round(width)}
      tabIndex={0}
      title="拖动调整宽度，双击恢复默认"
      onPointerDown={handlePointerDown}
      onDoubleClick={() => onWidthChange(SIDEBAR_DEFAULT_WIDTH)}
      onKeyDown={(event) => {
        const step = event.shiftKey ? 24 : 8;
        if (event.key === "ArrowLeft") {
          event.preventDefault();
          onWidthChange(clampSidebarWidth(width - step));
        } else if (event.key === "ArrowRight") {
          event.preventDefault();
          onWidthChange(clampSidebarWidth(width + step));
        } else if (event.key === "Home") {
          event.preventDefault();
          onWidthChange(SIDEBAR_MIN_WIDTH);
        } else if (event.key === "End") {
          event.preventDefault();
          onWidthChange(SIDEBAR_MAX_WIDTH);
        }
      }}
      className="absolute inset-y-0 right-0 z-20 flex w-1.5 cursor-col-resize touch-none items-stretch justify-center hover:[&>span]:bg-border focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/50"
    >
      <span
        className={cn(
          "h-full w-px transition-colors",
          resizing ? "bg-foreground/40" : "bg-transparent",
        )}
      />
    </div>
  );
}

interface SidebarIconButtonProps {
  label: string;
  icon: LucideIcon;
  onClick: () => void;
  className?: string;
}

function SidebarIconButton({
  label,
  icon: Icon,
  onClick,
  className,
}: SidebarIconButtonProps) {
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <Button
          variant="ghost"
          size="icon"
          className={cn("size-7 shrink-0 text-muted-foreground", className)}
          aria-label={label}
          onClick={onClick}
        >
          <Icon className="size-[15px]" />
        </Button>
      </TooltipTrigger>
      <TooltipContent side="top">{label}</TooltipContent>
    </Tooltip>
  );
}

interface SidebarItemProps {
  label: string;
  icon: LucideIcon;
  selected: boolean;
  onSelect: () => void;
  /** Icon-only form: 36 px square, centred, label kept as tooltip + a11y name. */
  rail?: boolean;
}

function SidebarItem({
  label,
  icon: Icon,
  selected,
  onSelect,
  rail = false,
}: SidebarItemProps) {
  return (
    <button
      type="button"
      onClick={onSelect}
      aria-current={selected ? "page" : undefined}
      aria-label={rail ? label : undefined}
      title={rail ? label : undefined}
      data-sidebar-item
      data-rail={rail ? "true" : undefined}
      data-selected={selected ? "true" : "false"}
      className={cn(
        "relative flex h-8 w-full items-center gap-2.5 rounded-md pl-3 pr-2 text-left text-sm transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/50",
        rail && "h-9 w-9 justify-center gap-0 px-0",
        selected
          ? "bg-[var(--sidebar-item-active-bg)] font-medium text-[var(--sidebar-item-active-fg)]"
          : "text-[var(--sidebar-item)] hover:bg-sidebar-accent/60 hover:text-sidebar-foreground",
      )}
    >
      {/* 3px marker instead of a border: the shell's "no dividing lines" rule
          still holds, and the bar is the only coloured pixels in the sidebar. */}
      {selected ? (
        <span
          aria-hidden
          data-sidebar-marker
          className="absolute left-0 top-1/2 h-4 w-[3px] -translate-y-1/2 rounded-full bg-primary"
        />
      ) : null}
      <Icon className="size-4 shrink-0" />
      {!rail ? <span className="truncate">{label}</span> : null}
    </button>
  );
}

