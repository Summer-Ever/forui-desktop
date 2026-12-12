/**
 * 用途：LegionAuto 的后端模拟层——在 Rust 命令接线之前，用内存数据驱动全部页面。
 * 何时可删：src-tauri 侧 legion_* 命令全部实现并稳定后，可只保留少量演示种子数据，
 *           或整体删除并让 api.ts 直接走 invoke。
 *
 * 数据形状与源仓库一致：规则来自 rules.json，事件来自 history/mode-YYYYMMDD.csv，
 * 设置来自 settings.json（保留期 / 日志行数 / 常驻），状态来自 WMI + 计划任务查询。
 */

import {
  computeDayStats,
  dayKeyOf,
  eventsForDay,
  modeLabel,
  POWER_MODE_RAW,
  triggerLabel,
} from "./derive";
import type {
  LegionAction,
  LegionDayPayload,
  LegionEventRecord,
  LegionLogLine,
  LegionResult,
  LegionRule,
  LegionSettings,
  LegionStatus,
  PowerMode,
  TriggerId,
} from "./types";

const MOCK_DELAY_MS = 90;

function delay(): Promise<void> {
  return new Promise((resolve) => {
    window.setTimeout(resolve, MOCK_DELAY_MS);
  });
}

function atTime(base: Date, hour: number, minute: number, second = 0): string {
  return new Date(
    base.getFullYear(),
    base.getMonth(),
    base.getDate(),
    hour,
    minute,
    second,
  ).toISOString();
}

let ruleSeq = 0;

function nextRuleId(): string {
  ruleSeq += 1;
  return `rule-mock-${ruleSeq.toString(36)}-${Date.now().toString(36)}`;
}

/* ---------------------------------------------------------------- 规则种子 */

const SEED_RULES: LegionRule[] = [
  {
    id: "rule-lock-quiet",
    name: "锁屏降噪",
    enabled: true,
    trigger: "session-lock",
    exclusive: false,
    runOnStartup: false,
    note: "离座/合盖后切安静，避免风扇在会议室里转",
    actions: [
      { type: "power-mode", mode: "quiet" },
      { type: "kbd-light", on: false },
    ],
    lastHitAt: null,
  },
  {
    id: "rule-unlock-beast",
    name: "解锁野兽",
    enabled: true,
    trigger: "session-unlock",
    exclusive: false,
    runOnStartup: false,
    note: "",
    actions: [{ type: "power-mode", mode: "performance" }],
    lastHitAt: null,
  },
  {
    id: "rule-ac-off-balanced",
    name: "拔电切均衡",
    enabled: true,
    trigger: "ac-disconnect",
    exclusive: false,
    runOnStartup: false,
    note: "省电优先",
    actions: [
      { type: "power-mode", mode: "balanced" },
      { type: "kbd-light", on: false },
    ],
    lastHitAt: null,
  },
  {
    id: "rule-ac-on-beast",
    name: "插电进野兽",
    enabled: true,
    trigger: "ac-connect",
    exclusive: true,
    runOnStartup: false,
    note: "插电多为插扩展坞打游戏，独占避免被后面的规则覆盖",
    actions: [
      { type: "power-mode", mode: "performance" },
      { type: "kbd-light", on: true },
    ],
    lastHitAt: null,
  },
  {
    id: "rule-logon-sync",
    name: "登录时对齐风扇曲线",
    enabled: false,
    trigger: "logon",
    exclusive: false,
    runOnStartup: true,
    note: "需要管理员权限的命令写在这里",
    actions: [
      {
        type: "run",
        command: "C:\\Program Files (x86)\\iot_driver\\iot_driver.exe",
        args: "--quiet",
        wait: false,
      },
    ],
    lastHitAt: null,
  },
];

/* ---------------------------------------------------------------- 事件种子 */

