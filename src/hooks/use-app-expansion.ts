import * as React from "react";

import { findPage, type PageApp } from "@/lib/page-meta";

/**
 * The application a route belongs to.
 *
 * Sub-pages carry both `app` and `parent`; a page that only knows its parent
 * falls back to the parent's app. Top-level pages (`/overview`, `/settings` …)
 * belong to no application.
 */
export function appForRoute(route: string): PageApp | null {
  const page = findPage(route);
  if (!page) return null;
  if (page.app) return page.app;
  return page.parent ? (findPage(page.parent)?.app ?? null) : null;
}

export interface AppExpansionController {
  /** The single expanded application row; `null` means every list is closed. */
  expandedApp: PageApp | null;
  isExpanded: (app: PageApp) => boolean;
  /** Disclosure chevron: opens/closes without navigating. */
  toggle: (app: PageApp) => void;
  /** Navigate-time expansion: a row click opens the app it is entering. */
  expand: (app: PageApp) => void;
  collapse: (app: PageApp) => void;
}

/**
 * Accordion state for the application rows of the sidebar.
 *
 * The route owns the expansion: whichever application the current page lives
 * in is the one open row, and only that one. Leaving the app — for another
 * application or for a top-level page such as 概览 — closes the previous row by
 * derivation, so expansions never pile up the way they did while this hook
 * accumulated them in an array.
 *
 * A chevron click may still diverge from the route (peek open, manual
 * collapse). That choice is scoped to the route it was made on and is dropped
 * as soon as the route changes; nothing is persisted, so a reload or a deep
 * link is described by the route alone.
 */
export function useAppExpansion(route: string): AppExpansionController {
  const [manual, setManual] = React.useState<{ app: PageApp | null } | null>(
    null,
  );
  const [manualRoute, setManualRoute] = React.useState(route);

  // Adjusting state during render (React's documented pattern) instead of in an
  // effect: a manual choice must not survive a route change for even one
  // commit, and it must not resurrect when the user navigates back later.
  if (manualRoute !== route) {
    setManualRoute(route);
    setManual(null);
  }

  const expandedApp = manual ? manual.app : appForRoute(route);

  const isExpanded = React.useCallback(
    (app: PageApp) => expandedApp === app,
    [expandedApp],
  );

  const expand = React.useCallback((app: PageApp) => {
    setManual({ app });
  }, []);

  const collapse = React.useCallback(
    (app: PageApp) => {
      setManual((previous) => (expandedApp === app ? { app: null } : previous));
    },
    [expandedApp],
  );

  const toggle = React.useCallback(
    (app: PageApp) => {
      setManual({ app: expandedApp === app ? null : app });
    },
    [expandedApp],
  );

  return { expandedApp, isExpanded, toggle, expand, collapse };
}
