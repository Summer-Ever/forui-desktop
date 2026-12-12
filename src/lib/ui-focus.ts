/**
 * Settings rows that the command palette can deep-link to.
 *
 * Kept in `lib` (not in the palette) so the settings page can import the ids
 * without pulling `cmdk` into its module graph.
 */
export type SettingsFocusKey =
  | "fontSize"
  | "uiScale"
  | "density"
  | "followSystemFontSize"
  | "themeMode"
  | "accent"
  | "fontUi"
  | "fontHeading"
  | "autostart"
  | "silentStart";

export const SETTING_ROW_IDS: Record<SettingsFocusKey, string> = {
  fontSize: "setting-font-size",
  uiScale: "setting-ui-scale",
  density: "setting-density",
  followSystemFontSize: "setting-follow-system",
  themeMode: "setting-theme-mode",
  accent: "setting-accent",
  fontUi: "setting-font-ui",
  fontHeading: "setting-font-heading",
  autostart: "setting-autostart",
  silentStart: "setting-silent-start",
};

/**
 * Tiny one-shot bus for "open settings and highlight this row".
 *
 * The registry mounts pages without props, so the palette cannot hand `focus`
 * down directly. It publishes here instead; the settings page subscribes and
 * the last published key is held as `pending` so a press that arrives while
 * the page is still mounting is not lost.
 */
type FocusListener = (key: SettingsFocusKey) => void;

const listeners = new Set<FocusListener>();
let pending: SettingsFocusKey | null = null;

export function focusSetting(key: SettingsFocusKey): void {
  pending = key;
  for (const listener of [...listeners]) listener(key);
}

/** Subscribes and immediately replays a publish that happened before mount. */
export function subscribeFocusSetting(listener: FocusListener): () => void {
  listeners.add(listener);
  if (pending !== null) {
    const key = pending;
    pending = null;
    listener(key);
  }
  return () => {
    listeners.delete(listener);
  };
}

export const SETTING_FOCUS_LABELS: Record<SettingsFocusKey, string> = {
  fontSize: "字体大小",
  uiScale: "界面缩放",
  density: "界面布局密度",
  followSystemFontSize: "跟随系统字体大小",
  themeMode: "主题模式",
  accent: "强调色",
  fontUi: "界面字体",
  fontHeading: "标题字体",
  autostart: "开机自启",
  silentStart: "静默启动到托盘",
};
