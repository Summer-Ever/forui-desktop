import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
  type ReactElement,
  type ReactNode,
} from "react";
import { createPortal } from "react-dom";
import { AlertTriangle, X } from "lucide-react";
import { cn } from "@/lib/utils";
import { hashForRoute } from "@/lib/navigation";
import { useDisplayMetrics } from "@/lib/display";

/**
 * Floating page layer used by every application sub-page (requirements 5 & 6).
 *
 * The parent page keeps rendering underneath; the child page is mounted inside
 * this panel on top of a dimmed backdrop. Clicking the backdrop (or pressing
 * Escape) returns to the parent route; the panel itself never lets the click
 * through to the page below.
 *
 * Because some sub-pages hold unsaved input (asset import selection, tunnel
 * form, library settings), the overlay refuses to close silently while `dirty`
 * is set and shows a small in-place confirmation instead (`window.confirm` is
 * never used). `disableBackdropClose` keeps pages that must not be dismissed
 * accidentally; `confirmBackdropClose` asks before a dismiss.
 */
/**
 * Size tier of the panel. Sub-pages with little content (the AssetVault
 * dialogs) read better at `md`; dense work surfaces (logs, tunnel forms) keep
 * the full `lg` width. Caps are authored in *visual* CSS pixels and shrunk to
 * the window below.
 */
export type OverlaySize = "sm" | "md" | "lg";

export const OVERLAY_SIZES: Record<OverlaySize, { width: number; height: number }> = {
  sm: { width: 560, height: 640 },
  md: { width: 720, height: 720 },
  lg: { width: 968, height: 800 },
};

export interface PageOverlayProps {
  open: boolean;
  title: string;
  /** Route the overlay returns to when it closes. */
  parentPath: string;
  /** Controlled close; defaults to navigating back to `parentPath`. */
  onClose?: () => void;
  /** Unsaved changes: closing first asks for confirmation. */
  dirty?: boolean;
  confirmText?: string;
  /** Backdrop clicks never close the panel (Esc / × still do). */
  disableBackdropClose?: boolean;
  /** Backdrop clicks ask before closing (same dialog as `dirty`). */
  confirmBackdropClose?: boolean;
  /** Size tier of the panel; defaults to `lg`. */
  size?: OverlaySize;
  /** Panel width cap in visual CSS pixels; overrides the `size` preset. */
  maxWidth?: number;
  /** Panel height cap in visual CSS pixels; overrides the `size` preset. */
  maxHeight?: number;
  children: ReactNode;
}

type DirtySetter = (dirty: boolean) => void;

const OverlayDirtyContext = createContext<DirtySetter | null>(null);

/**
 * Lets the page *inside* an overlay tell the overlay it has unsaved input.
 * The shell provides the setter around the overlay children (see
 * `src/components/page-outlet.tsx`); pages outside an overlay simply no-op.
 */
export const OverlayDirtyProvider = OverlayDirtyContext.Provider;

export function useOverlayDirty(dirty: boolean): void {
  const setDirty = useContext(OverlayDirtyContext);
  useEffect(() => {
    if (!setDirty) return;
    setDirty(dirty);
    return () => setDirty(false);
  }, [dirty, setDirty]);
}

/** Which layer a page renders in: the shell base page or an overlay panel. */
export type OverlayLayer = "base" | "overlay";

const OverlayLayerContext = createContext<OverlayLayer>("base");

/** `"overlay"` for pages rendered inside a `PageOverlay`, `"base"` otherwise. */
export function useOverlayLayer(): OverlayLayer {
  return useContext(OverlayLayerContext);
}

let openOverlayCount = 0;

/**
 * True while at least one page overlay is mounted. The base page keeps
 * rendering below the panel, so window-level channels (host drag & drop) must
 * only reach the overlay while it is open — see `useHostDrop`.
 */
export function hasOpenOverlay(): boolean {
  return openOverlayCount > 0;
}

