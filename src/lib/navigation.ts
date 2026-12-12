/**
 * Hash routing helpers.
 *
 * Routes are no longer hard-coded here: every `src/pages/*-page.tsx` file with a
 * `route` export registers itself (see `src/lib/page-meta.ts`), so pages can be
 * added or removed in parallel without editing a shared table. This module only
 * keeps the URL <-> slug translation and the app-level strings.
 */
export type AppRoute = string;

/** Parses `#/overview` style hashes into a bare slug (`/overview`). */
export function routeFromHash(hash: string): AppRoute {
  const value = hash.replace(/^#/, "").replace(/\/+$/, "");
  if (!value) return "";
  const slug = value.startsWith("/") ? value : `/${value}`;
  return slug.toLowerCase();
}

export function hashForRoute(route: AppRoute): string {
  return `#${route}`;
}

export const APP_TITLE = "Forui Desktop";
export const APP_SUBTITLE = "Windows Skeleton";
export const APP_VERSION = "v1.0";
