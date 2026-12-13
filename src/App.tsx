import * as React from "react";
import { getCurrentWindow } from "@tauri-apps/api/window";

import { AppShell } from "@/components/app-shell";
import { ErrorBoundary } from "@/components/error-boundary";
import { ResizeEdges } from "@/components/resize-edges";
import { Toaster } from "@/components/ui/sonner";
import { TooltipProvider } from "@/components/ui/tooltip";
import {
  applyCrispVariables,
  crispVariables,
  deviceFactorOf,
} from "@/lib/crisp";
import { DisplayMetricsProvider, type DisplayMetrics } from "@/lib/display";
import { APP_TITLE } from "@/lib/navigation";
import { log } from "@/lib/logs";
import { findPage } from "@/lib/page-meta";
import {
  PreferencesProvider,
  UI_SCALE_BASELINE,
  usePreferences,
} from "@/lib/preferences";

/**
 * WebView2 hands Chromium a device pixel ratio that already includes the
 * Windows *text size* setting: on this machine the DPI scale is 1.25 and the
 * accessibility text size is 150 %, so `window.devicePixelRatio` reports 1.875
 * and one CSS pixel ends up 1.5x larger than one DIP. Left alone the whole
 * desktop layout inflates (a 1280x720 window only exposes an 854x481 CSS
 * viewport) and every overlay looks "full screen".
 *
 * Tauri reports the real DPI scale (1.25) through `scaleFactor()`, so the ratio
 * between the two recovers the OS text scale (1.5) and lets the UI be laid out
 * in DIPs again.
 */
function useHostTextScale() {
  const [nativeScale, setNativeScale] = React.useState<number | null>(null);
  const [pixelRatio, setPixelRatio] = React.useState<number>(() =>
    typeof window === "undefined" ? 1 : window.devicePixelRatio || 1,
  );

  React.useEffect(() => {
    let cancelled = false;

    const readNativeScale = async () => {
      try {
        const value = await getCurrentWindow().scaleFactor();
        if (!cancelled && Number.isFinite(value) && value > 0) {
          setNativeScale(value);
        }
      } catch {
        /* not hosted by Tauri (plain `vite` preview) — keep the CSS default */
      }
    };

    const onResize = () => {
      setPixelRatio(window.devicePixelRatio || 1);
      void readNativeScale();
    };

    void readNativeScale();
    window.addEventListener("resize", onResize);
    return () => {
      cancelled = true;
      window.removeEventListener("resize", onResize);
    };
  }, []);

  const systemTextScale =
    nativeScale !== null && nativeScale > 0 ? pixelRatio / nativeScale : 1;

  return { systemTextScale, pixelRatio, nativeScale };
}

/**
 * Applies the "界面缩放" preference with CSS `zoom`.
 *
 * `zoom` (unlike `transform: scale`) makes Chromium re-rasterise the whole
 * subtree at the final size, so glyphs and 1px borders stay sharp at any
 * scale — the direct fix for the blurry look of the Flutter build.
 *
 * The root is sized in *unzoomed* coordinate space (`viewport / scale`) and
 * given explicit px dimensions, because percentages and viewport units inside
 * a zoomed box resolve inconsistently while plain px lengths always multiply
 * by the zoom factor.
 */