interface SeedEvent {
  hour: number;
  minute: number;
  to: string;
  from: string | null;
  power: "AC" | "BAT";
  battery: number;
  fan1: number;
  fan2: number;
  thermalRaw: number;
  smartFanRaw: number;
  proc: string;
  title: string;
  source: string;
  kind: "switch" | "stop";
}

const SEED_EVENTS: SeedEvent[] = [
  { hour: 0, minute: 12, from: null, to: "安静模式", power: "BAT", battery: 98, fan1: 0, fan2: 0, thermalRaw: 31, smartFanRaw: 1, proc: "LockApp.exe", title: "锁屏", source: "规则「锁屏降噪」", kind: "switch" },
  { hour: 7, minute: 58, from: "安静模式", to: "野兽模式", power: "AC", battery: 100, fan1: 2100, fan2: 2080, thermalRaw: 41, smartFanRaw: 3, proc: "explorer.exe", title: "桌面", source: "规则「解锁野兽」", kind: "switch" },
  { hour: 8, minute: 36, from: "野兽模式", to: "均衡模式", power: "AC", battery: 100, fan1: 1850, fan2: 1820, thermalRaw: 46, smartFanRaw: 2, proc: "Code.exe", title: "forui_tauri - Visual Studio Code", source: "手动 · 控制面板", kind: "switch" },
  { hour: 9, minute: 24, from: "均衡模式", to: "野兽模式", power: "AC", battery: 99, fan1: 3050, fan2: 3010, thermalRaw: 62, smartFanRaw: 3, proc: "forui_tauri.exe", title: "forui_tauri", source: "外部（Fn+Q）", kind: "switch" },
  { hour: 11, minute: 2, from: "野兽模式", to: "均衡模式", power: "AC", battery: 97, fan1: 1980, fan2: 1940, thermalRaw: 48, smartFanRaw: 2, proc: "Code.exe", title: "legion-overview-page.tsx", source: "手动 · 控制面板", kind: "switch" },
  { hour: 11, minute: 47, from: "均衡模式", to: "安静模式", power: "BAT", battery: 88, fan1: 0, fan2: 0, thermalRaw: 38, smartFanRaw: 1, proc: "Code.exe", title: "legion-rules-page.tsx", source: "规则「拔电切均衡」", kind: "switch" },
  { hour: 13, minute: 5, from: "安静模式", to: "均衡模式", power: "AC", battery: 92, fan1: 1520, fan2: 1500, thermalRaw: 44, smartFanRaw: 2, proc: "Teams.exe", title: "周会 – Microsoft Teams", source: "规则「插电进野兽」", kind: "switch" },
  { hour: 14, minute: 40, from: "均衡模式", to: "野兽模式", power: "AC", battery: 95, fan1: 2880, fan2: 2840, thermalRaw: 59, smartFanRaw: 3, proc: "forui_tauri.exe", title: "forui_tauri", source: "规则「解锁野兽」", kind: "switch" },
  { hour: 16, minute: 12, from: "野兽模式", to: "均衡模式", power: "BAT", battery: 74, fan1: 1640, fan2: 1610, thermalRaw: 45, smartFanRaw: 2, proc: "Code.exe", title: "legion-history-page.tsx", source: "规则「拔电切均衡」", kind: "switch" },
  { hour: 17, minute: 30, from: "均衡模式", to: "野兽模式", power: "AC", battery: 80, fan1: 3100, fan2: 3060, thermalRaw: 64, smartFanRaw: 3, proc: "Game.exe", title: "Steam", source: "规则「插电进野兽」", kind: "switch" },
  { hour: 19, minute: 2, from: "野兽模式", to: "安静模式", power: "AC", battery: 76, fan1: 900, fan2: 880, thermalRaw: 36, smartFanRaw: 1, proc: "LockApp.exe", title: "锁屏", source: "规则「锁屏降噪」", kind: "switch" },
  { hour: 19, minute: 45, from: "安静模式", to: "野兽模式", power: "AC", battery: 76, fan1: 2600, fan2: 2560, thermalRaw: 55, smartFanRaw: 3, proc: "explorer.exe", title: "桌面", source: "规则「解锁野兽」", kind: "switch" },
  { hour: 21, minute: 18, from: "野兽模式", to: "均衡模式", power: "BAT", battery: 61, fan1: 1700, fan2: 1680, thermalRaw: 47, smartFanRaw: 2, proc: "Code.exe", title: "tsc -b", source: "手动 · 控制面板", kind: "switch" },
];

