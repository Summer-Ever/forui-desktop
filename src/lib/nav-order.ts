/**
 * Sidebar navigation order — contract for the desktop skeleton.
 *
 * The sidebar is one ordered list per section (`主导航` / `工具` / `示例`).
 * Applications appear as a single entry and ordinary pages as their own entries;
 * both live in the same list, so an entry can be dragged from one section into
 * another. Nothing here touches React or the page components: the shell feeds
 * the results into its render tree, and the skeleton documentation can rely on
 * this file alone.
 *
 * Public API
 * ----------
 * Types
 *   `NavEntry`      — `{ kind: "app"; app }` | `{ kind: "page"; path }`
 *   `NavOrder`      — `Record<PageGroup, NavEntry[]>`
 *   `NavPosition`   — `{ group, index }` (insert-before slot)
 * Constants
 *   `NAV_ORDER_KEY` — localStorage key holding the customized order
 * Pure ordering
 *   `defaultNavOrder()`                       registry-derived default order
 *   `reconcileNavOrder(raw)`                  repair a stored/persisted value
 *   `entryKey(entry)` / `parseEntryKey(key)`  "app:tunneldeck" / "page:/xxx"
 *   `positionOfKey(order, key)`               current `NavPosition` or null
 *   `reorderEntry(order, key, group, index)`  cross-section move, new object
 *   `moveEntryAt(order, from, to)`            position-based move (DnD)
 *   `insertEntry(order, entry, group, index)` add a page that is not listed yet
 *   `isDefaultNavOrder(order)`                equals the registry default
 *   `isRouteInApp(route, rootPath)`           route belongs to the application
 * Persistence (localStorage; guarded, never throws)
 *   `readNavOrder()`                          stored order or null
 *   `writeNavOrder(order)` / `resetNavOrder()`
 *
 * Index convention: `targetIndex` counts slots in the list as it is currently
 * displayed, i.e. "insert before the element that currently sits at
 * `targetIndex`". Moving within the same section compensates for the removed
 * row, so a hovered row (and `index + 1` for "drop after") is passed verbatim.
 * Out-of-range indices are clamped; an unknown key returns the input unchanged.
 */
import {
  APP_NAV_ORDER,
  appSections,
  findPage,
  PAGE_GROUP_ORDER,
  pagesByGroup,
  type PageApp,
  type PageGroup,
} from "./page-meta";

/** Route pinned outside the scrolling list by the shell. */
const ABOUT_PATH = "/about";

export const NAV_ORDER_KEY = "forui.nav.order.v1";

export type NavEntry =
  | { kind: "app"; app: PageApp }
  | { kind: "page"; path: string };

export type NavOrder = Record<PageGroup, NavEntry[]>;

/** Where an entry sits, or where a drop would land. */
export interface NavPosition {
  group: PageGroup;
  index: number;
}

export function entryKey(entry: NavEntry): string {
  return entry.kind === "app" ? `app:${entry.app}` : `page:${entry.path}`;
}

export function parseEntryKey(key: string): NavEntry | null {
  if (key.startsWith("app:")) {
    const app = key.slice("app:".length);
    return (APP_NAV_ORDER as string[]).includes(app)
      ? { kind: "app", app: app as PageApp }
      : null;
  }
  if (key.startsWith("page:")) {
    const path = key.slice("page:".length);
    return isValidPagePath(path) ? { kind: "page", path } : null;
  }
  return null;
}

/** Ordinary pages of a section (applications have their own entry). */
function sectionPages(group: PageGroup) {
  const section = pagesByGroup().find((item) => item.group === group);
  return (section?.pages ?? []).filter((page) => page.path !== ABOUT_PATH);
}

function isValidPagePath(path: string): boolean {
  const page = findPage(path);
  return Boolean(page && !page.app && !page.parent && page.path !== ABOUT_PATH);
}

/** Registry-derived order: applications first in 主导航, then ordinary pages. */
export function defaultNavOrder(): NavOrder {
  const apps: NavEntry[] = appSections().map((section) => ({
    kind: "app",
    app: section.app,
  }));
  const order = {} as NavOrder;
  for (const group of PAGE_GROUP_ORDER) {
    const pages: NavEntry[] = sectionPages(group).map((page) => ({
      kind: "page",
      path: page.path,
    }));
    order[group] = group === "主导航" ? [...apps, ...pages] : pages;
  }
  return order;
}

/**
 * Keep a persisted order honest: drop unknown/duplicate entries, restore pages
 * added by a newer build, and make sure every application row still exists.
 */
