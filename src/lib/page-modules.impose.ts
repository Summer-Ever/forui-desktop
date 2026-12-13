import type { PageModule } from "./page-meta";

/**
 * Page modules for the Tenon Impose 拼版 build: the four imposition pages plus the
 * two shared shell pages (settings / about). Every suite app and demo page is
 * left out of the glob, so its code and copy never reach `dist-impose/`.
 *
 * `vite.config.ts` aliases `@/lib/page-modules` to this file when
 * `VITE_EDITION=impose`.
 */
const modules = import.meta.glob(
  [
    "/src/pages/impose-*-page.tsx",
    "/src/pages/settings-page.tsx",
    "/src/pages/about-page.tsx",
  ],
  { eager: true },
) as Record<string, PageModule>;

export default modules;