const SEED_EVENTS_YESTERDAY: SeedEvent[] = [
  { hour: 8, minute: 3, from: null, to: "均衡模式", power: "AC", battery: 100, fan1: 1600, fan2: 1580, thermalRaw: 43, smartFanRaw: 2, proc: "explorer.exe", title: "桌面", source: "规则「插电进野兽」", kind: "switch" },
  { hour: 9, minute: 40, from: "均衡模式", to: "野兽模式", power: "AC", battery: 98, fan1: 2950, fan2: 2900, thermalRaw: 60, smartFanRaw: 3, proc: "Code.exe", title: "构建全部包", source: "手动 · 控制面板", kind: "switch" },
  { hour: 12, minute: 8, from: "野兽模式", to: "均衡模式", power: "BAT", battery: 83, fan1: 1550, fan2: 1520, thermalRaw: 44, smartFanRaw: 2, proc: "Teams.exe", title: "午餐", source: "规则「拔电切均衡」", kind: "switch" },
  { hour: 13, minute: 26, from: "均衡模式", to: "野兽模式", power: "AC", battery: 90, fan1: 3050, fan2: 3000, thermalRaw: 63, smartFanRaw: 3, proc: "Game.exe", title: "黑神话：悟空", source: "规则「插电进野兽」", kind: "switch" },
  { hour: 16, minute: 55, from: "野兽模式", to: "安静模式", power: "AC", battery: 84, fan1: 820, fan2: 800, thermalRaw: 35, smartFanRaw: 1, proc: "LockApp.exe", title: "锁屏", source: "规则「锁屏降噪」", kind: "switch" },
  { hour: 17, minute: 41, from: "安静模式", to: "均衡模式", power: "AC", battery: 84, fan1: 1450, fan2: 1420, thermalRaw: 42, smartFanRaw: 2, proc: "Code.exe", title: "Code.exe", source: "规则「解锁野兽」", kind: "switch" },
  { hour: 21, minute: 9, from: "均衡模式", to: "安静模式", power: "BAT", battery: 52, fan1: 0, fan2: 0, thermalRaw: 33, smartFanRaw: 1, proc: "Code.exe", title: "睡前", source: "手动 · 命令行", kind: "switch" },
  { hour: 23, minute: 41, from: "安静模式", to: "安静模式", power: "BAT", battery: 44, fan1: 0, fan2: 0, thermalRaw: 30, smartFanRaw: 1, proc: "System", title: "记录器停止", source: "记录器", kind: "stop" },
];

function buildEvents(now: Date): LegionEventRecord[] {
  const today = dayKeyOf(now);
  const todayEvents: LegionEventRecord[] = [];
  for (const seed of SEED_EVENTS) {
    const at = atTime(now, seed.hour, seed.minute, 12);
    if (Date.parse(at) > now.getTime()) continue;
    todayEvents.push(toRecord(`${today}-${seed.hour}-${seed.minute}`, at, seed));
  }
  const yesterday = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1);
  const yesterdayKey = dayKeyOf(yesterday);
  const past = SEED_EVENTS_YESTERDAY.map((seed, index) =>
    toRecord(
      `${yesterdayKey}-${seed.hour}-${seed.minute}-${index}`,
      atTime(yesterday, seed.hour, seed.minute, 12),
      seed,
    ),
  );
  return [...past, ...todayEvents];
}

