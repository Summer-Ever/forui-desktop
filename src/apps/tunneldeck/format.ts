/** 展示层格式化：时间、ID、YAML 预览与剪贴板。全部为纯函数，方便单测。 */
import type { RuntimeLogLine, TunnelInfo, TunnelRoute } from "./types";

const pad = (value: number) => String(value).padStart(2, "0");

/** 运行时长：`2 小时 37 分` / `18 分 42 秒`；未运行返回 `—`。 */
export function formatUptime(startedAt: string | null, now = Date.now()): string {
  if (!startedAt) return "—";
  const started = Date.parse(startedAt);
  if (Number.isNaN(started)) return "—";
  let seconds = Math.max(0, Math.floor((now - started) / 1000));
  const days = Math.floor(seconds / 86_400);
  seconds -= days * 86_400;
  const hours = Math.floor(seconds / 3_600);
  seconds -= hours * 3_600;
  const minutes = Math.floor(seconds / 60);
  seconds -= minutes * 60;
  if (days > 0) return `${days} 天 ${hours} 小时`;
  if (hours > 0) return `${hours} 小时 ${minutes} 分`;
  if (minutes > 0) return `${minutes} 分 ${seconds} 秒`;
  return `${seconds} 秒`;
}

/** `HH:mm:ss`，日志行使用。 */
export function formatClock(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "--:--:--";
  return `${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}`;
}

/** `2026-12-13 00:29`，详情页使用。 */
export function formatDateTime(iso: string | null): string {
  if (!iso) return "—";
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "—";
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(
    date.getHours(),
  )}:${pad(date.getMinutes())}`;
}

/** 源应用在只读行里把 UUID 截断到 13 个字符。 */
export function shortUuid(uuid: string): string {
  if (!uuid) return "本地配置";
  return uuid.slice(0, 13);
}

export function routeEndpoint(route: TunnelRoute): string {
  if (!route.hostname) return "兜底规则";
  return `${route.hostname}${route.path ?? ""}`;
}

export function routeLabel(route: TunnelRoute): string {
  const host = route.hostname || "catch-all";
  return `${host}${route.path ?? ""} → ${route.service}`;
}

function yamlScalar(value: string): string {
  if (/^[A-Za-z0-9_./:*@-]+$/.test(value)) return value;
  return `"${value.replace(/\\/g, "\\\\").replace(/"/g, '\\"')}"`;
}

/**
 * 生成 cloudflared 的 YAML 配置预览。
 *
 * 与源应用一致：隧道标识优先用 UUID，凭据路径可选，最后追加 catch-all 的
 * `http_status:404`。这里只用于详情页展示/复制，真正写盘由 Rust 侧负责。
 */
export function renderTunnelYaml(tunnel: TunnelInfo): string {
  const lines: string[] = [];
  lines.push(`# ${tunnel.name}`);
  if (tunnel.uuid) lines.push(`tunnel: ${tunnel.uuid}`);
  if (tunnel.credentialsFile) {
    lines.push(`credentials-file: ${yamlScalar(tunnel.credentialsFile)}`);
  }
  lines.push("ingress:");
  if (tunnel.routes.length === 0) {
    lines.push("  - service: http_status:404");
  } else {
    for (const route of tunnel.routes) {
      lines.push(`  - hostname: ${yamlScalar(route.hostname || "catch-all")}`);
      if (route.path) lines.push(`    path: ${yamlScalar(route.path)}`);
      lines.push(`    service: ${yamlScalar(route.service)}`);
    }
    lines.push("  - service: http_status:404");
  }
  return `${lines.join("\n")}\n`;
}

/** 复制到剪贴板；WebView2 与浏览器预览都走同一个 API。 */
export async function copyText(text: string): Promise<void> {
  if (!text) throw new Error("没有可复制的内容");
  if (!navigator.clipboard || typeof navigator.clipboard.writeText !== "function") {
    throw new Error("当前环境不支持剪贴板 API");
  }
  await navigator.clipboard.writeText(text);
}

export function logsToText(lines: RuntimeLogLine[]): string {
  if (lines.length === 0) return "(无日志)";
  return lines
    .map(
      (line) =>
        `${formatClock(line.at)}  ${line.level.toUpperCase().padEnd(5)}  ${line.message}`,
    )
    .join("\n");
}

/** 把输入夹到整数区间，设置页的数字输入用。 */
export function toBoundedInt(value: string, min: number, max: number, fallback: number): number {
  const parsed = Number.parseInt(value, 10);
  if (Number.isNaN(parsed)) return fallback;
  return Math.min(max, Math.max(min, parsed));
}
