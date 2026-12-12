/**
 * Device-pixel snapping — the "no blur" invariant of this desktop build.
 *
 * Hard rule (user requirement, see VERIFICATION.md): text must be rasterised at
 * an *integer number of device pixels*. A font size that lands on a fractional
 * device pixel (14px x 1.25 = 17.5, 0.875rem x 1.28 = 17.92) is painted from a
 * scaled outline and every glyph edge picks up extra antialiasing — the "soft"
 * look this rewrite exists to remove.
 *
 * `deviceFactor` is the number of device pixels one CSS pixel occupies *after*
 * both the UI zoom and the device pixel ratio are applied, i.e. the same number
 * Chromium uses to rasterise the page. Snapping a logical length onto that grid
 * guarantees `snap(x) * deviceFactor` is an integer.
 */

/**
 * The type scale in CSS px at 100 % text size. Every one of these is turned
 * into a `--fs-*` custom property by <ScaledRoot>, snapped to the device grid,
 * and used by the Tailwind `--text-*` tokens so no utility can reintroduce a
 * fractional size.
 */
export const FONT_BASE_PX = {
  "2xs": 11,
  xs: 12,
  sm: 14,
  md: 16,
  lg: 18,
  xl: 20,
  "2xl": 24,
  "3xl": 28,
} as const;

export type FontToken = keyof typeof FONT_BASE_PX;

export const FONT_TOKENS = Object.keys(FONT_BASE_PX) as FontToken[];

/** Device pixels per CSS pixel, given the applied zoom and the reported DPR. */
export function deviceFactorOf(zoom: number, dpr: number): number {
  const factor = zoom * (Number.isFinite(dpr) && dpr > 0 ? dpr : 1);
  return Number.isFinite(factor) && factor > 0 ? factor : 1;
}

/**
 * Rounds a logical length onto the device pixel grid.
 *
 * `snap(0.875 * 16, 1.25) = 14.4` CSS px — which is exactly 18 device pixels,
 * whereas the unsnapped 14 px would be 17.5 device pixels.
 */
export function snap(logical: number, deviceFactor: number): number {
  const factor = deviceFactor > 0 ? deviceFactor : 1;
  return Math.max(1, Math.round(logical * factor)) / factor;
}

/** Trims float noise (`11.200000000000001`) before it reaches a CSS string. */
function round4(value: number): number {
  return Number(value.toFixed(4));
}

/**
 * The CSS custom properties published on `:root` by <ScaledRoot>.
 *
 * - `--fs-*`      text sizes, snapped to whole device pixels
 * - `--hairline`  a 1-device-pixel line, snapped the same way
 * - `--device-factor` / `--ui-zoom` the numbers the values were derived from
 */
export function crispVariables({
  zoom,
  dpr,
  textScale,
}: {
  zoom: number;
  dpr: number;
  /** The ONE text multiplier: `fontScale × (follow ? systemTextScale : 1)`. */
  textScale: number;
}): Record<string, string> {
  const deviceFactor = deviceFactorOf(zoom, dpr);
  const out: Record<string, string> = {
    "--ui-zoom": String(round4(zoom)),
    "--device-factor": String(round4(deviceFactor)),
    "--hairline": `${round4(snap(1, deviceFactor))}px`,
  };

  for (const token of FONT_TOKENS) {
    const px = snap(FONT_BASE_PX[token] * textScale, deviceFactor);
    out[`--fs-${token}`] = `${round4(px)}px`;
  }

  return out;
}

export function applyCrispVariables(vars: Record<string, string>): void {
  const root = document.documentElement;
  for (const [name, value] of Object.entries(vars)) {
    root.style.setProperty(name, value);
  }
}
