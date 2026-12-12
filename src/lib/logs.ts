import * as React from "react";

/**
 * Tiny in-memory log with a ring buffer — no dependency, no persistence.
 *
 * The desktop skeleton shows its own log on the 诊断 page so that actions
 * (navigation, preference changes, command execution, caught errors) can be
 * inspected without opening DevTools. Entries are dropped oldest-first once
 * the buffer is full, so memory stays bounded no matter how long the app runs.
 */
export type LogLevel = "info" | "warn" | "error";

export interface LogEntry {
  id: number;
  /** `HH:mm:ss` — the page adds the rest of the context itself. */
  time: string;
  /** Milliseconds since epoch, kept for export / sorting. */
  timestamp: number;
  level: LogLevel;
  /** Short subsystem name, e.g. `导航`, `设置`, `命令面板`. */
  scope: string;
  message: string;
}

export const LOG_BUFFER_LIMIT = 500;

let nextId = 1;
let buffer: LogEntry[] = [];
const listeners = new Set<() => void>();

function stamp(date: Date): string {
  const pad = (value: number) => String(value).padStart(2, "0");
  return `${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}`;
}

/**
 * Appends one entry. Deliberately safe to call from anywhere — including error
 * boundaries during a render failure — so it never throws.
 */
export function log(level: LogLevel, scope: string, message: string): LogEntry {
  const now = new Date();
  const entry: LogEntry = {
    id: nextId++,
    time: stamp(now),
    timestamp: now.getTime(),
    level,
    scope,
    message,
  };

  buffer = [...buffer, entry].slice(-LOG_BUFFER_LIMIT);
  for (const listener of listeners) {
    try {
      listener();
    } catch {
      /* a broken subscriber must not break logging */
    }
  }
  return entry;
}

export function getLogs(): LogEntry[] {
  return buffer;
}

export function clearLogs(): void {
  buffer = [];
  for (const listener of listeners) {
    try {
      listener();
    } catch {
      /* ignore */
    }
  }
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** React 18 `useSyncExternalStore` binding — re-renders only on new entries. */
export function useLogs(): LogEntry[] {
  return React.useSyncExternalStore(subscribe, getLogs, getLogs);
}

/** `2026-12-12T21:00:00.000Z` style dump for "导出 JSON" and clipboard. */
export function logsToJson(entries: LogEntry[] = buffer): string {
  return JSON.stringify(
    {
      exportedAt: new Date().toISOString(),
      count: entries.length,
      entries: entries.map((entry) => ({
        ...entry,
        at: new Date(entry.timestamp).toISOString(),
      })),
    },
    null,
    2,
  );
}

/** Plain-text rendering used by "复制全部". */
export function logsToText(entries: LogEntry[] = buffer): string {
  if (entries.length === 0) return "(无日志)";
  return entries
    .map(
      (entry) =>
        `${entry.time}  ${entry.level.toUpperCase().padEnd(5)}  [${entry.scope}]  ${entry.message}`,
    )
    .join("\n");
}
