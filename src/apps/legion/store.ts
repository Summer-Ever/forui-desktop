/**
 * 用途：LegionAuto 的页面状态仓库 —— 一次拉取（状态/规则/设置/当天事件/日志），
 *       所有 legion-* 页面通过 `useLegion()` 共享同一份快照，通过导出的动作改动数据。
 * 何时可删：LegionAuto 页面整体下线时，与 src/apps/legion 一起删除。
 *
 * 轮询间隔由设置项 `pollMs` 决定（源仓库托盘面板的 live 定时器同样是可配节拍）。
 */

import * as React from "react";

import { log } from "@/lib/logs";

import * as api from "./api";
import { computeDayStats, dayKeyOf } from "./derive";
import type {
  LegionBackendSource,
  LegionDayStats,
  LegionEventRecord,
  LegionLogLine,
  LegionRule,
  LegionSettings,
  LegionStatus,
  PowerMode,
  LegionResult,
} from "./types";

export type LegionHintTone = "ok" | "warn" | "error";

export interface LegionHint {
  text: string;
  tone: LegionHintTone;
}

export interface LegionSnapshot {
  status: LegionStatus | null;
  rules: LegionRule[];
  settings: LegionSettings | null;
  day: string;
  events: LegionEventRecord[];
  stats: LegionDayStats | null;
  logs: LegionLogLine[];
  /** 首次加载（还没有任何数据）。 */
  loading: boolean;
  /** 后台刷新中。 */
  refreshing: boolean;
  /** 正在切换日期 / 拉取某天事件。 */
  eventsLoading: boolean;
  error: string | null;
  source: LegionBackendSource;
  /** 正在执行的动作 key（按钮 disabled 用）。 */
  pending: string | null;
  hint: LegionHint | null;
}

export const DEFAULT_POLL_MS = 5000;
const HINT_TIMEOUT_MS = 5000;

function errorText(error: unknown): string {
  if (error instanceof Error) return error.message;
  if (typeof error === "string") return error;
  try {
    return JSON.stringify(error);
  } catch {
    return String(error);
  }
}

let snapshot: LegionSnapshot = {
  status: null,
  rules: [],
  settings: null,
  day: dayKeyOf(new Date()),
  events: [],
  stats: null,
  logs: [],
  loading: true,
  refreshing: false,
  eventsLoading: false,
  error: null,
  source: "unknown",
  pending: null,
  hint: null,
};

const listeners = new Set<() => void>();
let hintTimer: number | null = null;

function emit(): void {
  for (const listener of listeners) listener();
}

