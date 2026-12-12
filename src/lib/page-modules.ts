import type { PageModule } from "./page-meta";

/**
 * Page modules for the Forui Desktop (suite) build.
 *
 * The impose pages live in the same folder but belong to the standalone
 * Forui Impose application. They are excluded from the glob (not merely
 * filtered at runtime) so their code never reaches `dist/`; the impose build
 * swaps this module for `page-modules.impose.ts` through a Vite alias.
 */
const modules = import.meta.glob(
  ["/src/pages/*-page.tsx", "!/src/pages/impose-*-page.tsx"],
  { eager: true },
) as Record<string, PageModule>;

export default modules;
