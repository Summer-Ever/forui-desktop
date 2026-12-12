import * as React from "react";

import {
  applyDarkLevel,
  clearDarkLevel,
  DARK_LEVEL_DEFAULT,
  DARK_LEVEL_MAX,
  DARK_LEVEL_MIN,
} from "@/lib/theme";

/**
 * User-tunable display preferences: text scale, UI scale, theme mode and
 * whether the system text scale is compounded on top of the manual text scale.
 *
 * Mirrors `lib/app/preferences.dart` from the Flutter reference build,
 * including the exact slider ranges.
 */
export const MIN_FONT_SCALE = 0.8;
export const MAX_FONT_SCALE = 1.6;
export const MIN_UI_SCALE = 0.8;
/**
 * 150 % is the top stop of the "界面缩放" ladder (100 / 110 / 125 / 150). The
 * Flutter reference capped at 140 %; the extra stop is required by the
 * crisp-text work, which must be provable at 150 % too. Every stop is safe
 * because font sizes are snapped to whole device pixels, not to the scale.
 */
export const MAX_UI_SCALE = 1.5;

/**
 * The design baseline for the "界面缩放" preference.
 *
 * User decision: the look that used to sit at 109 % of a 96-DPI page is now the
 * new 100 %. The slider therefore stores a *relative* factor and this constant
 * is the only place the absolute multiplier lives:
 *
 *     effectiveZoom = storedUiScale × UI_SCALE_BASELINE / systemTextScale
 *
 * Rendering at the baseline is byte-identical to the previous build at 109 %,
 * so upgrading must not move a single pixel (see the one-shot migration in
 * `loadPreferences`).
 */
export const UI_SCALE_BASELINE = 1.09;

/** The four documented stops of the UI-scale slider (relative to the baseline). */
export const UI_SCALE_PRESETS = [1.0, 1.1, 1.25, 1.5] as const;

const STORAGE_PREFIX = "forui.";

export type Density = "compact" | "desktop" | "relaxed";

export const DENSITY_OPTIONS: { value: Density; label: string }[] = [
  { value: "compact", label: "紧凑 (Compact)" },
  { value: "desktop", label: "标准 (Desktop)" },
  { value: "relaxed", label: "宽松 (Relaxed)" },
];

/** Accent hue for `--primary` / `--ring` / `--sidebar-primary`. */
export type Accent =
  | "neutral"
  | "blue"
  | "teal"
  | "green"
  | "violet"
  | "rose"
  | "orange";

export const ACCENT_OPTIONS: {
  value: Accent;
  label: string;
  /** Resolved `--primary` for this accent (neutral keeps the stripe default). */
  oklch: string;
  /** Dot colour shown in the settings swatch row. */
  swatch: string;
}[] = [
  {
    value: "neutral",
    label: "中性",
    oklch: "oklch(0.21 0.006 285.885)",
    swatch: "oklch(0.55 0.01 286)",
  },
  {
    value: "blue",
    label: "蓝",
    oklch: "oklch(0.55 0.19 255)",
    swatch: "oklch(0.55 0.19 255)",
  },
  {
    value: "teal",
    label: "青",
    oklch: "oklch(0.54 0.12 195)",
    swatch: "oklch(0.54 0.12 195)",
  },
  {
    value: "green",
    label: "绿",
    oklch: "oklch(0.54 0.16 152)",
    swatch: "oklch(0.54 0.16 152)",
  },
  {
    value: "violet",
    label: "紫",
    oklch: "oklch(0.55 0.21 296)",
    swatch: "oklch(0.55 0.21 296)",
  },
  {
    value: "rose",
    label: "玫瑰",
    oklch: "oklch(0.57 0.2 16)",
    swatch: "oklch(0.57 0.2 16)",
  },
  {
    value: "orange",
    label: "橙",
    oklch: "oklch(0.56 0.17 45)",
    swatch: "oklch(0.56 0.17 45)",
  },
];

export const ACCENT_LABELS: Record<Accent, string> = Object.fromEntries(
  ACCENT_OPTIONS.map((option) => [option.value, option.label]),
) as Record<Accent, string>;

/** Interface (body) typeface. Every family is installed locally. */
export type FontUi = "system" | "inter" | "noto";

export const FONT_UI_OPTIONS: { value: FontUi; label: string }[] = [
  { value: "system", label: "系统默认" },
  { value: "inter", label: "Inter" },
  { value: "noto", label: "思源黑体" },
];

/** Heading typeface; `sans` follows the interface font. */
export type FontHeading = "sans" | "serif" | "mono";