function update(patch: Partial<LegionSnapshot>): void {
  snapshot = { ...snapshot, ...patch };
  emit();
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

function getSnapshot(): LegionSnapshot {
  return snapshot;
}

export function showLegionHint(text: string, tone: LegionHintTone = "ok"): void {
  if (hintTimer !== null) window.clearTimeout(hintTimer);
  update({ hint: { text, tone } });
  hintTimer = window.setTimeout(() => {
    hintTimer = null;
    update({ hint: null });
  }, HINT_TIMEOUT_MS);
}

let inFlight: Promise<void> | null = null;
let settingsRevision = 0;
let savingSettings = false;
let lastToday = dayKeyOf();
/** 上一次成功写入快照的廉价指纹；未变化时轮询不再 setState、不再重算统计。 */
let lastFingerprint: string | null = null;

/** 追加型列表的廉价指纹：条数 + 首尾标识/时间戳，不做全量序列化。 */
function listKey(items: readonly { id?: string; at?: string }[]): string {
  if (items.length === 0) return "0";
  const first = items[0];
  const last = items[items.length - 1];
  return `${items.length}|${first.id ?? ""}|${first.at ?? ""}|${last.id ?? ""}|${last.at ?? ""}`;
}

function fingerprintOf(
  day: string,
  status: unknown,
  rules: unknown,
  settings: unknown,
  events: readonly { id?: string; at?: string }[],
  logs: readonly { id?: string; at?: string }[],
): string {
  return [
    day,
    JSON.stringify(status),
    JSON.stringify(rules),
    JSON.stringify(settings),
    listKey(events),
    listKey(logs),
  ].join("#");
}

/** 拉全量快照：设置优先（日志行数依赖它），其余并行。 */
export function refreshLegion(): Promise<void> {
  if (inFlight) return inFlight;
  const today = dayKeyOf();
  if (today !== lastToday && snapshot.day === lastToday) {
    update({ day: today, stats: null });
  }
  lastToday = today;
  const revision = settingsRevision;
  const firstLoad = snapshot.status === null;
  const requestDay = snapshot.day;
  // 后台轮询不再先写 refreshing（那本身就是一次 setState/重渲染）；
  // 只有首屏才进入 loading。
  if (firstLoad) update({ loading: true, error: null });

  inFlight = (async () => {
    try {
      const [settings, status, rules] = await Promise.all([
        api.legionSettings(),
        api.legionStatus(),
        api.legionRules(),
      ]);
      const [events, logs] = await Promise.all([
        api.legionHistoryDay(requestDay),
        api.legionLogTail(Math.max(20, Math.min(settings.logLines, 500))),
      ]);
      const nextSettings =
        revision === settingsRevision && !savingSettings ? settings : snapshot.settings;
      const fingerprint = fingerprintOf(
        requestDay,
        status,
        rules,
        nextSettings,
        events,
        logs,
      );
      const flagsDirty =
        snapshot.loading || snapshot.refreshing || snapshot.eventsLoading || snapshot.error !== null;
      // 指纹未变且没有需要收敛的标志位：不 setState、不重算统计。
      if (fingerprint === lastFingerprint && !flagsDirty) return;
      lastFingerprint = fingerprint;
      update({
        settings: nextSettings,
        status,
        rules,
        events,
        stats: computeDayStats(events, requestDay),
        logs,
        loading: false,
        refreshing: false,
        eventsLoading: false,
        error: null,
        source: api.legionBackendSource(),
      });
    } catch (error) {
      const message = errorText(error);
      log("error", "LegionAuto", `读取状态失败：${message}`);
      lastFingerprint = null;
      update({ loading: false, refreshing: false, eventsLoading: false, error: message });
    } finally {
      inFlight = null;
    }
  })();

  return inFlight;
}

/** 执行一个会写状态的动作：置 pending、提示结果、然后刷新快照。 */
async function perform(
  key: string,
  task: () => Promise<LegionResult>,
  options: { refresh?: boolean } = {},
): Promise<LegionResult> {
  update({ pending: key });
  try {
    const result = await task();
    showLegionHint(result.detail || (result.ok ? "已完成" : "操作失败"), result.ok ? "ok" : "warn");
    if (!result.ok) log("warn", "LegionAuto", `${key}: ${result.detail}`);
    return result;
  } catch (error) {
    const message = errorText(error);
    showLegionHint(message, "error");
    log("error", "LegionAuto", `${key} 失败：${message}`);
    return { ok: false, detail: message };
  } finally {
    if (snapshot.pending === key) update({ pending: null });
    if (options.refresh !== false) {
      // An older poll may already have read the rules before this write.
      if (inFlight) await inFlight;
      await refreshLegion();
    }
  }
}

export function setLegionPaused(paused: boolean): Promise<LegionResult> {
  return perform("pause", () => api.legionSetPaused(paused));
}

export function setLegionPowerMode(mode: PowerMode): Promise<LegionResult> {
  return perform("power", () => api.legionSetPowerMode(mode));
}

export function setLegionKbdLight(on: boolean, brightness: number): Promise<LegionResult> {
  return perform("kbd", () => api.legionSetKbdLight(on, brightness));
}

/**
 * 默认保持中等完整性；只有用户明确操作时才请求 UAC，并重启自己接管
 * 单实例事件与数据目录。取消 UAC 时原窗口保持运行。
 */
export function setLegionElevated(): Promise<LegionResult> {
  if (snapshot.status?.elevated === true) {
    const detail = "当前已是管理员身份运行";
    showLegionHint(detail, "ok");
    return Promise.resolve({ ok: true, detail });
  }
  return perform("elevate", () => api.legionRelaunchElevated(), {
    refresh: false,
  });
}

/** 乐观切换启用位：先改本地，失败再回滚。 */
export async function toggleLegionRule(rule: LegionRule): Promise<LegionResult> {
  const next = !rule.enabled;
  update({
    rules: snapshot.rules.map((item) =>
      item.id === rule.id ? { ...item, enabled: next } : item,
    ),
  });
  const result = await perform(`rule-toggle:${rule.id}`, () =>
    api.legionSetRuleEnabled(rule.id, next),
  );
  if (!result.ok) {
    update({
      rules: snapshot.rules.map((item) =>
        item.id === rule.id ? { ...item, enabled: rule.enabled } : item,
      ),
    });
  }
  return result;
}

export function runLegionRule(id: string): Promise<LegionResult> {
  return perform(`rule-run:${id}`, () => api.legionRunRule(id));
}

export function saveLegionRule(rule: LegionRule): Promise<LegionResult> {
  const run = perform("rule-save", () => api.legionSaveRule(rule));
  void run.then((result) => {
    if (result.ok) showLegionHint(`已保存规则「${rule.name}」`, "ok");
  });
  return run;
}

export function deleteLegionRule(id: string): Promise<LegionResult> {
  return perform(`rule-delete:${id}`, () => api.legionDeleteRule(id));
}

// Serialize whole-document writes so a slow response cannot undo the next edit.
let settingsQueue = Promise.resolve();
export function patchLegionSettings(patch: Partial<LegionSettings>): Promise<LegionResult> {
  const result = settingsQueue.then(() => saveSettingsPatch(patch));
  settingsQueue = result.then(() => undefined, () => undefined);
  return result;
}

async function saveSettingsPatch(patch: Partial<LegionSettings>): Promise<LegionResult> {
  if (!snapshot.settings) return { ok: false, detail: "设置尚未加载" };
  const next: LegionSettings = { ...snapshot.settings, ...patch };
  const previous = snapshot.settings;
  savingSettings = true;
  update({ settings: next, pending: "settings" });
  try {
    const result = await api.legionSaveSettings(next);
    if (!result.ok) {
      update({ settings: previous, pending: null });
      showLegionHint(result.detail || "设置保存失败", "warn");
      return result;
    }
    update({ settings: next, pending: null });
    return { ok: true, detail: result.detail || "设置已保存" };
  } catch (error) {
    const message = errorText(error);
    update({ settings: previous, pending: null });
    showLegionHint(message, "error");
    return { ok: false, detail: message };
  } finally {
    ++settingsRevision;
    savingSettings = false;
  }
}

/** 切换日期时复用已加载的全量事件，按本地时区重算。 */
export async function setLegionDay(day: string): Promise<void> {
  if (day === snapshot.day && snapshot.stats) return;
  update({ day, stats: computeDayStats(snapshot.events, day), eventsLoading: false });
  if (!snapshot.status) await refreshLegion();
}

export async function refreshLegionLogs(): Promise<void> {
  const lines = snapshot.settings?.logLines ?? 400;
  try {
    const logs = await api.legionLogTail(Math.max(20, Math.min(lines, 500)));
    update({ logs });
  } catch (error) {
    showLegionHint(errorText(error), "error");
  }
}

export function pruneLegionHistory(days: number): Promise<LegionResult> {
  return perform("prune", () => api.legionPruneHistory(days));
}

export function registerLegionTasks(): Promise<LegionResult> {
  return perform("tasks-register", () => api.legionRegisterTasks());
}

export function unregisterLegionTasks(): Promise<LegionResult> {
  return perform("tasks-unregister", () => api.legionUnregisterTasks());
}

/** 页面共享快照。 */
export function useLegion(): LegionSnapshot {
  return React.useSyncExternalStore(subscribe, getSnapshot, getSnapshot);
}

/**
 * 每个 legion 页面调用一次：进入时立即刷新，之后按设置的 pollMs 轮询。
 * 页面之间共享同一个 inFlight，切页不会叠加请求。
 */
export function useLegionPolling(): void {
  const settings = useLegion().settings;
  const intervalMs = Math.max(1000, settings?.pollMs ?? DEFAULT_POLL_MS);

  React.useEffect(() => {
    void refreshLegion();
  }, []);

  React.useEffect(() => {
    const refreshVisible = () => {
      if (!document.hidden) void refreshLegion();
    };
    const timer = window.setInterval(refreshVisible, intervalMs);
    document.addEventListener("visibilitychange", refreshVisible);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", refreshVisible);
    };
  }, [intervalMs]);
}
