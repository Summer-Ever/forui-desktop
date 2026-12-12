import * as React from "react";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { Copy, Minus, Square, X } from "lucide-react";

import { isTauriHost } from "@/lib/tauri-host";
import { cn } from "@/lib/utils";

/**
 * Re-exported for the shell components that historically imported the probe
 * from here; the implementation lives in `@/lib/tauri-host`.
 */
export { isTauriHost };

/**
 * Floating window buttons (minimise / maximise / close) for the frameless
 * window.
 *
 * They deliberately do **not** occupy a strip of their own: the component is
 * `fixed` in the top-right corner and overlays the first content row, so the
 * page header *is* the first line of the window — no title-bar band, no
 * background, no separator. The glyphs are thin and muted until hovered, which
 * is what makes them read as part of the content instead of as a bar.
 *
 * Dragging the window is handled by `data-tauri-drag-region` on the content
 * that sits under the top edge (the sidebar product block and each page
 * header), because Tauri only starts a drag when the mousedown target itself
 * carries the attribute.
 *
 * The native title bar is removed through `decorations: false` in
 * `src-tauri/tauri.conf.json`; the window `title` is kept there because the
 * taskbar and Alt+Tab still need it.
 */
export function WindowControls() {
  const [maximized, setMaximized] = React.useState(false);

  React.useEffect(() => {
    if (!isTauriHost()) return;
    const appWindow = getCurrentWindow();
    let disposed = false;
    let unlisten: (() => void) | undefined;

    const sync = () => {
      void appWindow
        .isMaximized()
        .then((value) => {
          if (!disposed) setMaximized(value);
        })
        .catch(() => {
          /* window may be closing */
        });
    };

    sync();
    void appWindow
      .onResized(sync)
      .then((fn) => {
        if (disposed) fn();
        else unlisten = fn;
      })
      .catch(() => {
        /* not available outside the host */
      });

    return () => {
      disposed = true;
      unlisten?.();
    };
  }, []);

  const call = (action: (win: ReturnType<typeof getCurrentWindow>) => Promise<unknown>) => () => {
    if (!isTauriHost()) return;
    void action(getCurrentWindow()).catch(() => {
      /* denied or closing — the button simply does nothing */
    });
  };

  return (
    <div
      data-window-controls
      // `pointer-events-none` keeps the transparent margin around the glyphs
      // from stealing the header's drag area; only the buttons themselves are
      // clickable.
      className="pointer-events-none fixed right-0 top-0 z-50 flex items-center gap-0.5 pr-1 pt-1"
    >
      <WindowButton label="最小化" onClick={call((win) => win.minimize())}>
        <Minus className="size-3" strokeWidth={1.6} />
      </WindowButton>
      <WindowButton
        label={maximized ? "向下还原" : "最大化"}
        onClick={call((win) => win.toggleMaximize())}
      >
        {maximized ? (
          <Copy className="size-3" strokeWidth={1.6} />
        ) : (
          <Square className="size-3" strokeWidth={1.6} />
        )}
      </WindowButton>
      <WindowButton label="关闭" danger onClick={call((win) => win.close())}>
        <X className="size-3" strokeWidth={1.6} />
      </WindowButton>
    </div>
  );
}

interface WindowButtonProps {
  label: string;
  onClick: () => void;
  danger?: boolean;
  children: React.ReactNode;
}

function WindowButton({ label, onClick, danger, children }: WindowButtonProps) {
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      onClick={onClick}
      className={cn(
        "pointer-events-auto flex h-7 w-8 items-center justify-center rounded-[4px] text-muted-foreground/80 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/50 focus-visible:ring-inset",
        danger
          ? "hover:bg-[#e81123] hover:text-white"
          : "hover:bg-black/5 hover:text-foreground dark:hover:bg-white/10",
      )}
    >
      {children}
    </button>
  );
}