export const FONT_HEADING_OPTIONS: { value: FontHeading; label: string }[] = [
  { value: "sans", label: "随界面" },
  { value: "serif", label: "衬线" },
  { value: "mono", label: "等宽" },
];

/** `system` follows the OS / WebView2 `prefers-color-scheme` in real time. */
export type ThemeMode = "system" | "light" | "dark";

export const THEME_MODE_ORDER: ThemeMode[] = ["system", "light", "dark"];

export const THEME_MODE_LABELS: Record<ThemeMode, string> = {
  system: "跟随系统",
  light: "浅色",
  dark: "深色",
};

export interface Preferences {
  fontScale: number;
  uiScale: number;
  followSystemFontSize: boolean;
  themeMode: ThemeMode;
  notificationsEnabled: boolean;
  hardwareAcceleration: boolean;
  density: Density;
  accent: Accent;
  fontUi: FontUi;
  fontHeading: FontHeading;
  /** Dark-surface luminance ramp, 0 = deepest … 100 = lightest dark. */
  darkLevel: number;
}

const DEFAULTS: Preferences = {
  fontScale: 1.0,
  uiScale: 1.0,
  followSystemFontSize: false,
  themeMode: "system",
  notificationsEnabled: true,
  hardwareAcceleration: true,
  density: "desktop",
  accent: "neutral",
  fontUi: "system",
  /* Serif is the shipped look of the reference build ("Anthropic Serif"
     headings). `sans` remains one click away for anyone who prefers it. */
  fontHeading: "serif",
  darkLevel: DARK_LEVEL_DEFAULT,
};

const KEYS = {
  fontScale: `${STORAGE_PREFIX}fontScale`,
  uiScale: `${STORAGE_PREFIX}uiScale`,
  uiScaleBaseline: `${STORAGE_PREFIX}uiScaleBaseline`,
  followSystemFontSize: `${STORAGE_PREFIX}followSystemFontSize`,
  themeMode: `${STORAGE_PREFIX}themeMode`,
  /** Legacy boolean key from the first build — read once, then ignored. */
  legacyDarkMode: `${STORAGE_PREFIX}darkMode`,
  notificationsEnabled: `${STORAGE_PREFIX}notificationsEnabled`,
  hardwareAcceleration: `${STORAGE_PREFIX}hardwareAcceleration`,
  density: `${STORAGE_PREFIX}density`,
  accent: `${STORAGE_PREFIX}accent`,
  fontUi: `${STORAGE_PREFIX}fontUi`,
  fontHeading: `${STORAGE_PREFIX}fontHeading`,
  darkLevel: `${STORAGE_PREFIX}darkLevel`,
} as const;

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

function readNumber(key: string, fallback: number, min: number, max: number) {
  try {
    const raw = window.localStorage.getItem(key);
    if (raw === null) return fallback;
    const parsed = Number(raw);
    if (!Number.isFinite(parsed)) return fallback;
    return clamp(parsed, min, max);
  } catch {
    return fallback;
  }
}

function readBool(key: string, fallback: boolean) {
  try {
    const raw = window.localStorage.getItem(key);
    if (raw === null) return fallback;
    return raw === "true";
  } catch {
    return fallback;
  }
}

function readDensity(key: string, fallback: Density): Density {
  try {
    const raw = window.localStorage.getItem(key);
    if (raw === "compact" || raw === "desktop" || raw === "relaxed") return raw;
    return fallback;
  } catch {
    return fallback;
  }
}

function readEnum<T extends string>(
  key: string,
  allowed: readonly T[],
  fallback: T,
): T {
  try {
    const raw = window.localStorage.getItem(key);
    return allowed.includes(raw as T) ? (raw as T) : fallback;
  } catch {
    return fallback;
  }
}

function readThemeMode(): ThemeMode {
  try {
    const raw = window.localStorage.getItem(KEYS.themeMode);
    if (raw === "system" || raw === "light" || raw === "dark") return raw;
    // Migrate the boolean key written by the previous build.
    const legacy = window.localStorage.getItem(KEYS.legacyDarkMode);
    if (legacy === "true") return "dark";
    if (legacy === "false") return "light";
    return DEFAULTS.themeMode;
  } catch {
    return DEFAULTS.themeMode;
  }
}

