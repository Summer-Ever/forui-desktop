import * as React from "react";

import { PageOverlay, OverlayDirtyProvider } from "@/components/page-overlay";
import type { SettingsFocusKey } from "@/components/command-palette";
import type { AppRoute } from "@/lib/navigation";
import { findPage, PAGES, type RegisteredPage } from "@/lib/page-meta";

/**
 * Renders the registry page for the current route.
 *
 * Application sub-pages keep their parent mounted underneath and open inside a
 * page overlay. The parent is rendered from the same fragment on every route we
 * visit inside an application, so the page under the overlay keeps its scroll
 * position and any selection state.
 */
export function PageOutlet({
  route,
  settingsFocus,
  onNavigate,
}: {
  route: AppRoute;
  settingsFocus: { key: SettingsFocusKey; nonce: number } | null;
  onNavigate: (route: AppRoute) => void;
}) {
  const page = findPage(route) ?? PAGES[0];
  const parent = page?.parent ? findPage(page.parent) : null;
  const overlayPath = parent ? page.path : null;

  // Sub-pages report unsaved input through the overlay dirty channel so the
  // backdrop/Esc close can ask for confirmation instead of dropping it.
  const [dirty, setDirty] = React.useState(false);
  React.useEffect(() => setDirty(false), [overlayPath]);
  const markDirty = React.useCallback((value: boolean) => setDirty(value), []);

  if (!page) return null;

  const renderPage = (target: RegisteredPage) => {
    // The registry is deliberately prop-agnostic, so the shell widens the
    // component type once and passes page-specific props by route.
    const Page = target.component as React.ComponentType<
      Record<string, unknown>
    >;
    if (target.path === "/overview") {
      return <Page onNavigateToWorkspace={() => onNavigate("/workspace")} />;
    }
    if (target.path === "/settings") {
      return <Page focus={settingsFocus} />;
    }
    return <Page />;
  };

  if (!parent || !overlayPath) return <>{renderPage(page)}</>;

  return (
    <>
      {renderPage(parent)}
      <PageOverlay
        open
        parentPath={parent.path}
        title={page.title}
        size={page.overlaySize ?? "lg"}
        dirty={dirty}
      >
        <OverlayDirtyProvider value={markDirty}>
          {renderPage(page)}
        </OverlayDirtyProvider>
      </PageOverlay>
    </>
  );
}
