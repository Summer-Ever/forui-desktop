/**
 * Hash routing helpers.
 *
 * Routes are no longer hard-coded here: every `src/pages/*-page.tsx` file with a
 * `route` export registers itself (see `src/lib/page-meta.ts`), so pages can be
 * added or removed in parallel without editing a shared table. This module only
 * keeps the URL <-> slug translation and the app-level strings.
 *
 * The product name/subtitle live in `src/lib/edition.ts` and are re-exported
 * here so existing imports keep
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

/**
 * `v1.1.1` — the `version` field of `package.json`, injected at build time by
 * `vite.config.ts` (`define.__APP_VERSION__`) and declared in
 * `src/vite-env.d.ts`. Bumping `package.json` is enough to move every surface
 * that shows the version; the fallback only appears outside a Vite build.
 */
export const APP_VERSION: string =
  typeof __APP_VERSION__ === "string" && __APP_VERSION__
    ? `v${__APP_VERSION__}`
    : "v—";