function readUiScaleBaseline(): number {
  const stored = readNumber(
    KEYS.uiScale,
    DEFAULTS.uiScale,
    MIN_UI_SCALE,
    MAX_UI_SCALE,
  );
  try {
    // One-shot migration: values written before the baseline existed were
    // *absolute* multipliers. Dividing by the baseline keeps the rendered size
    // identical (1.09 → 1.0), and the marker stops a second division on reload.
    if (
      window.localStorage.getItem(KEYS.uiScaleBaseline) ===
      String(UI_SCALE_BASELINE)
    ) {
      return stored;
    }
    const migrated = clamp(stored / UI_SCALE_BASELINE, MIN_UI_SCALE, MAX_UI_SCALE);
    window.localStorage.setItem(KEYS.uiScale, String(migrated));
    window.localStorage.setItem(
      KEYS.uiScaleBaseline,
      String(UI_SCALE_BASELINE),
    );
    return migrated;
  } catch {
    return stored;
  }
}

function loadPreferences(): Preferences {
  return {
    fontScale: readNumber(
      KEYS.fontScale,
      DEFAULTS.fontScale,
      MIN_FONT_SCALE,
      MAX_FONT_SCALE,
    ),
    uiScale: readUiScaleBaseline(),
    followSystemFontSize: readBool(
      KEYS.followSystemFontSize,
      DEFAULTS.followSystemFontSize,
    ),
    themeMode: readThemeMode(),
    notificationsEnabled: readBool(
      KEYS.notificationsEnabled,
      DEFAULTS.notificationsEnabled,
    ),
    hardwareAcceleration: readBool(
      KEYS.hardwareAcceleration,
      DEFAULTS.hardwareAcceleration,
    ),
    density: readDensity(KEYS.density, DEFAULTS.density),
    accent: readEnum(
      KEYS.accent,
      ACCENT_OPTIONS.map((option) => option.value),
      DEFAULTS.accent,
    ),
    fontUi: readEnum(
      KEYS.fontUi,
      FONT_UI_OPTIONS.map((option) => option.value),
      DEFAULTS.fontUi,
    ),
    fontHeading: readEnum(
      KEYS.fontHeading,
      FONT_HEADING_OPTIONS.map((option) => option.value),
      DEFAULTS.fontHeading,
    ),
    darkLevel: readNumber(
      KEYS.darkLevel,
      DEFAULTS.darkLevel,
      DARK_LEVEL_MIN,
      DARK_LEVEL_MAX,
    ),
  };
}

function persist(prefs: Preferences) {
  try {
    window.localStorage.setItem(KEYS.fontScale, String(prefs.fontScale));
    window.localStorage.setItem(KEYS.uiScale, String(prefs.uiScale));
    window.localStorage.setItem(
      KEYS.followSystemFontSize,
      String(prefs.followSystemFontSize),
    );
    window.localStorage.setItem(KEYS.themeMode, prefs.themeMode);
    window.localStorage.setItem(
      KEYS.notificationsEnabled,
      String(prefs.notificationsEnabled),
    );
    window.localStorage.setItem(
      KEYS.hardwareAcceleration,
      String(prefs.hardwareAcceleration),
    );
    window.localStorage.setItem(KEYS.density, prefs.density);
    window.localStorage.setItem(KEYS.accent, prefs.accent);
    window.localStorage.setItem(KEYS.fontUi, prefs.fontUi);
    window.localStorage.setItem(KEYS.fontHeading, prefs.fontHeading);
    window.localStorage.setItem(KEYS.darkLevel, String(prefs.darkLevel));
  } catch {
    /* storage can be unavailable — preferences simply stay session-only */
  }
}

const DARK_QUERY = "(prefers-color-scheme: dark)";

function systemPrefersDark(): boolean {
  if (typeof window === "undefined" || !window.matchMedia) return false;
  return window.matchMedia(DARK_QUERY).matches;
}

interface PreferencesContextValue {
  prefs: Preferences;
  /** Resolved appearance after applying `themeMode` to the OS preference. */
  dark: boolean;
  /** Raw OS preference, regardless of `themeMode`. */
  systemDark: boolean;
  setFontScale: (value: number) => void;
  setUiScale: (value: number) => void;
  setFollowSystemFontSize: (value: boolean) => void;
  setThemeMode: (value: ThemeMode) => void;
  setNotificationsEnabled: (value: boolean) => void;
  setHardwareAcceleration: (value: boolean) => void;
  setDensity: (value: Density) => void;
  setAccent: (value: Accent) => void;
  setFontUi: (value: FontUi) => void;
  setFontHeading: (value: FontHeading) => void;
  setDarkLevel: (value: number) => void;
  reset: () => void;
}

const PreferencesContext = React.createContext<PreferencesContextValue | null>(
  null,
);

