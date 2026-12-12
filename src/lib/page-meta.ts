import type * as React from "react";
import {
  Bell,
  Box,
  Boxes,
  CircleHelp,
  ClipboardList,
  FolderKanban,
  Info,
  Layers,
  LayoutDashboard,
  ListChecks,
  ScrollText,
  Search,
  Settings2,
  Table2,
  type LucideIcon,
} from "lucide-react";

import { EDITION, type Edition } from "./edition";
import pageModules from "@/lib/page-modules";

/**
 * Auto-registration contract for pages.
 *
 * Any `src/pages/*-page.tsx` file that exports a
 * `export const route: PageMeta = { ... }` shows up in the sidebar and in the
 * command palette without touching a routing table. Files without a `route`
 * export are ignored, so half-finished pages can sit in the folder.
 *
 * `status` tells the next contributor what to do with the file:
 *   core — part of the product, never delete
 *   keep — standard scaffold, keep unless the whole feature goes away
 *   demo — sample page, safe to delete
 */
export type PageStatus = "core" | "keep" | "demo";

/** Sidebar section. Groups render in this order, with 12px between them. */
export type PageGroup = "主导航" | "工具" | "应用" | "示例";

export interface PageMeta {
  /** Route slug, e.g. "/data-table" — stored without the leading `#`. */
  path: string;
  /** Chinese title shown in the sidebar, palette and window title. */
  title: string;
  /** Lucide icon name, e.g. "Table2". Unknown names fall back to a box. */
  icon: string;
  group: PageGroup;
  /** Sort key inside the group. */
  order: number;
  /** One line: what the page is for and when to use it. */
  desc: string;
  status: PageStatus;
  /**
   * Which application ships this page. Omitted means both (settings / about).
   * The value is enforced twice: the build-time page glob excludes the other
   * edition's files, and `pagesForEdition()` filters the registry again.
   */
  edition?: "suite" | "impose";
}

export interface PageModule {
  route?: PageMeta;
  default?: React.ComponentType<Record<string, never>>;
}

export const PAGE_GROUP_ORDER: PageGroup[] = ["主导航", "工具", "应用", "示例"];

/** Explicit icon map: the glob cannot resolve dynamic lucide imports. */
const ICONS: Record<string, LucideIcon> = {
  Bell,
  Box,
  Boxes,
  CircleHelp,
  ClipboardList,
  FolderKanban,
  Info,
  Layers,
  LayoutDashboard,
  ListChecks,
  ScrollText,
  Search,
  Settings2,
  Table2,
};

export function pageIcon(name: string): LucideIcon {
  return ICONS[name] ?? Box;
}

const modules = pageModules;

export interface RegisteredPage extends PageMeta {
  /** Component to render for this route. */
  component: React.ComponentType<Record<string, never>>;
}

/**
 * Every registered page, sorted by group then order.
 *
 * The list is derived at build time and is allowed to be any length: the shell
 * renders whatever is here, so parallel work can add or remove a page file
 * without editing shared routing code.
 */
/**
 * Pages may export their component as `default` or as a named export
 * (`export function OverviewPage`). Taking either keeps the hand-written pages
 * untouched: adding a `route` export is the only registration step.
 */
function resolveComponent(mod: PageModule): PageModule["default"] | undefined {
  if (mod.default) return mod.default;
  const named = Object.entries(mod as Record<string, unknown>).find(
    ([key, value]) =>
      /^[A-Z]/.test(key) && typeof value === "function" && key !== "route",
  );
  return named?.[1] as PageModule["default"] | undefined;
}

const ALL_PAGES: RegisteredPage[] = Object.entries(modules)
  .map(([, mod]) => ({ mod, component: resolveComponent(mod) }))
  .filter(
    (entry): entry is { mod: PageModule; component: NonNullable<PageModule["default"]> } =>
      Boolean(entry.mod?.route) && Boolean(entry.component),
  )
  .map(({ mod, component }) => ({
    ...(mod.route as PageMeta),
    component,
  }))
  .sort(
    (a, b) =>
      PAGE_GROUP_ORDER.indexOf(a.group) - PAGE_GROUP_ORDER.indexOf(b.group) ||
      a.order - b.order ||
      a.title.localeCompare(b.title),
  );

/**
 * Pages shipped by one edition.
 *
 * A page without `edition` is shared by both applications (settings / about).
 * The build-time glob already drops the other edition's files; this filter is
 * the second line of defence and keeps the registry honest in tests.
 */
export function pagesForEdition(edition: Edition = EDITION): RegisteredPage[] {
  return ALL_PAGES.filter(
    (page) => !page.edition || page.edition === edition,
  );
}

/** Every page of the current build, sorted by group then order. */
export const PAGES: RegisteredPage[] = pagesForEdition();

export const PAGE_PATHS = PAGES.map((page) => page.path);

/** Landing page for an empty/unknown hash, per edition. */
const PREFERRED_PAGE_PATH =
  EDITION === "impose" ? "/impose-import" : "/overview";
export const DEFAULT_PAGE_PATH = PAGES.some(
  (page) => page.path === PREFERRED_PAGE_PATH,
)
  ? PREFERRED_PAGE_PATH
  : (PAGES[0]?.path ?? PREFERRED_PAGE_PATH);

export function findPage(path: string): RegisteredPage | undefined {
  return PAGES.find((page) => page.path === path);
}

/** Pages grouped for the sidebar; empty groups disappear on their own. */
export function pagesByGroup(): { group: PageGroup; pages: RegisteredPage[] }[] {
  return PAGE_GROUP_ORDER.map((group) => ({
    group,
    pages: PAGES.filter((page) => page.group === group),
  })).filter((entry) => entry.pages.length > 0);
}