function toRecord(id: string, at: string, seed: SeedEvent): LegionEventRecord {
  return {
    id,
    at,
    kind: seed.kind,
    from: seed.from,
    to: seed.to,
    power: seed.power,
    battery: seed.battery,
    fan1: seed.fan1,
    fan2: seed.fan2,
    thermalRaw: seed.thermalRaw,
    smartFanRaw: seed.smartFanRaw,
    proc: seed.proc,
    title: seed.title,
    source: seed.source,
  };
}

/* ---------------------------------------------------------------- 可变状态 */

let rules: LegionRule[] = SEED_RULES.map((rule) => ({ ...rule, actions: [...rule.actions] }));

let settings: LegionSettings = {
  autostartTray: true,
  pollMs: 5000,
  samplerEnabled: true,
  historyRetentionDays: 180,
  logLines: 400,
  kbdLightOn: true,
  kbdLightBrightness: 2,
};

let paused = false;
let powerMode: PowerMode = "balanced";
let elevated = false;
let loginStartup = true;
const registeredTasks = new Set<string>([
  "LegionAuto_SessionLock",
  "LegionAuto_SessionUnlock",
  "LegionAuto_Logon",
  "LegionAuto_PowerChange",
  "LegionAuto_ModeLogger",
  "LegionAuto_Tray",
  "LegionAuto_IotDriver",
  "LegionAuto_Panel",
]);

const TASKS: { name: string; label: string }[] = [
  { name: "LegionAuto_SessionLock", label: "锁屏触发" },
  { name: "LegionAuto_SessionUnlock", label: "解锁触发" },
  { name: "LegionAuto_Logon", label: "登录触发" },
  { name: "LegionAuto_PowerChange", label: "电源变化触发" },
  { name: "LegionAuto_ModeLogger", label: "性能模式记录器" },
  { name: "LegionAuto_Tray", label: "托盘控制面板" },
  { name: "LegionAuto_IotDriver", label: "键盘灯驱动" },
  { name: "LegionAuto_Panel", label: "控制面板（按需）" },
];

let events: LegionEventRecord[] = buildEvents(new Date());

function appendEvent(record: Omit<LegionEventRecord, "id">): void {
  events = [
    ...events,
    { ...record, id: `evt-${Date.now().toString(36)}-${events.length}` },
  ];
}

function liveEvent(source: string, to: string): void {
  const latest = events
    .filter((event) => dayKeyOf(event.at) === dayKeyOf(new Date()))
    .sort((a, b) => Date.parse(b.at) - Date.parse(a.at))[0];
  appendEvent({
    at: new Date().toISOString(),
    kind: "switch",
    from: latest?.to ?? null,
    to,
    power: "AC",
    battery: 78,
    fan1: 2100,
    fan2: 2080,
    thermalRaw: 45,
    smartFanRaw: POWER_MODE_RAW[powerMode],
    proc: "forui_tauri.exe",
    title: "控制面板",
    source,
  });
}

/* ---------------------------------------------------------------- 命令模拟 */

export async function mockStatus(): Promise<LegionStatus> {
  await delay();
  return {
    acOnline: true,
    powerMode,
    powerModeRaw: POWER_MODE_RAW[powerMode],
    paused,
    elevated,
    samplerRunning: settings.samplerEnabled && registeredTasks.has("LegionAuto_ModeLogger"),
    kbdLight: { on: settings.kbdLightOn, brightness: settings.kbdLightBrightness },
    batteryPercent: 78,
    fan1: 2100,
    fan2: 2080,
    thermalRaw: 45,
    smartFanRaw: POWER_MODE_RAW[powerMode],
    foregroundProc: "forui_tauri.exe",
    foregroundTitle: "LegionAuto · 控制面板",
    tasks: TASKS.map((task) => ({
      name: task.name,
      label: task.label,
      exists: registeredTasks.has(task.name),
    })),
    version: "1.2.1（移植预览）",
    dataDir: "C:\\Users\\%USER%\\AppData\\Local\\LegionAuto",
    checkedAt: new Date().toISOString(),
  };
}

