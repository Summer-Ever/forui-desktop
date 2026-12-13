/**
 * 用途：LegionAuto 移植层的统一出口 —— 页面只从 "@/apps/legion" 导入，
 *       命令接线（api.ts）与数据组装（store.ts）的细节对页面不可见。
 * 何时可删：LegionAuto 页面整体下线时，与 src/apps/legion 一起删除。
 */

export type {
  ActionType,
  LegionAction,
  LegionBackendSource,
  LegionCapabilities,
  LegionDayPayload,
  LegionDayStats,
  LegionEventKind,
  LegionEventRecord,
  LegionKeyboardLight,
  LegionLogLevel,
  LegionLogLine,
  LegionModeUsage,
  LegionResult,
  LegionRule,
  LegionSettings,
  LegionStatus,
  LegionTaskState,
  PowerMode,
  TriggerId,
} from "./types";

export {
  ACTION_TYPE_OPTIONS,
  KBD_BRIGHTNESS_LABELS,
  MODE_LABELS,
  MODE_RAW_NAMES,
  POWER_MODE_ORDER,
  POWER_MODE_RAW,
  TRIGGER_OPTIONS,
  actionTypeLabel,
  addDays,
  clockOfDay,
  computeDayStats,
  dayKeyOf,
  describeAction,
  describeActions,
  eventsForDay,
  formatClock,
  formatShort,
  formatSpan,
  isPowerMode,
  isTriggerId,
  kbdBrightnessLabel,
  modeFromName,
  modeFromRaw,
  modeLabel,
  rawModeName,
  ruleStats,
  startOfDay,
  triggerLabel,
} from "./derive";

export { legionBackendSource } from "./api";

export {
  DEFAULT_POLL_MS,
  deleteLegionRule,
  patchLegionSettings,
  pruneLegionHistory,
  refreshLegion,
  refreshLegionLogs,
  registerLegionTasks,
  runLegionRule,
  saveLegionRule,
  setLegionDay,
  setLegionElevated,
  setLegionKbdLight,
  setLegionPaused,
  setLegionPowerMode,
  showLegionHint,
  toggleLegionRule,
  unregisterLegionTasks,
  useLegion,
  useLegionPolling,
} from "./store";

export type { LegionHint, LegionHintTone, LegionSnapshot } from "./store";
