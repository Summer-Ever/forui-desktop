import * as React from "react";

/**
 * Layout metrics of the desktop surface, measured in *unzoomed* CSS pixels.
 *
 * `layoutWidth` is what the shell should branch on (sidebar drawer vs. pinned
 * column, responsive grids): it is the viewport divided by the applied UI
 * scale, so a 140 % UI scale does not make the app think the window is wider
 * than it really is.
 */
export interface DisplayMetrics {
  layoutWidth: number;
  layoutHeight: number;
  /** Applied CSS `zoom` (user UI scale divided by the OS text scale). */
  scale: number;
  /** OS text-scale inflation detected from `devicePixelRatio` (1 = none). */
  textScale: number;
  /** Device pixels per CSS pixel after zoom and DPR (`scale * dpr`). */
  deviceFactor: number;
  /** Raw `window.devicePixelRatio` of the webview. */
  dpr: number;
}

const FALLBACK: DisplayMetrics = {
  layoutWidth: 1280,
  layoutHeight: 720,
  scale: 1,
  textScale: 1,
  deviceFactor: 1,
  dpr: 1,
};

const DisplayMetricsContext = React.createContext<DisplayMetrics>(FALLBACK);

export function DisplayMetricsProvider({
  value,
  children,
}: {
  value: DisplayMetrics;
  children: React.ReactNode;
}) {
  return (
    <DisplayMetricsContext.Provider value={value}>
      {children}
    </DisplayMetricsContext.Provider>
  );
}

export function useDisplayMetrics(): DisplayMetrics {
  return React.useContext(DisplayMetricsContext);
}
