import * as React from "react";
import { AnimatePresence, motion } from "motion/react";
import {
  Bell,
  Copy,
  Eraser,
  Monitor,
  Moon,
  ChevronDown,
  GripVertical,
  PanelLeft,
  PanelLeftOpen,
  RotateCcw,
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
  APP_TITLE,
  hashForRoute,
  routeFromHash,
  type AppRoute,
} from "@/lib/navigation";
import { PageOutlet } from "@/components/page-outlet";
import {
  appSections,
  DEFAULT_PAGE_PATH,
  findPage,
  PAGES,
  pageIcon,
  PAGE_GROUP_ORDER,
  type PageApp,
} from "@/lib/page-meta";
import {
  entryKey,
  type NavEntry,
  type NavOrder,
  type NavPosition,
} from "@/lib/nav-order";
import { useAppExpansion } from "@/hooks/use-app-expansion";
import { useNavDrag } from "@/hooks/use-nav-drag";
import { useNavOrder } from "@/hooks/use-nav-order";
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

  // Sidebar customization is split out of the shell: `useNavOrder` owns the
  // persisted order, `useAppExpansion` owns the application rows' disclosure.
  const {
    order: navOrder,
    move: moveNavEntry,
    reset: resetNav,
    isCustomized: navCustomized,
  } = useNavOrder();
  const {
    expandedApp,
    toggle: toggleApp,
    expand: expandApp,
  } = useAppExpansion(route);
  const resetNavOrder = React.useCallback(() => {
    resetNav();
    notify({
      icon: <RotateCcw className="size-3.5" />,
      title: "已恢复默认排序",
      description: "侧边栏入口顺序已重置。",
    });
  }, [resetNav]);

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

  // Opening an overlay must not remount the page underneath: key the canvas by
  // the parent page while a sub-page is open.
  const canvasKey = (findPage(route) ?? PAGES[0])?.parent ?? route;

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
                navOrder={navOrder}
                navCustomized={navCustomized}
                onMoveEntry={moveNavEntry}
                onResetOrder={resetNavOrder}
                expandedApp={expandedApp}
                onToggleApp={toggleApp}
                onExpandApp={expandApp}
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
                    navOrder={navOrder}
                    navCustomized={navCustomized}
                    onMoveEntry={moveNavEntry}
                    onResetOrder={resetNavOrder}
                    expandedApp={expandedApp}
                    onToggleApp={toggleApp}
                    onExpandApp={expandApp}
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
              key={canvasKey}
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
  /** User-arranged order of the application rows and ordinary pages. */
  navOrder: NavOrder;
  /** The order deviates from the registry default (reset affordance). */
  navCustomized: boolean;
  onMoveEntry: (from: NavPosition, to: NavPosition) => void;
  onResetOrder: () => void;
  /** The one expanded application row; `null` closes every child list. */
  expandedApp: PageApp | null;
  onToggleApp: (app: PageApp) => void;
  /** Expands the row whose own click is about to navigate into the app. */
  onExpandApp: (app: PageApp) => void;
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
  navOrder,
  navCustomized,
  onMoveEntry,
  onResetOrder,
  expandedApp,
  onToggleApp,
  onExpandApp,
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
  }, [samplesOpen, prefs.fontScale, prefs.density, expandedApp]);

  // --- Navigation reordering --------------------------------------------
  // Pointer-driven (not HTML5 DnD): a row can be pressed and dragged anywhere,
  // the expand chevron is excluded, and the drop lands on the row under the
  // pointer. Ordering itself is `moveEntryAt` in `src/lib/nav-order.ts`.
  const {
    dragging,
    dropTarget,
    rowProps: navRowProps,
  } = useNavDrag({ onMove: onMoveEntry });

  return (
    <>
      {/* Product block — also the window's top-left drag area (Tauri only drags
          when the mousedown target itself carries `data-tauri-drag-region`).
          Stacked vertically per the desktop brief: collapse button at the very
          top-left corner, then the mark, the full product name, the subtitle
          and the version. Nothing here may truncate: the sidebar is allowed to
          grow (and the labels to wrap) instead of eliding the name. */}
      {rail ? (
        /* Collapsed sidebar (the 56 px rail). The mark is the rail's first
           element — it belongs at the very top — and the window glyphs below it
           are *rail rows*, not a separate icon strip: same 36 px square, same
           corner radius, same hover fill and the same centred axis as every
           navigation row further down. A hairline closes the block before
           主导航. */
        <div
          data-tauri-drag-region
          data-rail-header
          className="flex flex-col items-center px-2 pb-2 pt-2"
        >
          {/* The product mark is the latest tenon icon from the design source
              (`forui_design/icons/tiles/tenon-tab-tile.svg`): ink tile, paper
              tenon, vermillion square. Inlined as vector so the 26 px slot is
              pixel-crisp at every DPR instead of rescaling a 128 px bitmap. The
              tile's own rx (12/64) maps to 5 px here, so the hairline ring
              follows the tile's corner instead of cutting across it. */}
          <div
            data-rail-brand
            title={APP_TITLE}
            className="flex size-9 shrink-0 items-center justify-center"
          >
            <svg
              viewBox="0 0 64 64"
              data-brand-icon
              role="img"
              aria-label={APP_TITLE}
              className="size-[26px] shrink-0 select-none rounded-[5px] ring-1 ring-black/10 dark:ring-white/15"
            >
              <rect width="64" height="64" rx="12" fill="#15171B" />
              <g transform="translate(32 32) scale(0.82) translate(-32 -32)">
                <path d="M5 10H36V54H5Z" fill="#F5F2EB" />
                <path d="M40 23H58V41H40Z" fill="#E24E1B" />
              </g>
            </svg>
          </div>
          <div className="mt-1.5 flex flex-col items-center gap-0.5">
            <SidebarIconButton
              rail
              label="展开侧边栏"
              icon={PanelLeftOpen}
              onClick={onToggle}
            />
            <SidebarIconButton
              rail
              label={`主题：${THEME_MODE_LABELS[prefs.themeMode]}`}
              icon={ThemeIcon}
              onClick={() => setThemeMode(nextThemeMode(prefs.themeMode))}
            />
            <SidebarIconButton
              rail
              label="系统通知"
              icon={Bell}
              onClick={() =>
                notify({
                  icon: <Bell className="size-3.5" />,
                  title: "暂无未读通知",
                  description: "所有桌面任务运行正常。",
                })
              }
            />
            <SidebarIconButton
              rail
              label={railGroupLabels ? "隐藏分组名称" : "显示分组名称"}
              icon={Rows3}
              onClick={onToggleRailGroupLabels}
            />
          </div>
          <div
            aria-hidden
            data-rail-divider
            className="mt-2 h-px w-7 rounded-full bg-sidebar-border/60"
          />
        </div>
      ) : (
      <div data-tauri-drag-region className="flex flex-col px-3 pb-3 pt-1.5">
        {/* Top-left cluster: collapse button first, then the theme and
            notification glyphs the user asked to keep beside it. */}
        <div className="flex items-center gap-0.5">
          <SidebarIconButton
            label="收起侧边栏"
            icon={PanelLeft}
            className="-ml-1 opacity-60 hover:opacity-100"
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
        </div>
        <div className="mt-1.5 flex flex-col gap-1">
          <div className="mb-0.5 flex size-8 shrink-0 items-center justify-center">
            {/* Same mark as the rail; text sits beside it here, not beneath. */}
            <svg
              viewBox="0 0 64 64"
              data-brand-icon
              role="img"
              aria-hidden
              className="size-[26px] shrink-0 select-none rounded-[5px] ring-1 ring-black/10 dark:ring-white/15"
            >
              <rect width="64" height="64" rx="12" fill="#15171B" />
              <g transform="translate(32 32) scale(0.82) translate(-32 -32)">
                <path d="M5 10H36V54H5Z" fill="#F5F2EB" />
                <path d="M40 23H58V41H40Z" fill="#E24E1B" />
              </g>
            </svg>
          </div>
          <span
            data-brand-name
            className="font-display break-words text-sm font-semibold leading-snug text-sidebar-foreground"
          >
            {APP_TITLE}
          </span>
        </div>
      </div>
      )}



      {/* Navigation: one ordered list per section. Applications and ordinary
          pages share the list, so a row can be dragged into another section;
          the order itself lives in `useNavOrder` (`src/lib/nav-order.ts`).
          关于 is pulled out and pinned below, so it never appears twice. */}
      <div
        ref={navRef}
        className="min-h-0 flex-1 overflow-y-auto px-2 pb-1"
        data-sidebar-nav
        data-nav-overflow={navOverflows ? "true" : "false"}
        data-nav-customized={navCustomized ? "true" : "false"}
      >
        {PAGE_GROUP_ORDER.map((group) => {
          const entries = (navOrder[group] ?? []).filter((entry) =>
            entry.kind === "app"
              ? Boolean(
                  appSections().find((section) => section.app === entry.app),
                )
              : Boolean(findPage(entry.path)) && entry.path !== aboutPath,
          );
          // The rail shows application glyphs only: no labels, no children and
          // no drop targets a 56 px column could make usable.
          const visible = rail
            ? entries.filter((entry) => entry.kind === "app")
            : entries;
          if (visible.length === 0 && rail) return null;

          const collapsible = group === "示例" && !rail;
          const open = collapsible ? samplesOpen : true;

          // Drag is pointer-driven and only exists on the labelled sidebar; the
          // icon rail has no room for a meaningful drop target.
          const rowDragProps = (entry: NavEntry, index: number) =>
            rail ? {} : navRowProps(entry, { group, index });

          const renderEntry = (entry: NavEntry, index: number) => {
            const key = entryKey(entry);
            const draggingRow = dragging?.key === key;
            const dropBefore =
              dropTarget?.group === group && dropTarget.index === index;
            const dropAfter =
              dropTarget?.group === group && dropTarget.index === index + 1;

            if (entry.kind === "app") {
              const section = appSections().find(
                (item) => item.app === entry.app,
              );
              if (!section) return null;
              const expanded = expandedApp === section.app;
              const active = findPage(route)?.app === section.app;
              if (rail) {
                return (
                  <SidebarItem
                    key={key}
                    label={section.title}
                    icon={section.icon}
                    selected={active}
                    onSelect={() => onNavigate(section.root.path)}
                    rail
                  />
                );
              }
              return (
                <div key={key} className="flex flex-col" data-nav-entry={key}>
                  <div
                    {...rowDragProps(entry, index)}
                    data-nav-row
                    data-nav-app={section.app}
                    data-nav-index={index}
                    data-nav-dragging={draggingRow ? "true" : undefined}
                    className={cn(
                      "group/nav relative rounded-md",
                      draggingRow && "opacity-40",
                    )}
                  >
                    {dropBefore ? <DropMarker side="before" /> : null}
                    <SidebarItem
                      label={section.title}
                      icon={section.icon}
                      selected={active}
                      onSelect={() => {
                        // Clicking the application enters it and opens its
                        // sub-pages; only one row is ever expanded, so the
                        // previous application closes on the same click.
                        if (section.children.length > 0) {
                          onExpandApp(section.app);
                        }
                        onNavigate(section.root.path);
                      }}
                      trailing
                      disclosure={section.children.length > 0}
                    />
                    <GripVertical className="pointer-events-none absolute right-8 top-1/2 size-3 -translate-y-1/2 opacity-0 transition-opacity group-hover/nav:opacity-50" />
                    {section.children.length > 0 ? (
                      <button
                        type="button"
                        data-nav-app-toggle={section.app}
                        aria-expanded={expanded}
                        aria-label={`${expanded ? "收起" : "展开"}${section.title}子页面`}
                        title={expanded ? "收起子页面" : "展开子页面"}
                        onClick={(event) => {
                          event.stopPropagation();
                          onToggleApp(section.app);
                        }}
                        className="absolute right-1 top-1/2 flex size-6 -translate-y-1/2 items-center justify-center rounded text-muted-foreground/70 transition-colors hover:bg-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/50"
                      >
                        <ChevronDown
                          className={cn(
                            "size-3.5 transition-transform duration-150",
                            !expanded && "-rotate-90",
                          )}
                        />
                      </button>
                    ) : null}
                    {dropAfter ? <DropMarker side="after" /> : null}
                  </div>
                  {/* Accordion body: always mounted so the row can animate its
                      height, but a closed row is clipped to 0 px, faded out and
                      removed from the a11y tree / tab order (`inert`). */}
                  {section.children.length > 0 ? (
                    <div
                      data-nav-children={section.app}
                      data-expanded={expanded ? "true" : "false"}
                      aria-hidden={!expanded}
                      inert={!expanded}
                      className={cn(
                        "grid transition-[grid-template-rows,opacity] duration-200 ease-out motion-reduce:transition-none",
                        expanded
                          ? "grid-rows-[1fr] opacity-100"
                          : "grid-rows-[0fr] opacity-0",
                      )}
                    >
                      <div className="min-h-0 overflow-hidden">
                        <div className="mt-0.5 flex flex-col gap-0.5 pb-0.5 pl-3">
                          {section.children.map((child) => (
                            <SidebarItem
                              key={child.path}
                              label={child.title}
                              icon={pageIcon(child.icon)}
                              selected={child.path === route}
                              onSelect={() => onNavigate(child.path)}
                            />
                          ))}
                        </div>
                      </div>
                    </div>
                  ) : null}
                </div>
              );
            }

            const page = findPage(entry.path);
            if (!page) return null;
            if (rail) return null;
            const active = page.path === route;
            return (
              <div
                key={key}
                {...rowDragProps(entry, index)}
                data-nav-row
                data-nav-entry={key}
                data-nav-index={index}
                data-nav-dragging={draggingRow ? "true" : undefined}
                className={cn(
                  "group/nav relative rounded-md",
                  draggingRow && "opacity-40",
                )}
              >
                {dropBefore ? <DropMarker side="before" /> : null}
                <SidebarItem
                  label={page.title}
                  icon={pageIcon(page.icon)}
                  selected={active}
                  onSelect={() => onNavigate(page.path)}
                  trailing
                />
                <GripVertical className="pointer-events-none absolute right-2 top-1/2 size-3 -translate-y-1/2 opacity-0 transition-opacity group-hover/nav:opacity-50" />
                {dropAfter ? <DropMarker side="after" /> : null}
              </div>
            );
          };

          return (
            <div
              key={group}
              className="mb-2 last:mb-0"
              data-nav-group={group}
                  >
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
                  {!rail && group === "主导航" && navCustomized ? (
                    <Tooltip>
                      <TooltipTrigger asChild>
                        <button
                          type="button"
                          onClick={onResetOrder}
                          aria-label="恢复默认排序"
                          title="恢复默认排序"
                          data-sidebar-reset-order
                          className="ml-auto flex size-7 shrink-0 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/50"
                        >
                          <RotateCcw className="size-4" />
                        </button>
                      </TooltipTrigger>
                      <TooltipContent>恢复默认排序</TooltipContent>
                    </Tooltip>
                  ) : null}
                  {!rail && group === "主导航" ? (
                    <Tooltip>
                      <TooltipTrigger asChild>
                        <button
                          type="button"
                          onClick={onOpenCommand}
                          aria-label="搜索"
                          title="搜索 · Ctrl K"
                          data-sidebar-search
                          className={cn(
                            "flex size-7 shrink-0 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/50",
                            !navCustomized && "ml-auto",
                          )}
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
                <div className="flex flex-col gap-0.5" data-nav-list={group}>
                  {visible.length === 0 ? (
                    <div
                      data-nav-empty
                      className="mx-2 my-1 rounded-md border border-dashed border-border px-3 py-2 text-center text-xs text-muted-foreground"
                    >
                      拖动页面到此处
                    </div>
                  ) : (
                    visible.map(renderEntry)
                  )}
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
  /** Rail form: a full navigation row (36 px square, nav hover fill), not the
   *  28 px glyph button the expanded header uses. */
  rail?: boolean;
}

function SidebarIconButton({
  label,
  icon: Icon,
  onClick,
  className,
  rail = false,
}: SidebarIconButtonProps) {
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <Button
          variant="ghost"
          size="icon"
          className={cn(
            "shrink-0",
            rail
              ? // Matches `SidebarItem` in rail form: h-9 w-9 rounded-md with
                // the navigation rows' colour and hover fill, so the utility
                // glyphs read as the first rows of the same column.
                "size-9 rounded-md text-[var(--sidebar-item)] hover:bg-sidebar-accent/60 hover:text-sidebar-foreground"
              : "size-7 text-muted-foreground",
            className,
          )}
          aria-label={label}
          onClick={onClick}
        >
          <Icon className={rail ? "size-4" : "size-[15px]"} />
        </Button>
      </TooltipTrigger>
      <TooltipContent side={rail ? "right" : "top"}>{label}</TooltipContent>
    </Tooltip>
  );
}

/** Insertion line shown while a sidebar row is dragged over a slot. */
function DropMarker({ side }: { side: "before" | "after" }) {
  return (
    <span
      aria-hidden
      data-nav-drop={side}
      className={cn(
        "pointer-events-none absolute left-1 right-1 z-10 h-0.5 rounded-full bg-primary",
        side === "before" ? "-top-[2px]" : "-bottom-[2px]",
      )}
    />
  );
}

interface SidebarItemProps {
  label: string;
  icon: LucideIcon;
  selected: boolean;
  onSelect: () => void;
  /** Icon-only form: 36 px square, centred, label kept as tooltip + a11y name. */
  rail?: boolean;
  /** Reserve right padding for the hover drag handle. */
  trailing?: boolean;
  /** Reserve extra right padding for a disclosure chevron. */
  disclosure?: boolean;
}

function SidebarItem({
  label,
  icon: Icon,
  selected,
  onSelect,
  rail = false,
  trailing = false,
  disclosure = false,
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
        (trailing || disclosure) && "pr-7",
        disclosure && "pr-12",
        // `mx-auto` keeps the 36 px square on the rail's centre axis — the same
        // axis the brand and the utility glyphs above it sit on.
        rail && "mx-auto h-9 w-9 justify-center gap-0 px-0",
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