export async function mockRules(): Promise<LegionRule[]> {
  await delay();
  return rules.map((rule) => ({ ...rule, actions: rule.actions.map((action) => ({ ...action })) }));
}

export async function mockSaveRule(rule: LegionRule): Promise<LegionRule> {
  await delay();
  const normalized: LegionRule = {
    ...rule,
    id: rule.id || nextRuleId(),
    name: rule.name.trim() || "未命名规则",
    actions: rule.actions.map((action) => ({ ...action })),
  };
  const index = rules.findIndex((item) => item.id === normalized.id);
  if (index >= 0) rules = rules.map((item) => (item.id === normalized.id ? normalized : item));
  else rules = [...rules, normalized];
  return normalized;
}

export async function mockDeleteRule(id: string): Promise<LegionResult> {
  await delay();
  const target = rules.find((rule) => rule.id === id);
  if (!target) return { ok: false, detail: "规则已不存在，请刷新" };
  rules = rules.filter((rule) => rule.id !== id);
  return { ok: true, detail: `已删除规则「${target.name}」` };
}

export async function mockSetRuleEnabled(id: string, enabled: boolean): Promise<LegionResult> {
  await delay();
  const target = rules.find((rule) => rule.id === id);
  if (!target) return { ok: false, detail: "规则已不存在，请刷新" };
  rules = rules.map((rule) => (rule.id === id ? { ...rule, enabled } : rule));
  return { ok: true, detail: `规则「${target.name}」已${enabled ? "启用" : "停用"}` };
}

export async function mockRunRule(id: string): Promise<LegionResult> {
  await delay();
  const target = rules.find((rule) => rule.id === id);
  if (!target) return { ok: false, detail: "规则已不存在，请刷新" };
  if (!target.actions.length) return { ok: false, detail: "规则至少需要一个动作" };
  rules = rules.map((rule) =>
    rule.id === id ? { ...rule, lastHitAt: new Date().toISOString() } : rule,
  );
  const lastMode = [...target.actions]
    .reverse()
    .find((action): action is Extract<LegionAction, { type: "power-mode" }> => action.type === "power-mode");
  if (lastMode) powerMode = lastMode.mode;
  liveEvent(`手动 · 规则「${target.name}」`, lastMode ? `${modeLabel(lastMode.mode)}模式` : target.name);
  return {
    ok: true,
    detail: `已执行「${target.name}」的 ${target.actions.length} 个动作（模拟）`,
  };
}

export async function mockSetPaused(next: boolean): Promise<LegionResult> {
  await delay();
  paused = next;
  return { ok: true, detail: next ? "已暂停自动化，规则将被跳过" : "已恢复自动化" };
}

export async function mockSetPowerMode(mode: PowerMode): Promise<LegionResult> {
  await delay();
  if (!elevated) {
    // 源仓库：非管理员时 WMI 写入会失败，这里同样给出可解释的失败。
    return { ok: false, detail: "切换失败：需要管理员权限（WMI SetSmartFanMode 被拒绝）" };
  }
  powerMode = mode;
  liveEvent("手动 · 控制面板", `${modeLabel(mode)}模式`);
  return { ok: true, detail: `已切换到${modeLabel(mode)}模式（原始值 ${POWER_MODE_RAW[mode]}）` };
}

/** 演示用：允许页面在模拟模式下「提权」，否则手动切换永远失败。 */
export async function mockSetElevated(next: boolean): Promise<LegionResult> {
  await delay();
  elevated = next;
  return { ok: true, detail: next ? "已以管理员身份重新读取（模拟）" : "已降回普通权限（模拟）" };
}

export async function mockSetKbdLight(on: boolean, brightness: number): Promise<LegionResult> {
  await delay();
  settings = { ...settings, kbdLightOn: on, kbdLightBrightness: brightness };
  const level = ["关", "低", "中", "高"][brightness] ?? "关";
  return {
    ok: true,
    detail: on ? `键盘灯已打开（${level}亮度，模拟）` : "键盘灯已关闭（模拟）",
  };
}

