/**
 * 用途：LegionAuto 对 Rust 后端的调用封装 —— 每个函数一个 legion_* 命令，
 *       命令尚未接线时自动降级到 mock.ts 的内存实现（与 lib/startup-settings.ts 同一套降级策略）。
 * 何时可删：LegionAuto 页面整体下线时，与 src/apps/legion 一起删除。
 *
 * 命令契约（供 src-tauri 实现，参数名为 camelCase，Tauri 会自动映射到 Rust 的 snake_case 参数）：
 *
 *   legion_status()                              → LegionStatus
 *   legion_rules()                               → LegionRule[]
 *   legion_rule_save(rule)                       → LegionRule
 *   legion_rule_delete(id)                       → LegionResult
 *   legion_rule_set_enabled(id, enabled)         → LegionResult
 *   legion_rule_run(id)                          → LegionResult
 *   legion_pause_set(paused)                     → LegionResult
 *   legion_power_set(mode)                       → LegionResult
 *   legion_kbd_set(on, brightness)               → LegionResult
 *   legion_settings()                            → LegionSettings
 *   legion_settings_save(settings)               → LegionSettings
 *   legion_history_day(day)                      → { events, stats }
 *   legion_log_tail(lines)                       → LegionLogLine[]
 *   legion_history_prune(days)                   → LegionResult
 *   legion_tasks_register()                      → LegionResult
 *   legion_tasks_unregister()                    → LegionResult
 */

import { invoke } from "@tauri-apps/api/core";

import { log } from "@/lib/logs";
import { isTauriHost } from "@/lib/tauri-host";

import { dayKeyOf } from "./derive";
import * as mock from "./mock";
import type {
  LegionBackendSource,
  LegionDayPayload,
  LegionEventRecord,
  LegionLogLine,
  LegionResult,
  LegionRule,
  LegionSettings,
  LegionStatus,
  PowerMode,
} from "./types";

/** 与 src/lib/startup-settings.ts 一致：Tauri「命令不存在」类拒绝。 */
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

let backendSource: LegionBackendSource = "unknown";
const warned = new Set<string>();

/** 最近一次调用落在原生命令还是本地模拟：页面用它在标题旁显示数据来源。 */
export function legionBackendSource(): LegionBackendSource {
  return backendSource;
}

/**
 * 按需调用：非 Tauri 环境或命令未接线时落到本地模拟层，并只在第一次记一条日志，
 * 避免轮询把日志刷满。
 */
async function call<T>(
  command: string,
  args: Record<string, unknown> | undefined,
  fallback: () => Promise<T>,
): Promise<T> {
  if (!isTauriHost()) {
    backendSource = "mock";
    return fallback();
  }
  try {
    const value = await invoke<T>(command, args);
    backendSource = "native";
    return value;
  } catch (error) {
    if (COMMAND_MISSING_PATTERN.test(errorText(error))) {
      backendSource = "mock";
      if (!warned.has(command)) {
        warned.add(command);
        log("warn", "LegionAuto", `命令 ${command} 未就绪，已降级为本地模拟数据`);
      }
      return fallback();
    }
    throw error;
  }
}

export function legionStatus(): Promise<LegionStatus> {
  return call("legion_status", undefined, mock.mockStatus);
}

export function legionRules(): Promise<LegionRule[]> {
  return call("legion_rules", undefined, mock.mockRules);
}

export function legionSaveRule(rule: LegionRule): Promise<LegionRule> {
  return call("legion_rule_save", { rule }, () => mock.mockSaveRule(rule));
}

export function legionDeleteRule(id: string): Promise<LegionResult> {
  return call("legion_rule_delete", { id }, () => mock.mockDeleteRule(id));
}

export function legionSetRuleEnabled(id: string, enabled: boolean): Promise<LegionResult> {
  return call("legion_rule_set_enabled", { id, enabled }, () =>
    mock.mockSetRuleEnabled(id, enabled),
  );
}

export function legionRunRule(id: string): Promise<LegionResult> {
  return call("legion_rule_run", { id }, () => mock.mockRunRule(id));
}

export function legionSetPaused(paused: boolean): Promise<LegionResult> {
  return call("legion_pause_set", { paused }, () => mock.mockSetPaused(paused));
}

export function legionSetPowerMode(mode: PowerMode): Promise<LegionResult> {
  return call("legion_power_set", { mode }, () => mock.mockSetPowerMode(mode));
}

export function legionSetKbdLight(on: boolean, brightness: number): Promise<LegionResult> {
  return call("legion_kbd_set", { on, brightness }, () =>
    mock.mockSetKbdLight(on, brightness),
  );
}

export function legionSettings(): Promise<LegionSettings> {
  return call("legion_settings", undefined, mock.mockSettings);
}

export function legionSaveSettings(settings: LegionSettings): Promise<LegionSettings> {
  return call("legion_settings_save", { settings }, () =>
    mock.mockSaveSettings(settings),
  );
}

export function legionHistoryDay(day: string): Promise<LegionDayPayload> {
  return call("legion_history_day", { day }, () => mock.mockDay(day));
}

export function legionLogTail(lines: number): Promise<LegionLogLine[]> {
  return call("legion_log_tail", { lines }, () => mock.mockLogTail(lines));
}

export function legionPruneHistory(days: number): Promise<LegionResult> {
  return call("legion_history_prune", { days }, () => mock.mockPruneHistory(days));
}

export function legionRegisterTasks(): Promise<LegionResult> {
  return call("legion_tasks_register", undefined, mock.mockRegisterTasks);
}

export function legionUnregisterTasks(): Promise<LegionResult> {
  return call("legion_tasks_unregister", undefined, mock.mockUnregisterTasks);
}

/**
 * 仅模拟层支持：原生模式下权限由 UAC/进程令牌决定，不存在「提权命令」。
 */
export function legionElevate(): Promise<LegionResult> {
  if (backendSource === "native") {
    return Promise.resolve({
      ok: false,
      detail: "原生模式下权限由进程令牌决定，请以管理员身份重新启动应用",
    });
  }
  return mock.mockSetElevated(true);
}

/** 事件记录里出现过的日期（本地时区），倒序；供历史页的日期选择。 */
export function legionKnownDays(events: readonly LegionEventRecord[]): string[] {
  const keys = new Set(events.map((event) => dayKeyOf(event.at)));
  return [...keys].sort().reverse();
}
