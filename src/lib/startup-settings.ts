import * as React from "react";
import { invoke } from "@tauri-apps/api/core";

import { log } from "@/lib/logs";
import { isTauriHost } from "@/lib/tauri-host";

/**
 * Startup behaviour owned by the Rust side, not by `localStorage`.
 *
 * The desktop shell registers three commands (names are a fixed contract with
 * the Rust executor):
 *
 *   settings_get()                       → { autostart, silentStart }
 *   settings_set_autostart(enabled)      → void
 *   settings_set_silent(enabled)         → void
 *
 * While the Rust side is still being built they are simply absent, so every
 * call is allowed to fail without escaping as an unhandled rejection: the
 * settings page keeps rendering and degrades to a per-row inline hint.
 */
export interface StartupSettings {
  /** Launch Forui Desktop after the user logs into Windows. */
  autostart: boolean;
  /** Start without showing the main window; live in the tray instead. */
  silentStart: boolean;
}

export type StartupRow = "autostart" | "silentStart";

/**
 * `unavailable` — plain browser tab (no Tauri internals), switches greyed out.
 * `failed`      — Tauri host, but `settings_get` rejected (commands not built
 *                 yet); switches stay clickable and report failure inline.
 */
export type StartupStatus = "loading" | "ready" | "unavailable" | "failed";

export interface StartupHint {
  row: StartupRow;
  text: string;
}

export interface StartupState {
  settings: StartupSettings;
  status: StartupStatus;
  hint: StartupHint | null;
  pending: StartupRow | null;
  toggle: (row: StartupRow, next: boolean) => void;
  retry: () => void;
}

/** Inline status copy, kept as constants so the page and tests agree. */
export const STARTUP_STATUS_TEXT: Record<
  Exclude<StartupStatus, "ready">,
  string
> = {
  loading: "读取中…",
  unavailable: "不可用",
  failed: "读取失败",
};

export const STARTUP_HINT_FAILED = "设置未生效，请重试";
export const STARTUP_HINT_MISSING = "设置未生效：桌面端命令尚未就绪";

const HINT_TIMEOUT_MS = 4500;

/** Matches Tauri/"command not found" style rejections. */
const COMMAND_MISSING_PATTERN =
  /not found|not allowed|unknown command|no command|invalid command/i;

function errorText(error: unknown): string {
  if (error instanceof Error) return error.message;
  if (typeof error === "string") return error;
  try {
    return JSON.stringify(error);
  } catch {
    return String(error);
  }
}

function isCommandMissing(error: unknown): boolean {
  return COMMAND_MISSING_PATTERN.test(errorText(error));
}

/** Coerces the command payload; unknown fields fall back to `false`. */
function normalizeSettings(raw: unknown): StartupSettings {
  const source = (raw ?? {}) as Record<string, unknown>;
  return {
    autostart: source.autostart === true,
    silentStart: source.silentStart === true,
  };
}

export function readStartupSettings(): Promise<StartupSettings> {
  return invoke<StartupSettings>("settings_get").then(normalizeSettings);
}

export function setAutostart(enabled: boolean): Promise<void> {
  return invoke<void>("settings_set_autostart", { enabled });
}

export function setSilentStart(enabled: boolean): Promise<void> {
  return invoke<void>("settings_set_silent", { enabled });
}

/**
 * Loads the real state once on mount and applies toggles optimistically,
 * rolling back the single row that failed.
 */
export function useStartupSettings(): StartupState {
  const host = isTauriHost();
  const [settings, setSettings] = React.useState<StartupSettings>({
    autostart: false,
    silentStart: false,
  });
  const [status, setStatus] = React.useState<StartupStatus>(
    host ? "loading" : "unavailable",
  );
  const [hint, setHint] = React.useState<StartupHint | null>(null);
  const [pending, setPending] = React.useState<StartupRow | null>(null);

  // Mirrors of the latest values for async callbacks (rollback target).
  const settingsRef = React.useRef(settings);
  settingsRef.current = settings;
  const hintTimer = React.useRef<number | null>(null);

  const clearHint = React.useCallback(() => {
    if (hintTimer.current !== null) {
      window.clearTimeout(hintTimer.current);
      hintTimer.current = null;
    }
  }, []);

  const showHint = React.useCallback(
    (next: StartupHint) => {
      clearHint();
      setHint(next);
      hintTimer.current = window.setTimeout(() => {
        hintTimer.current = null;
        setHint(null);
      }, HINT_TIMEOUT_MS);
    },
    [clearHint],
  );

  const refresh = React.useCallback(async () => {
    if (!isTauriHost()) {
      setStatus("unavailable");
      return;
    }
    setStatus("loading");
    try {
      const next = await readStartupSettings();
      settingsRef.current = next;
      setSettings(next);
      setHint(null);
      setStatus("ready");
    } catch (error) {
      log("warn", "设置", `读取启动设置失败：${errorText(error)}`);
      setStatus("failed");
    }
  }, []);

  React.useEffect(() => {
    void refresh();
    return clearHint;
  }, [refresh, clearHint]);

  const toggle = React.useCallback(
    (row: StartupRow, next: boolean) => {
      if (!isTauriHost()) {
        showHint({ row, text: STARTUP_STATUS_TEXT.unavailable });
        return;
      }
      if (status === "loading" || pending !== null) return;

      const previous = settingsRef.current[row];
      if (previous === next) return;

      // Optimistic: paint the new value, remember the old one for rollback.
      const optimistic = { ...settingsRef.current, [row]: next };
      settingsRef.current = optimistic;
      setSettings(optimistic);
      setPending(row);
      clearHint();

      const write = row === "autostart" ? setAutostart(next) : setSilentStart(next);
      void write
        .then(() => {
          setStatus("ready");
          log(
            "info",
            "设置",
            `已${next ? "开启" : "关闭"}${row === "autostart" ? "开机自启" : "静默启动到托盘"}`,
          );
        })
        .catch((error: unknown) => {
          const rolledBack = { ...settingsRef.current, [row]: previous };
          settingsRef.current = rolledBack;
          setSettings(rolledBack);
          showHint({
            row,
            text: isCommandMissing(error)
              ? STARTUP_HINT_MISSING
              : STARTUP_HINT_FAILED,
          });
          log("warn", "设置", `写入启动设置失败：${errorText(error)}`);
        })
        .finally(() => setPending(null));
    },
    [clearHint, pending, showHint, status],
  );

  const retry = React.useCallback(() => {
    void refresh();
  }, [refresh]);

  return { settings, status, hint, pending, toggle, retry };
}