export async function mockSettings(): Promise<LegionSettings> {
  await delay();
  return { ...settings };
}

export async function mockSaveSettings(next: LegionSettings): Promise<LegionSettings> {
  await delay();
  settings = { ...settings, ...next };
  if (loginStartup !== settings.autostartTray) loginStartup = settings.autostartTray;
  return { ...settings };
}

export async function mockDay(day: string): Promise<LegionDayPayload> {
  await delay();
  const dayEvents = eventsForDay(events, day);
  return { events: dayEvents, stats: computeDayStats(events, day) };
}

export function mockKnownDays(): string[] {
  const keys = new Set(events.map((event) => dayKeyOf(event.at)));
  return [...keys].sort().reverse();
}

export async function mockLogTail(lines: number): Promise<LegionLogLine[]> {
  await delay();
  const now = new Date();
  const seeds: { minute: number; level: "info" | "warn" | "error"; scope: string; message: string }[] = [
    { minute: 42, level: "info", scope: "记录器", message: "采样 #18240 mode=2 风扇 2100/2080 温度 45℃" },
    { minute: 39, level: "info", scope: "规则", message: "命中「解锁野兽」→ 切换 野兽模式" },
    { minute: 38, level: "info", scope: "WMI", message: "SetSmartFanMode(3) ReturnValue=0" },
    { minute: 35, level: "warn", scope: "键盘灯", message: "KbdLightService 未响应，跳过开灯动作" },
    { minute: 30, level: "info", scope: "计划任务", message: "LegionAuto_ModeLogger 运行中（PID 18824）" },
    { minute: 24, level: "info", scope: "规则", message: "命中「插电进野兽」(exclusive) → 跳过后续 2 条规则" },
    { minute: 18, level: "error", scope: "规则", message: "动作 run 失败：exit=9009（命令不存在）" },
    { minute: 12, level: "info", scope: "面板", message: "控制面板已打开，tab=历史" },
    { minute: 6, level: "info", scope: "设置", message: "historyRetentionDays=180 logLines=400" },
    { minute: 2, level: "warn", scope: "权限", message: "当前非管理员，性能模式读取回退到 state.json 缓存" },
  ];
  return seeds
    .map((seed, index) => {
      const at = new Date(now.getTime() - (index + 1) * 61_000 - seed.minute * 1000);
      return {
        id: `log-${index}`,
        at: at.toISOString(),
        level: seed.level,
        scope: seed.scope,
        message: seed.message,
      };
    })
    .slice(0, Math.max(1, Math.min(lines, seeds.length)));
}

export async function mockPruneHistory(days: number): Promise<LegionResult> {
  await delay();
  if (days <= 0) return { ok: true, detail: "保留策略为永久，未删除任何文件" };
  return { ok: true, detail: `已删除 0 个历史文件（模拟；保留最近 ${days} 天）` };
}

export async function mockRegisterTasks(): Promise<LegionResult> {
  await delay();
  if (!elevated) return { ok: false, detail: "注册计划任务需要管理员权限" };
  TASKS.forEach((task) => registeredTasks.add(task.name));
  return { ok: true, detail: `已注册 ${TASKS.length} 个计划任务（模拟）` };
}

export async function mockUnregisterTasks(): Promise<LegionResult> {
  await delay();
  if (!elevated) return { ok: false, detail: "删除计划任务需要管理员权限" };
  registeredTasks.clear();
  return { ok: true, detail: "已删除全部计划任务（模拟，数据目录保留）" };
}

/** 供规则页展示「触发器 → 目标模式」的一句话摘要。 */
export function ruleTargetText(trigger: TriggerId, actions: readonly LegionAction[]): string {
  const modeAction = actions.find(
    (action): action is Extract<LegionAction, { type: "power-mode" }> => action.type === "power-mode",
  );
  const target = modeAction ? `${modeLabel(modeAction.mode)}模式` : "无模式动作";
  return `${triggerLabel(trigger)} → ${target}`;
}