function ScaledRoot({ children }: { children: React.ReactNode }) {
  const { prefs } = usePreferences();
  const { systemTextScale, pixelRatio, nativeScale } = useHostTextScale();
  const [viewport, setViewport] = React.useState({
    width: typeof window === "undefined" ? 1280 : window.innerWidth,
    height: typeof window === "undefined" ? 720 : window.innerHeight,
  });

  React.useEffect(() => {
    const onResize = () =>
      setViewport({ width: window.innerWidth, height: window.innerHeight });
    window.addEventListener("resize", onResize);
    return () => window.removeEventListener("resize", onResize);
  }, []);

  // Dividing by the WebView2 text-scale inflation puts the layout back into
  // DIPs; the user's own UI scale is applied on top of it, relative to the
  // 109 % design baseline (see UI_SCALE_BASELINE in lib/preferences).
  const scale = (prefs.uiScale * UI_SCALE_BASELINE) / systemTextScale;
  const width = viewport.width / scale;
  const height = viewport.height / scale;
  const deviceFactor = deviceFactorOf(scale, pixelRatio);

  const metrics = React.useMemo<DisplayMetrics>(
    () => ({
      layoutWidth: width,
      layoutHeight: height,
      scale,
      textScale: systemTextScale,
      deviceFactor,
      dpr: pixelRatio,
    }),
    [width, height, scale, systemTextScale, deviceFactor, pixelRatio],
  );

  // Text sizes are published as `--fs-*` custom properties snapped to whole
  // device pixels; the root font-size stays at exactly 16px so no `rem` product
  // can ever land between two device pixels (see src/lib/crisp.ts).
  React.useLayoutEffect(() => {
    const root = document.documentElement;
    root.style.setProperty("--ui-scale", String(scale));
    root.style.setProperty("--system-text-scale", String(systemTextScale));
    applyCrispVariables(
      crispVariables({
        zoom: scale,
        dpr: pixelRatio,
        // Exactly one place multiplies by the system text scale: only when the
        // user asked to follow it. The zoom above already divides it out, so it
        // must never appear in both operands.
        textScale:
          prefs.fontScale *
          (prefs.followSystemFontSize ? systemTextScale : 1),
      }),
    );

    // Visible to the CDP probe (tools/real-shot.mjs) so the numbers behind the
    // snapped sizes can be read from the live window instead of guessed.
    (window as Window & { __crisp?: unknown }).__crisp = {
      pixelRatio,
      nativeScale,
      systemTextScale,
      zoom: scale,
      deviceFactor,
      fontScale: prefs.fontScale,
      followSystemFontSize: prefs.followSystemFontSize,
    };
  }, [
    scale,
    systemTextScale,
    pixelRatio,
    nativeScale,
    prefs.fontScale,
    prefs.followSystemFontSize,
  ]);

  return (
    <div
      className="ui-scale-root"
      style={{ zoom: scale, width, height } as React.CSSProperties}
    >
      <DisplayMetricsProvider value={metrics}>
        {children}
        {/* Portal host for page overlays. It sits inside the zoomed subtree and
            inside the metrics provider, so a `fixed inset-0` layer covers the
            whole window in the shell's own coordinate space and still reads
            the crisp type scale (see src/components/page-overlay.tsx). */}
        <div id="page-overlay-host" />
      </DisplayMetricsProvider>
    </div>
  );
}

function ToastHost() {
  const { dark } = usePreferences();
  return (
    <Toaster
      theme={dark ? "dark" : "light"}
      position="bottom-right"
      offset={24}
    />
  );
}

let bootLogged = false;

/**
 * Keeps the native window title in sync with the registered page, so a newly
 * added page names the window without editing this file.
 */
function useDocumentTitle() {
  React.useEffect(() => {
    const sync = () => {
      const slug = window.location.hash.replace(/^#/, "").replace(/\/+$/, "");
      const page = findPage(slug.toLowerCase());
      document.title = page ? `${APP_TITLE} · ${page.title}` : APP_TITLE;
    };
    sync();
    window.addEventListener("hashchange", sync);
    return () => window.removeEventListener("hashchange", sync);
  }, []);
}

export default function App() {
  useDocumentTitle();
  // One boot entry: proves the log pipeline is alive before any interaction,
  // and gives the 诊断 page a first row to render. The module-level guard keeps
  // React StrictMode's double-mount from logging the same start twice.
  React.useEffect(() => {
    if (bootLogged) return;
    bootLogged = true;
    log(
      "info",
      "应用",
      `启动 · ${navigator.userAgent.includes("Edg/") ? "WebView2" : "浏览器预览"}`,
    );
  }, []);

  return (
    <PreferencesProvider>
      <TooltipProvider delayDuration={250}>
        <ScaledRoot>
          {/* Shell-level boundary: if the shell itself throws, show an inline
              panel with a retry instead of leaving the window pure white. */}
          <ErrorBoundary>
            <AppShell />
          </ErrorBoundary>
          <ToastHost />
        </ScaledRoot>
        <ResizeEdges />
      </TooltipProvider>
    </PreferencesProvider>
  );
}
