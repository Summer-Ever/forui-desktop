/**
 * Hash routing helpers.
 *
 * Routes are no longer hard-coded here: every `src/pages/*-page.tsx` file with a
 * `route` export registers itself (see `src/lib/page-meta.ts`), so pages can be
 * added or removed in parallel without editing a shared table. This module only
 * keeps the URL <-> slug translation and the app-level strings.
 *
 * The product name/subtitle depend on the build edition; they live in
 * `src/lib/edition.ts` and are re-exported here so existing imports keep
 * working.
 */
export { APP_SUBTITLE, APP_TITLE } from "./edition";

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

export const APP_VERSION = "v1.0";
