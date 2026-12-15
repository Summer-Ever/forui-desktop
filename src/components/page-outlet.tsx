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
/**
 * 子页浮层打开期间派发的挂起事件。父页保持挂载（保留滚动位置与本地状态），
 * 但订阅了轮询的页面/store 需要据此暂停自己的定时器，避免父子两条轮询并行。
 * `detail.suspended === false` 表示浮层已关闭，可以恢复。
 */
export const PARENT_SUSPENDED_EVENT = "page-outlet:parent-suspended";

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

  // 浮层打开期间父页保持挂载，但必须停掉自己的轮询：广播挂起/恢复事件，
  // 并在父页容器上打 data-suspended，供订阅方（store / 页面）判断。
  const parentPath = parent?.path ?? null;
  const suspended = Boolean(parentPath && overlayPath);
  React.useEffect(() => {
    if (!suspended || typeof window === "undefined") return;
    const detail = { parentPath, suspended: true };
    window.dispatchEvent(new CustomEvent(PARENT_SUSPENDED_EVENT, { detail }));
    return () => {
      window.dispatchEvent(
        new CustomEvent(PARENT_SUSPENDED_EVENT, {
          detail: { parentPath, suspended: false },
        }),
      );
    };
  }, [suspended, parentPath]);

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
      {/* 父页保持挂载（滚动位置/本地状态不丢），但标记为挂起并广播事件。 */}
      <div data-suspended="true" data-parent-path={parent.path} className="contents">
        {renderPage(parent)}
      </div>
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
