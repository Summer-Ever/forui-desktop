import * as React from "react";

import { findPage, type PageApp } from "@/lib/page-meta";

export interface AppExpansionController {
  expanded: PageApp[];
  isExpanded: (app: PageApp) => boolean;
  toggle: (app: PageApp) => void;
  expand: (app: PageApp) => void;
  collapse: (app: PageApp) => void;
}

/**
 * Expansion state for the application rows of the sidebar.
 *
 * The app that owns the current route opens automatically, so a deep link
 * (`#/tunneldeck/logs`) shows its parent in the tree; the user can still
 * collapse it afterwards without the effect fighting back (it only reacts to
 * route changes).
 */
export function useAppExpansion(route: string): AppExpansionController {
  const [expanded, setExpanded] = React.useState<PageApp[]>([]);

  React.useEffect(() => {
    const page = findPage(route);
    const app = page?.app ?? (page?.parent ? findPage(page.parent)?.app : undefined);
    if (!app) return;
    setExpanded((previous) =>
      previous.includes(app) ? previous : [...previous, app],
    );
  }, [route]);

  const isExpanded = React.useCallback(
    (app: PageApp) => expanded.includes(app),
    [expanded],
  );

  const expand = React.useCallback((app: PageApp) => {
    setExpanded((previous) =>
      previous.includes(app) ? previous : [...previous, app],
    );
  }, []);

  const collapse = React.useCallback((app: PageApp) => {
    setExpanded((previous) => previous.filter((item) => item !== app));
  }, []);

  const toggle = React.useCallback((app: PageApp) => {
    setExpanded((previous) =>
      previous.includes(app)
        ? previous.filter((item) => item !== app)
        : [...previous, app],
    );
  }, []);

  return { expanded, isExpanded, toggle, expand, collapse };
}
