import type { PageModule } from "./page-meta";

/**
 * Page modules for the Tenon 榫卯 app.
 *
 * Every `src/pages/*-page.tsx` that exports `route` is registered eagerly.
 * The standalone imposition app lives in its own repository now, so there is
 * no second page glob or edition-specific alias.
 */
const modules = import.meta.glob("/src/pages/*-page.tsx", {
  eager: true,
}) as Record<string, PageModule>;

export default modules;