export function PreferencesProvider({
  children,
}: {
  children: React.ReactNode;
}) {
  const [prefs, setPrefs] = React.useState<Preferences>(loadPreferences);
  const [systemDark, setSystemDark] = React.useState<boolean>(systemPrefersDark);

  // Live OS appearance tracking: WebView2 mirrors the Windows app theme here,
  // so `themeMode: "system"` flips the whole desktop without a reload.
  React.useEffect(() => {
    if (typeof window === "undefined" || !window.matchMedia) return;
    const query = window.matchMedia(DARK_QUERY);
    const onChange = (event: MediaQueryListEvent) => setSystemDark(event.matches);
    setSystemDark(query.matches);
    query.addEventListener("change", onChange);
    return () => query.removeEventListener("change", onChange);
  }, []);

  const dark =
    prefs.themeMode === "system" ? systemDark : prefs.themeMode === "dark";

  // Persisted on every settled change. Sliders only commit here on drag-end,
  // so a drag never touches localStorage (and never re-renders the whole tree).
  React.useEffect(() => {
    persist(prefs);
  }, [prefs]);

  /**
   * Type scaling is *not* applied here any more.
   *
   * <ScaledRoot> publishes one `--fs-*` custom property per size, each snapped
   * to a whole number of device pixels (see src/lib/crisp.ts). The root
   * font-size stays at exactly 16px, so `0.875rem x fontScale` can never
   * produce the 17.92px / 17.5 device-pixel sizes that made glyphs soft.
   */

  React.useLayoutEffect(() => {
    document.documentElement.classList.toggle("dark", dark);
  }, [dark]);

  // Accent + typefaces live on <html> so a single attribute swap re-themes the
  // whole document without re-rendering a single component tree.
  React.useLayoutEffect(() => {
    const root = document.documentElement;
    root.dataset.accent = prefs.accent;
    root.dataset.fontUi = prefs.fontUi;
    root.dataset.fontHeading = prefs.fontHeading;
  }, [prefs.accent, prefs.fontUi, prefs.fontHeading]);

  /**
   * Dark luminance ramp: inline custom properties while dark, removed entirely
   * in light mode. Runs in a layout effect so a theme flip never paints the
   * wrong background for a frame.
   */
  React.useLayoutEffect(() => {
    if (dark) applyDarkLevel(prefs.darkLevel, prefs.accent);
    else clearDarkLevel();
  }, [dark, prefs.darkLevel, prefs.accent]);

  const value = React.useMemo<PreferencesContextValue>(
    () => ({
      prefs,
      dark,
      systemDark,
      setFontScale: (next) =>
        setPrefs((prev) => ({
          ...prev,
          fontScale: clamp(next, MIN_FONT_SCALE, MAX_FONT_SCALE),
        })),
      setUiScale: (next) =>
        setPrefs((prev) => ({
          ...prev,
          uiScale: clamp(next, MIN_UI_SCALE, MAX_UI_SCALE),
        })),
      setFollowSystemFontSize: (next) =>
        setPrefs((prev) => ({ ...prev, followSystemFontSize: next })),
      setThemeMode: (next) =>
        setPrefs((prev) => ({ ...prev, themeMode: next })),
      setNotificationsEnabled: (next) =>
        setPrefs((prev) => ({ ...prev, notificationsEnabled: next })),
      setHardwareAcceleration: (next) =>
        setPrefs((prev) => ({ ...prev, hardwareAcceleration: next })),
      setDensity: (next) => setPrefs((prev) => ({ ...prev, density: next })),
      setAccent: (next) => setPrefs((prev) => ({ ...prev, accent: next })),
      setFontUi: (next) => setPrefs((prev) => ({ ...prev, fontUi: next })),
      setFontHeading: (next) =>
        setPrefs((prev) => ({ ...prev, fontHeading: next })),
      setDarkLevel: (next) =>
        setPrefs((prev) => ({
          ...prev,
          darkLevel: Math.round(
            clamp(next, DARK_LEVEL_MIN, DARK_LEVEL_MAX),
          ),
        })),
      reset: () => setPrefs({ ...DEFAULTS }),
    }),
    [prefs, dark, systemDark],
  );

  return (
    <PreferencesContext.Provider value={value}>
      {children}
    </PreferencesContext.Provider>
  );
}

export function usePreferences(): PreferencesContextValue {
  const ctx = React.useContext(PreferencesContext);
  if (!ctx) {
    throw new Error("usePreferences must be used inside <PreferencesProvider>");
  }
  return ctx;
}
