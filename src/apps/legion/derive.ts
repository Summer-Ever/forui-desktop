/**
 * 用途：LegionAuto 移植层的纯函数——标签映射、动作描述、时长/时间格式化、按天统计。
 * 何时可删：LegionAuto 页面整体下线时，与 src/apps/legion 一起删除。
 *
 * 这里的规则对齐源仓库：
 *   app/src/rules.js      TRIGGERS 与 describeActions
 *   app/src/tray/Rules.cs TriggerText / ModeText
 *   app/src/history.js    statsForDay / formatSpan / DEFAULT_MODE_NAMES
 */

import type {
  ActionType,
  LegionAction,
  LegionDayStats,
  LegionEventRecord,
  LegionModeUsage,
  LegionRule,
  PowerMode,
  TriggerId,
} from "./types";

export const POWER_MODE_ORDER: readonly PowerMode[] = [
  "quiet",
  "balanced",
  "performance",
];

/** 源 wmi.js POWER_MODES：quiet=1 balanced=2 performance=3。 */
export const POWER_MODE_RAW: Record<PowerMode, number> = {
  quiet: 1,
  balanced: 2,
  performance: 3,
};

/** 源 history.js DEFAULT_MODE_NAMES：原始值 → 显示名（模式校准可改）。 */
export const MODE_RAW_NAMES: Record<number, string> = {
  1: "安静模式",
  2: "均衡模式",
  3: "野兽模式",
  4: "自定义/超能",
};

export const KBD_BRIGHTNESS_LABELS: readonly string[] = ["关", "低", "中", "高", "最亮"];

export interface TriggerOption {
  value: TriggerId;
  label: string;
  hint: string;
}

export const TRIGGER_OPTIONS: readonly TriggerOption[] = [
  { value: "session-lock", label: "锁屏", hint: "Windows 会话锁定（Win+L、合盖、屏幕保护）" },
  { value: "session-unlock", label: "解锁", hint: "解锁回到桌面" },
  { value: "logon", label: "登录", hint: "登录会话建立时；另受「登录也执行」开关影响" },
  { value: "ac-connect", label: "接入电源", hint: "电池切到外接电源" },
  { value: "ac-disconnect", label: "断开电源", hint: "外接电源切到电池" },
  { value: "manual", label: "手动", hint: "仅由控制面板或命令行主动触发" },
];

export interface ActionTypeOption {
  value: ActionType;
  label: string;
  hint: string;
}

export const ACTION_TYPE_OPTIONS: readonly ActionTypeOption[] = [
  { value: "power-mode", label: "切换性能模式", hint: "调用联想 WMI 的 SetSmartFanMode" },
  { value: "lock-quiet", label: "锁屏节能与鼠标屏蔽", hint: "使用本机 Tenon Quiet，解锁自动恢复" },
  { value: "kbd-light", label: "键盘灯开关", hint: "通过本机 KbdLightService 控制外接键盘" },
];

export const MODE_LABELS: Record<PowerMode, string> = {
  quiet: "安静",
  balanced: "均衡",
  performance: "野兽",
};

export function isPowerMode(value: string): value is PowerMode {
  return POWER_MODE_ORDER.includes(value as PowerMode);
}

export function isTriggerId(value: string): value is TriggerId {
  return TRIGGER_OPTIONS.some((option) => option.value === value);
}

export function modeLabel(mode: PowerMode | null | undefined): string {
  if (!mode) return "读取失败";
  return MODE_LABELS[mode] ?? "未知";
}

/** 原始值 → 语义模式；4 或未知值返回 null（自定义/超能）。 */
export function modeFromRaw(raw: number | null | undefined): PowerMode | null {
  if (raw === 1) return "quiet";
  if (raw === 2) return "balanced";
  if (raw === 3) return "performance";
  return null;
}

export function rawModeName(raw: number | null | undefined): string {
  if (raw === null || raw === undefined) return "读取失败";
  return MODE_RAW_NAMES[raw] ?? `未知(${raw})`;
}

/** 事件 CSV 里的中文模式名 → 语义模式（自定义/超能档返回 null）。 */
export function modeFromName(name: string | null | undefined): PowerMode | null {
  if (!name) return null;
  if (name.includes("安静")) return "quiet";
  if (name.includes("均衡")) return "balanced";
  if (name.includes("野兽")) return "performance";
  return null;
}

export function triggerLabel(trigger: TriggerId | string): string {
  return TRIGGER_OPTIONS.find((option) => option.value === trigger)?.label ?? String(trigger);
}

export function actionTypeLabel(type: ActionType | string): string {
  if (type === "run") return "执行命令（已停用）";
  return ACTION_TYPE_OPTIONS.find((option) => option.value === type)?.label ?? String(type);
}

export function kbdBrightnessLabel(level: number): string {
  return KBD_BRIGHTNESS_LABELS[level] ?? KBD_BRIGHTNESS_LABELS[0];
}

/** 单条动作的中文描述，对齐源 rules.js describeActions / Rules.cs DescribeActions。 */
export function describeAction(action: LegionAction): string {
  switch (action.type) {
    case "power-mode":
      return `切换 ${modeLabel(action.mode)}模式`;
    case "run": {
      const line = [action.command, action.args].filter(Boolean).join(" ");
      return `运行 ${line || "（空命令）"}${action.wait ? "" : "（不等待）"}`;
    }
    case "lock-quiet": return "屏蔽鼠标 · 接电时关闭睿频并限制 CPU 至 40% · 解锁自动恢复";
    case "kbd-light":
      return action.on ? "打开键盘灯" : "关闭键盘灯";
    default:
      return "未知动作";
  }
}

