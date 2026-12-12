/**
 * 显示格式化：与源 `lib/app/formatters.dart` + `app_zh.arb` 的文案一一对应。
 *
 * 全部走 Intl，不硬编码分隔符；数字列配合 `.num`（tabular-nums）类对齐。
 */

const BYTE_UNITS = ["B", "KB", "MB", "GB", "TB"] as const;

const dateTimeFormatter = new Intl.DateTimeFormat("zh-CN", {
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
  hour: "2-digit",
  minute: "2-digit",
});

const dateFormatter = new Intl.DateTimeFormat("zh-CN", {
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
});

/** `{count} B / KB / MB / GB`，1024 进制，KB 起保留一位小数。 */
export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes < 0) return "—";
  if (bytes < 1024) return `${Math.round(bytes)} B`;
  let value = bytes;
  let unit = 0;
  while (value >= 1024 && unit < BYTE_UNITS.length - 1) {
    value /= 1024;
    unit += 1;
  }
  const digits = value >= 100 || unit === 1 ? 0 : 1;
  return `${value.toFixed(digits)} ${BYTE_UNITS[unit]}`;
}

/** `{minutes} 分 {seconds} 秒` / `{count} 秒`，与中文 arb 一致。 */
export function formatDuration(durationMs: number | null): string {
  if (durationMs === null || !Number.isFinite(durationMs) || durationMs <= 0) {
    return "—";
  }
  const totalSeconds = Math.round(durationMs / 1000);
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  if (minutes <= 0) return `${seconds} 秒`;
  return `${minutes} 分 ${seconds} 秒`;
}

/** `{width} × {height}`；缺一维时返回 null，由调用方显示「无」。 */
export function formatDimensions(
  width: number | null,
  height: number | null,
): string | null {
  if (!width || !height) return null;
  return `${width} × ${height}`;
}

/** `2026/12/12 09:30`。0 / 非法值返回「—」。 */
export function formatDateTime(epochMs: number | null): string {
  if (!epochMs || !Number.isFinite(epochMs)) return "—";
  return dateTimeFormatter.format(new Date(epochMs));
}

/** `2026/12/12`。 */
export function formatDate(epochMs: number | null): string {
  if (!epochMs || !Number.isFinite(epochMs)) return "—";
  return dateFormatter.format(new Date(epochMs));
}

/** 「3 天前」这类相对时间，只在状态栏/索引状态里用。 */
export function formatRelative(epochMs: number | null): string {
  if (!epochMs) return "从未";
  const delta = Date.now() - epochMs;
  if (delta < 60_000) return "刚刚";
  if (delta < 3_600_000) return `${Math.floor(delta / 60_000)} 分钟前`;
  if (delta < 86_400_000) return `${Math.floor(delta / 3_600_000)} 小时前`;
  if (delta < 30 * 86_400_000) return `${Math.floor(delta / 86_400_000)} 天前`;
  return formatDate(epochMs);
}

/** 路径缩略：只保留尾部两段，避免状态栏被长路径撑开。 */
export function shortenPath(path: string, maxSegments = 2): string {
  const segments = path.split(/[\\/]/).filter(Boolean);
  if (segments.length <= maxSegments) return path;
  return `…\\${segments.slice(-maxSegments).join("\\")}`;
}

/** 百分比文案（`{percent}%`）。 */
export function formatPercent(value: number): string {
  return `${Math.round(value * 100)}%`;
}