export function PageOverlay({
  open,
  title,
  parentPath,
  onClose,
  dirty = false,
  confirmText = "放弃未保存的更改并返回？",
  disableBackdropClose = false,
  confirmBackdropClose = false,
  size = "lg",
  maxWidth,
  maxHeight,
  children,
}: PageOverlayProps): ReactElement | null {
  const [confirming, setConfirming] = useState(false);
  const panelRef = useRef<HTMLDivElement>(null);
  const display = useDisplayMetrics();

  // A fresh open (or a new parent) never inherits a pending confirmation.
  useEffect(() => {
    if (open) setConfirming(false);
  }, [open, parentPath]);

  // While the overlay is up, the page behind it must not scroll.
  useEffect(() => {
    if (!open) return;
    const previous = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.body.style.overflow = previous;
    };
  }, [open]);

  // Lets window-level channels (host drag & drop) know an overlay owns them.
  useEffect(() => {
    if (!open) return;
    openOverlayCount += 1;
    return () => {
      openOverlayCount -= 1;
    };
  }, [open]);

  const finishClose = useCallback(() => {
    setConfirming(false);
    if (onClose) {
      onClose();
      return;
    }
    window.location.hash = hashForRoute(parentPath);
  }, [onClose, parentPath]);

  /** Closes immediately when safe, otherwise raises the confirmation dialog. */
  const requestClose = useCallback(() => {
    if (dirty || confirmBackdropClose) {
      setConfirming(true);
      return;
    }
    finishClose();
  }, [confirmBackdropClose, dirty, finishClose]);

  const handleBackdrop = useCallback(() => {
    if (disableBackdropClose) return;
    requestClose();
  }, [disableBackdropClose, requestClose]);

  useEffect(() => {
    if (!open) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      event.preventDefault();
      if (confirming) setConfirming(false);
      else requestClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [confirming, open, requestClose]);

  if (!open) return null;

  // The shell renders at `zoom: scale` inside a root sized `viewport / scale`;
  // a `fixed inset-0` layer inside that subtree therefore spans the whole
  // window in *layout* pixels, and every px set here is multiplied by `scale`
  // on screen. Gutter and caps are authored in visual pixels, so the final
  // panel size is converted back to layout pixels.
  const scale = display.scale > 0 ? display.scale : 1;
  const viewWidth = display.layoutWidth * scale;
  const viewHeight = display.layoutHeight * scale;
  const preset = OVERLAY_SIZES[size];
  const widthCap = maxWidth ?? preset.width;
  const heightCap = maxHeight ?? preset.height;
  const panelWidth = Math.max(240, Math.min(viewWidth - 24, widthCap, viewWidth * 0.94) / scale);
  const panelHeight = Math.max(240, Math.min(viewHeight - 24, heightCap, viewHeight * 0.9) / scale);

  // Portalled outside `main` (which clips and animates): inside the shell the
  // panel would be clipped to the content column and offset by route motion.
  const host =
    document.getElementById("page-overlay-host") ?? document.body;

  return createPortal(
    <div
      className="fixed inset-0 z-50 bg-black/45"
      data-page-overlay
      data-overlay-parent={parentPath}
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) handleBackdrop();
      }}
      onWheel={() => {
        // Keep wheel events inside the panel from reaching the page below.
      }}
    >
      <div className="pointer-events-none flex h-full items-center justify-center">
        <div
          ref={panelRef}
          role="dialog"
          aria-modal="true"
          aria-label={title}
          data-overlay-panel
          data-overlay-size={size}
          className={cn(
            "pointer-events-auto relative flex flex-col overflow-hidden rounded-2xl border border-border bg-background text-foreground",
            "shadow-2xl",
          )}
          style={{
            width: `${panelWidth}px`,
            height: `${panelHeight}px`,
          }}
          onMouseDown={(event) => event.stopPropagation()}
          onWheel={(event) => event.stopPropagation()}
        >
          <div className="flex h-full min-h-0 flex-col overflow-y-auto">
            <OverlayLayerContext.Provider value="overlay">{children}</OverlayLayerContext.Provider>
          </div>

          <div className="pointer-events-none absolute right-3 top-3 z-10">
            <button
              type="button"
              aria-label={`关闭${title}`}
              data-overlay-close
              onClick={requestClose}
              className="pointer-events-auto inline-flex size-8 items-center justify-center rounded-md bg-background/80 text-muted-foreground shadow-sm ring-1 ring-border backdrop-blur transition-colors hover:bg-accent hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              <X className="size-4" />
            </button>
          </div>

          {confirming ? (
            <div
              className="absolute inset-0 z-20 flex items-center justify-center bg-foreground/25 px-4"
              data-overlay-confirm
              role="alertdialog"
              aria-modal="true"
              aria-labelledby="page-overlay-confirm-title"
              aria-describedby="page-overlay-confirm-body"
            >
              <div className="w-full max-w-[420px] rounded-xl border bg-popover p-5 text-popover-foreground shadow-2xl">
                <div className="flex items-start gap-3">
                  <AlertTriangle className="mt-0.5 size-5 shrink-0 text-amber-500" />
                  <div className="space-y-1">
                    <h2 id="page-overlay-confirm-title" className="text-sm font-semibold">
                      返回上一页
                    </h2>
                    <p id="page-overlay-confirm-body" className="text-sm text-muted-foreground">
                      {confirmText}
                    </p>
                  </div>
                </div>
                <div className="mt-5 flex justify-end gap-2">
                  <button
                    type="button"
                    data-overlay-confirm-cancel
                    onClick={() => setConfirming(false)}
                    className="inline-flex h-8 items-center rounded-md border bg-background px-3 text-sm font-medium transition-colors hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                  >
                    取消
                  </button>
                  <button
                    type="button"
                    data-overlay-confirm-accept
                    onClick={finishClose}
                    className="inline-flex h-8 items-center rounded-md bg-primary px-3 text-sm font-medium text-primary-foreground transition-colors hover:bg-primary/90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                  >
                    放弃并返回
                  </button>
                </div>
              </div>
            </div>
          ) : null}
        </div>
      </div>
    </div>,
    host,
  );
}
