/**
 * 用途：LegionAuto 移植层的数据契约 —— 电源/性能模式/键盘灯状态、规则、事件记录、设置。
 * 何时可删：LegionAuto 页面整体下线时，与 src/apps/legion 一起删除。
 *
 * 字段全部对齐源仓库（app/src/{rules,triggers,wmi,history}.js 与
 * app/src/tray/{Rules,History}.cs）的语义，命名改为 TS 惯用的 camelCase。
 */

/** 性能模式：对应 LLT/联想 WMI 的 1/2/3（见源 wmi.js POWER_MODES）。 */
export type PowerMode = "quiet" | "balanced" | "performance";

/** 规则触发器：源 rules.js TRIGGERS 全量 6 个。 */
export type TriggerId =
  | "session-lock"
  | "session-unlock"
  | "logon"
  | "ac-connect"
  | "ac-disconnect"
  | "manual";

/** 规则动作类型：power-mode / run 为源仓库原样，kbd-light 为源仓库「外部命令开关键盘灯」的显式化。 */
export type ActionType = "power-mode" | "run" | "kbd-light";

export interface PowerModeAction {
  type: "power-mode";
  mode: PowerMode;
}

export interface RunAction {
  type: "run";
  command: string;
  args: string;
  /** false = 不等待退出（源 run wait===false 时 detach）。 */
  wait: boolean;
}

export interface KbdLightAction {
  type: "kbd-light";
  on: boolean;
}

export type LegionAction = PowerModeAction | RunAction | KbdLightAction;

export interface LegionRule {
  id: string;
  name: string;
  enabled: boolean;
  trigger: TriggerId;
  /** 命中后不再执行后续规则（源 TriggerDoc.exclusive）。 */
  exclusive: boolean;
  /** 登录事件时是否也执行（源 logon && runOnStartup）。 */
  runOnStartup: boolean;
  note: string;
  actions: LegionAction[];
  /** 最近一次命中的 ISO 时间；从未命中为 null。 */
  lastHitAt: string | null;
}

export interface LegionSettings {
  /** 开机常驻：登录时自动启动托盘控制面板。 */
  autostartTray: boolean;
  /** 状态轮询间隔（毫秒）。 */
  pollMs: number;
  /** 性能模式记录器是否随登录启动（源 LegionAuto_ModeLogger 计划任务）。 */
  samplerEnabled: boolean;
  /** 历史保留天数，0 = 永久保留。 */
  historyRetentionDays: number;
  /** 日志页读取的末尾行数。 */
  logLines: number;
  /** 键盘灯开关（源仓库靠外部 KbdLightService，仅开关）。 */
  kbdLightOn: boolean;
  /** 键盘灯亮度档位 0..3（0 关 / 1 低 / 2 中 / 3 高）。 */
  kbdLightBrightness: number;
}

export interface LegionTaskState {
  /** 计划任务名，如 LegionAuto_SessionLock。 */
  name: string;
  /** 中文说明。 */
  label: string;
  exists: boolean;
}

export interface LegionKeyboardLight {
  on: boolean;
  brightness: number;
}

export interface LegionStatus {
  /** null = 读取失败（源 wmi.js isAcOnline 返回 null）。 */
  acOnline: boolean | null;
  powerMode: PowerMode | null;
  /** 原始值 1/2/3/4（模式校准用）。 */
  powerModeRaw: number | null;
  /** 自动化是否被暂停（源 PAUSE_FILE 存在）。 */
  paused: boolean;
  /** 当前进程是否管理员（WMI 读写需要）。 */
  elevated: boolean;
  samplerRunning: boolean;
  kbdLight: LegionKeyboardLight;
  batteryPercent: number | null;
  fan1: number | null;
  fan2: number | null;
  thermalRaw: number | null;
  smartFanRaw: number | null;
  foregroundProc: string;
  foregroundTitle: string;
  tasks: LegionTaskState[];
  version: string;
  dataDir: string;
  /** 本次采样的 ISO 时间。 */
  checkedAt: string;
}

export type LegionEventKind = "switch" | "stop" | "start";

export interface LegionEventRecord {
  id: string;
  /** ISO 时间。 */
  at: string;
  kind: LegionEventKind;
  from: string | null;
  to: string;
  power: "AC" | "BAT" | null;
  battery: number | null;
  fan1: number | null;
  fan2: number | null;
  thermalRaw: number | null;
  smartFanRaw: number | null;
  proc: string;
  title: string;
  /** 来源归因：规则名 / 手动 / 命令行 / 外部。 */
  source: string;
}

export interface LegionModeUsage {
  name: string;
  seconds: number;
  percent: number;
  segments: number;
  maxSeconds: number;
}

export interface LegionDayStats {
  /** YYYY-MM-DD（本地时区）。 */
  day: string;
  records: number;
  switches: number;
  totalSeconds: number;
  /** 最后一条记录距今小时数，>12 提示「最后一段可能未计入」。 */
  staleHours: number;
  first: string | null;
  last: string | null;
  modes: LegionModeUsage[];
}

export type LegionLogLevel = "info" | "warn" | "error";

export interface LegionLogLine {
  id: string;
  /** ISO 时间。 */
  at: string;
  level: LegionLogLevel;
  scope: string;
  message: string;
}

/** 后端命令的统一返回（源仓库大量 { ok, detail } 结果）。 */
export interface LegionResult {
  ok: boolean;
  detail: string;
}

export interface LegionDayPayload {
  events: LegionEventRecord[];
  stats: LegionDayStats;
}

/** native = 真正调到了 Rust 命令；mock = 命令未接线或非 Tauri 环境，用本地模拟数据。 */
export type LegionBackendSource = "native" | "mock" | "unknown";