export function describeActions(actions: readonly LegionAction[]): string {
  if (!actions.length) return "（无动作）";
  return actions.map(describeAction).join(" + ");
}

export function ruleStats(rules: readonly LegionRule[]): {
  total: number;
  enabled: number;
  exclusive: number;
} {
  return {
    total: rules.length,
    enabled: rules.filter((rule) => rule.enabled).length,
    exclusive: rules.filter((rule) => rule.exclusive).length,
  };
}

const pad2 = (value: number): string => String(value).padStart(2, "0");

/** 源 history.js formatSpan：3600s+ → 3小时05分；60s+ → 5分20秒；否则 42秒。 */
export function formatSpan(seconds: number): string {
  const total = Math.max(0, Math.round(seconds));
  if (total >= 3600) {
    return `${Math.floor(total / 3600)}小时${pad2(Math.floor((total % 3600) / 60))}分`;
  }
  if (total >= 60) {
    return `${Math.floor(total / 60)}分${pad2(total % 60)}秒`;
  }
  return `${total}秒`;
}

/** ISO → 本地 "HH:mm:ss"。 */
export function formatClock(iso: string | null | undefined): string {
  if (!iso) return "--:--";
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "--:--";
  return `${pad2(date.getHours())}:${pad2(date.getMinutes())}:${pad2(date.getSeconds())}`;
}

/** ISO → 本地 "MM-DD HH:mm"。 */
export function formatShort(iso: string | null | undefined): string {
  if (!iso) return "--";
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "--";
  return `${pad2(date.getMonth() + 1)}-${pad2(date.getDate())} ${pad2(date.getHours())}:${pad2(date.getMinutes())}`;
}

/** ISO → 本地 "YYYY-MM-DD"。 */
export function dayKeyOf(value: string | Date = new Date()): string {
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) return "";
  return `${date.getFullYear()}-${pad2(date.getMonth() + 1)}-${pad2(date.getDate())}`;
}

export function startOfDay(value: string | Date = new Date()): Date {
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) return new Date(NaN);
  return new Date(date.getFullYear(), date.getMonth(), date.getDate());
}

export function addDays(date: Date, days: number): Date {
  return new Date(date.getFullYear(), date.getMonth(), date.getDate() + days);
}

export function eventsForDay(
  events: readonly LegionEventRecord[],
  day: string,
): LegionEventRecord[] {
  return events
    .filter((event) => dayKeyOf(event.at) === day)
    .sort((a, b) => Date.parse(a.at) - Date.parse(b.at));
}

/**
 * 源 history.js statsForDay 的移植：把事件序列切成「模式段」，统计每个模式的
 * 累计时长 / 占比 / 段数 / 最长一段。最后一段用 now（或次日边界）收尾。
 */
export function computeDayStats(
  events: readonly LegionEventRecord[],
  day: string,
  now: Date = new Date(),
): LegionDayStats {
  const dayEvents = eventsForDay(events, day);
  const start = startOfDay(parseDay(day));
  const dayEnd = addDays(start, 1);
  const byName = new Map<string, LegionModeUsage>();
  let totalSeconds = 0;

  for (let index = 0; index < dayEvents.length; index += 1) {
    const current = dayEvents[index];
    if (current.kind === "stop") continue;
    const nextAt = dayEvents[index + 1]?.at;
    const end = nextAt
      ? new Date(nextAt)
      : now.getTime() < dayEnd.getTime()
        ? now
        : dayEnd;
    let seconds = (end.getTime() - Date.parse(current.at)) / 1000;
    if (!Number.isFinite(seconds) || seconds < 0) seconds = 0;
    const name = current.to || "未知";
    const usage = byName.get(name) ?? {
      name,
      seconds: 0,
      percent: 0,
      segments: 0,
      maxSeconds: 0,
    };
    usage.seconds += seconds;
    usage.segments += 1;
    usage.maxSeconds = Math.max(usage.maxSeconds, seconds);
    byName.set(name, usage);
    totalSeconds += seconds;
  }

  const modes = [...byName.values()].sort((a, b) => b.seconds - a.seconds);
  for (const usage of modes) {
    usage.percent = totalSeconds > 0 ? (usage.seconds / totalSeconds) * 100 : 0;
  }

  const lastAt = dayEvents.length ? dayEvents[dayEvents.length - 1].at : null;
  const staleHours = lastAt
    ? Math.max(0, (now.getTime() - Date.parse(lastAt)) / 3_600_000)
    : 0;

  return {
    day,
    records: dayEvents.length,
    switches: dayEvents.filter((event) => event.kind === "switch").length,
    totalSeconds,
    staleHours,
    first: dayEvents.length ? dayEvents[0].at : null,
    last: lastAt,
    modes,
  };
}

function parseDay(day: string): Date {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(day);
  if (!match) return new Date();
  return new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3]));
}

/** 今日 0 点起算的毫秒偏移 → "HH:mm"，用于时间线的密集展示。 */
export function clockOfDay(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "--:--";
  return `${pad2(date.getHours())}:${pad2(date.getMinutes())}`;
}
