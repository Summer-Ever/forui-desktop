/**
 * 用途：LegionAuto 对 Rust 后端的调用封装 —— 16 个 legion_* 命令全部接原生实现
 *       （src-tauri/src/legionauto/commands.rs），不做 mock 降级：非 Tauri 宿主
 *       会直接报错，避免把模拟数据当成真实读数展示。
 * 何时可删：LegionAuto 页面整体下线时，与 src/apps/legion 一起删除。
 *
 * 命令契约（参数名 camelCase，Tauri 自动映射到 Rust snake_case 形参）：
 *
 *   legion_status()                    → LegionStatus
 *   legion_relaunch_elevated()         → LegionResult（用户确认 UAC 后重启）
 *   legion_rules()                      → LegionRule[]
 *   legion_rule_save(rule)              → LegionResult
 *   legion_rule_delete(id)              → LegionResult
 *   legion_rule_set_enabled(id, on)     → LegionResult
 *   legion_rule_run(id)                 → LegionResult
 *   legion_pause_set(paused)            → LegionResult
 *   legion_power_set(mode)              → LegionResult（能力不足时 ok:false + 原因）
 *   legion_kbd_set(on, brightness)      → LegionResult（同上）
 *   legion_settings()                   → LegionSettings
 *   legion_settings_save(settings)      → LegionResult
 *   legion_history_day(day)             → LegionEventRecord[]（按本地日过滤在 TS 侧做）
 *   legion_log_tail(lines)              → LegionLogLine[]
 *   legion_history_prune(days)          → LegionResult
 *   legion_tasks_register()             → LegionResult
 *   legion_tasks_unregister()           → LegionResult
 */

import { invoke } from "@tauri-apps/api/core";

import { isTauriHost } from "@/lib/tauri-host";

import { dayKeyOf } from "./derive";
import type {
  LegionBackendSource,
  LegionEventRecord,
  LegionLogLine,
  LegionResult,
  LegionRule,
  LegionSettings,
  LegionStatus,
  PowerMode,
} from "./types";

let backendSource: LegionBackendSource = "unknown";

/** 最近一次调用是否落在原生命令：页面用它在标题旁显示数据来源。 */
export function legionBackendSource(): LegionBackendSource {
  return backendSource;
}

function errorText(error: unknown): string {
  if (error instanceof Error) return error.message;
  if (typeof error === "string") return error;
  try {
    return JSON.stringify(error);
  } catch {
    return String(error);
  }
}

/**
 * 统一调用入口：只走原生。命令缺失/宿主不支持都是真错误——
 * 页面据此显示错误态，而不是退回假数据。
 */
async function call<T>(command: string, args?: Record<string, unknown>): Promise<T> {
  if (!isTauriHost()) {
    throw new Error(`LegionAuto 需要 Tauri 宿主才能调用 ${command}（浏览器预览没有电源/电量接口）`);
  }
  try {
    const value = await invoke<T>(command, args);
    backendSource = "native";
    return value;
  } catch (error) {
    throw new Error(`${command} 调用失败：${errorText(error)}`);
  }
}

export function legionStatus(): Promise<LegionStatus> {
  return call<LegionStatus>("legion_status");
}

export function legionRelaunchElevated(): Promise<LegionResult> {
  return call<LegionResult>("legion_relaunch_elevated");
}

export function legionRules(): Promise<LegionRule[]> {
  return call<LegionRule[]>("legion_rules");
}

export function legionSaveRule(rule: LegionRule): Promise<LegionResult> {
  return call<LegionResult>("legion_rule_save", { rule });
}

export function legionDeleteRule(id: string): Promise<LegionResult> {
  return call<LegionResult>("legion_rule_delete", { id });
}

export function legionSetRuleEnabled(id: string, enabled: boolean): Promise<LegionResult> {
  return call<LegionResult>("legion_rule_set_enabled", { id, enabled });
}

export function legionRunRule(id: string): Promise<LegionResult> {
  return call<LegionResult>("legion_rule_run", { id });
}

export function legionSetPaused(paused: boolean): Promise<LegionResult> {
  return call<LegionResult>("legion_pause_set", { paused });
}

export function legionSetPowerMode(mode: PowerMode): Promise<LegionResult> {
  return call<LegionResult>("legion_power_set", { mode });
}

export function legionSetKbdLight(on: boolean, brightness: number): Promise<LegionResult> {
  return call<LegionResult>("legion_kbd_set", { on, brightness });
}

export function legionSettings(): Promise<LegionSettings> {
  return call<LegionSettings>("legion_settings");
}

export function legionSaveSettings(settings: LegionSettings): Promise<LegionResult> {
  return call<LegionResult>("legion_settings_save", { settings });
}

/** 取全部事件；「按天」过滤与统计由 derive.ts 在本地时区完成。 */
export function legionHistoryDay(day: string): Promise<LegionEventRecord[]> {
  return call<LegionEventRecord[]>("legion_history_day", { day });
}

export function legionLogTail(lines: number): Promise<LegionLogLine[]> {
  return call<LegionLogLine[]>("legion_log_tail", { lines });
}

export function legionPruneHistory(days: number): Promise<LegionResult> {
  return call<LegionResult>("legion_history_prune", { days });
}

export function legionRegisterTasks(): Promise<LegionResult> {
  return call<LegionResult>("legion_tasks_register");
}

export function legionUnregisterTasks(): Promise<LegionResult> {
  return call<LegionResult>("legion_tasks_unregister");
}

/** 事件记录里出现过的日期（本地时区），倒序；供历史页的日期选择。 */
export function legionKnownDays(events: readonly LegionEventRecord[]): string[] {
  const keys = new Set(events.map((event) => dayKeyOf(event.at)));
  return [...keys].sort().reverse();
}
