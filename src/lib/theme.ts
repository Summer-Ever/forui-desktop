/**
 * Dark-appearance luminance ramp.
 *
 * The reference build shipped a single, very dark palette. Users asked for a
 * "how dark is dark" control, so the dark theme is generated from one number:
 * 0 = deepest, 100 = lightest dark. Everything is computed here as plain
 * `oklch()` strings — never `calc()` inside `oklch()`, which is not reliable in
 * WebView2 — and written as inline custom properties on <html>.
 */
import type { Accent } from "@/lib/preferences";

export const DARK_LEVEL_MIN = 0;
export const DARK_LEVEL_MAX = 100;
export const DARK_LEVEL_DEFAULT = 50;

/** Neutral accent (no `html[data-accent]` override) keeps the zinc hue. */
const NEUTRAL_HUE = 286;

/**
 * Token overrides owned by the ramp. They are removed again in light mode so
 * the static `:root` values win untouched.
 */
export const DARK_LEVEL_VARS = [
  "--background",
  "--card",
  "--popover",
  "--chrome",
  "--sidebar",
  "--secondary",
  "--muted",
  "--accent",
  "--input",
  "--border",
  "--foreground",
  "--card-foreground",
  "--popover-foreground",
  "--muted-foreground",
  "--secondary-foreground",
] as const;

/** Per-accent hue and chroma for the hover surface (`--accent`). */
const ACCENT_SURFACE: Record<Accent, { hue: number; chroma: number }> = {
  neutral: { hue: NEUTRAL_HUE, chroma: 0.006 },
  blue: { hue: 255, chroma: 0.028 },
  teal: { hue: 195, chroma: 0.022 },
  green: { hue: 152, chroma: 0.025 },
  violet: { hue: 296, chroma: 0.028 },
  rose: { hue: 16, chroma: 0.028 },
  orange: { hue: 45, chroma: 0.026 },
};

const round3 = (value: number) => Math.round(value * 1000) / 1000;

/**
 * Pure derivation: `level` (0–100) -> CSS custom properties for the dark theme.
 * Layers step up from `--background` by fixed lightness deltas so the surface
 * hierarchy survives at every stop of the ramp.
 */
export function darkTokens(
  level: number,
  accent: Accent = "neutral",
): Record<string, string> {
  const clamped = Math.min(DARK_LEVEL_MAX, Math.max(DARK_LEVEL_MIN, level));
  const base = round3(0.16 + (clamped / DARK_LEVEL_MAX) * 0.14);
  const surface = ACCENT_SURFACE[accent] ?? ACCENT_SURFACE.neutral;

  const tone = (delta: number, chroma = 0.006) =>
    `oklch(${round3(base + delta)} ${chroma} 286)`;

  const fixed = (lightness: number, chroma: number) =>
    `oklch(${lightness} ${chroma} 286)`;

  return {
    "--background": `oklch(${base} 0.006 286)`,
    "--card": tone(0.018),
    "--popover": tone(0.018),
    "--chrome": tone(0.04),
    "--sidebar": tone(0.04),
    "--secondary": tone(0.045),
    "--muted": tone(0.035),
    "--accent": `oklch(${round3(base + 0.05)} ${surface.chroma} ${surface.hue})`,
    "--input": tone(0.06, 0.008),
    "--border": tone(0.075, 0.008),
    "--foreground": fixed(0.985, 0.002),
    "--card-foreground": fixed(0.985, 0.002),
    "--popover-foreground": fixed(0.985, 0.002),
    "--muted-foreground": fixed(0.72, 0.012),
    "--secondary-foreground": fixed(0.93, 0.004),
  };
}

/** Write the ramp on <html>; inline values beat the static `.dark` block. */
export function applyDarkLevel(level: number, accent: Accent = "neutral"): void {
  const root = document.documentElement;
  const tokens = darkTokens(level, accent);
  for (const [name, value] of Object.entries(tokens)) {
    root.style.setProperty(name, value);
  }
}

/** Drop every ramp override so the light palette is pristine again. */
export function clearDarkLevel(): void {
  const root = document.documentElement;
  for (const name of DARK_LEVEL_VARS) root.style.removeProperty(name);
}
