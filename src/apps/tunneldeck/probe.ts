/**
 * route.service → TCP 探测目标。
 *
 * cloudflared 的 service 可以是 `http(s)://host:port`、`http_status:404`、`tcp://`、
 * `ssh://`、`unix:/path` 等。界面上的「测试连通性」只对 http(s) 有意义（真正能
 * 建立 TCP 连接的那类），其它值必须明说「不探测」，不能假装成功。
 */

export type ServiceTarget =
  | {
      kind: "tcp";
      host: string;
      port: number;
      scheme: "http" | "https";
      /** 徽标里展示的 `host:port`。 */
      label: string;
    }
  | { kind: "unsupported"; reason: string };

const DEFAULT_PORT: Record<"http" | "https", number> = {
  http: 80,
  https: 443,
};

export function parseServiceTarget(service: string): ServiceTarget {
  const raw = service.trim();
  if (!raw) return { kind: "unsupported", reason: "没有配置 service" };

  const lowered = raw.toLowerCase();
  if (lowered.startsWith("http_status")) {
    return { kind: "unsupported", reason: "http_status 直接返回状态码，没有可探测的端口" };
  }

  const scheme: "http" | "https" | null = lowered.startsWith("https://")
    ? "https"
    : lowered.startsWith("http://")
      ? "http"
      : null;
  if (!scheme) {
    const custom = /^([a-z][a-z0-9+.-]*):/i.exec(raw);
    return {
      kind: "unsupported",
      reason: custom
        ? `暂不支持探测 ${custom[1]}:// 目标（只测 http/https）`
        : "service 不是 http(s) 地址",
    };
  }

  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return { kind: "unsupported", reason: `无法解析 service：${raw}` };
  }

  const host = url.hostname.replace(/^\[|\]$/g, "");
  if (!host) return { kind: "unsupported", reason: "service 缺少主机名" };

  // `0.0.0.0` / `::` 是监听地址，不是可连接地址：探测时等价替换成本机回环。
  const probeHost = host === "0.0.0.0" ? "127.0.0.1" : host === "::" ? "::1" : host;

  const port = url.port ? Number(url.port) : DEFAULT_PORT[scheme];
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    return { kind: "unsupported", reason: `端口无效：${url.port}` };
  }

  return {
    kind: "tcp",
    host: probeHost,
    port,
    scheme,
    label: `${probeHost}:${port}`,
  };
}

/** 成功徽标文案：`可达 · 12ms`。 */
export function probeBadgeText(probe: { ok: boolean; elapsedMs: number }): string {
  return probe.ok ? `可达 · ${probe.elapsedMs}ms` : "不可达";
}