export function reconcileNavOrder(raw: unknown): NavOrder {
  const fallback = defaultNavOrder();
  if (!raw || typeof raw !== "object") return fallback;

  const record = raw as Record<string, unknown>;
  const seen = new Set<string>();
  const order = {} as NavOrder;

  for (const group of PAGE_GROUP_ORDER) {
    const entries: NavEntry[] = [];
    const list = record[group];
    if (Array.isArray(list)) {
      for (const candidate of list) {
        const entry = readEntry(candidate);
        if (!entry) continue;
        const key = entryKey(entry);
        if (seen.has(key)) continue;
        seen.add(key);
        entries.push(entry);
      }
    }
    order[group] = entries;
  }

  for (const app of APP_NAV_ORDER) {
    if (seen.has(`app:${app}`)) continue;
    const root = appSections().find((section) => section.app === app)?.root;
    if (!root) continue;
    order["主导航"].unshift({ kind: "app", app });
    seen.add(`app:${app}`);
  }
  for (const group of PAGE_GROUP_ORDER) {
    for (const page of sectionPages(group)) {
      if (seen.has(`page:${page.path}`)) continue;
      order[group].push({ kind: "page", path: page.path });
      seen.add(`page:${page.path}`);
    }
  }

  return order;
}

function readEntry(candidate: unknown): NavEntry | null {
  if (!candidate || typeof candidate !== "object") return null;
  const item = candidate as { kind?: unknown; app?: unknown; path?: unknown };
  if (item.kind === "app" && typeof item.app === "string") {
    return (APP_NAV_ORDER as string[]).includes(item.app)
      ? { kind: "app", app: item.app as PageApp }
      : null;
  }
  if (item.kind === "page" && typeof item.path === "string") {
    return isValidPagePath(item.path) ? { kind: "page", path: item.path } : null;
  }
  return null;
}

export function positionOfKey(order: NavOrder, key: string): NavPosition | null {
  for (const group of PAGE_GROUP_ORDER) {
    const index = order[group].findIndex((entry) => entryKey(entry) === key);
    if (index !== -1) return { group, index };
  }
  return null;
}

function clampIndex(index: number, length: number): number {
  if (!Number.isFinite(index)) return length;
  return Math.max(0, Math.min(Math.trunc(index), length));
}

/**
 * Put `entry` at `targetGroup[targetIndex]`, removing its previous occurrence
 * (if any) and any duplicate that might already exist elsewhere.
 */
export function insertEntry(
  order: NavOrder,
  entry: NavEntry,
  targetGroup: PageGroup,
  targetIndex: number,
): NavOrder {
  const key = entryKey(entry);
  const from = positionOfKey(order, key);
  const lists = {} as NavOrder;
  for (const group of PAGE_GROUP_ORDER) lists[group] = [...order[group]];
  if (from) lists[from.group].splice(from.index, 1);

  const target = lists[targetGroup] ?? [];
  let index = clampIndex(targetIndex, target.length);
  if (from && from.group === targetGroup && from.index < targetIndex) index -= 1;
  index = clampIndex(index, target.length);
  target.splice(index, 0, entry);
  lists[targetGroup] = target;

  for (const group of PAGE_GROUP_ORDER) {
    if (group === targetGroup) continue;
    const deduped = lists[group].filter((candidate) => entryKey(candidate) !== key);
    if (deduped.length !== lists[group].length) lists[group] = deduped;
  }
  return lists;
}

/**
 * Move the entry addressed by `key` to `targetGroup[targetIndex]`.
 * Unknown keys leave the order untouched (a stale drag must stay harmless).
 */
export function reorderEntry(
  order: NavOrder,
  key: string,
  targetGroup: PageGroup,
  targetIndex: number,
): NavOrder {
  const from = positionOfKey(order, key);
  const entry = from ? order[from.group][from.index] : parseEntryKey(key);
  if (!entry) return order;
  return insertEntry(order, entry, targetGroup, targetIndex);
}

/** Position-based move used by the sidebar's drag handlers. */
export function moveEntryAt(
  order: NavOrder,
  from: NavPosition,
  to: NavPosition,
): NavOrder {
  const entry = order[from.group]?.[from.index];
  if (!entry) return order;
  return insertEntry(order, entry, to.group, to.index);
}

export function isDefaultNavOrder(order: NavOrder): boolean {
  const defaults = defaultNavOrder();
  return PAGE_GROUP_ORDER.every((group) => {
    const a = order[group] ?? [];
    const b = defaults[group] ?? [];
    return (
      a.length === b.length &&
      a.every((entry, index) => entryKey(entry) === entryKey(b[index]))
    );
  });
}

/** Read the customized order; `null` means "never customized". */
export function readNavOrder(): NavOrder | null {
  if (typeof window === "undefined") return null;
  try {
    const raw = window.localStorage.getItem(NAV_ORDER_KEY);
    if (!raw) return null;
    return reconcileNavOrder(JSON.parse(raw) as unknown);
  } catch {
    return null;
  }
}

export function writeNavOrder(order: NavOrder): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(NAV_ORDER_KEY, JSON.stringify(order));
  } catch {
    /* storage unavailable — the order stays session-only */
  }
}

export function resetNavOrder(): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.removeItem(NAV_ORDER_KEY);
  } catch {
    /* storage unavailable — nothing to clear */
  }
}

/** Is the route (`/legion-rules`) inside the application (`/legion`)? */
export function isRouteInApp(route: string, rootPath: string): boolean {
  return route === rootPath || route.startsWith(`${rootPath}/`);
}
