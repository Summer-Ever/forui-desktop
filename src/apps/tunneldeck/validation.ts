/**
 * 新建/编辑向导的字段校验。
 *
 * 规则与源应用一致：隧道名非空且不能包含 Windows 文件名非法字符；hostname
 * 只填域名（不带协议）；service 必须是 cloudflared 支持的目标；path 必须以
 * `/` 开头；至少一条路由且 hostname+path 不能重复。
 */
import type { TunnelRoute } from "./types";

const HOSTNAME_PATTERN =
  /^(?=.{1,253}$)(?:\*\.)?(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/;

const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** 隧道 UUID：空表示本地生成；填写时必须是标准 8-4-4-4-12 格式。 */
export function validateTunnelUuid(value: string): string | null {
  const uuid = value.trim();
  if (!uuid) return null;
  if (!UUID_PATTERN.test(uuid)) {
    return "UUID 格式应为 xxxxxxxx-xxxx-xxxx-xxxx-xxxxxxxxxxxx";
  }
  return null;
}

/** 凭据文件路径：空表示用 `%USERPROFILE%\.cloudflared\<uuid>.json`。 */
export function validateCredentialsFile(value: string): string | null {
  const path = value.trim();
  if (!path) return null;
  if (!/\.json$/i.test(path)) return "凭据文件应为 cloudflared 导出的 .json";
  return null;
}

/** 兜底 ingress：空表示 `http_status:404`；填写时与 service 同规则。 */
export function validateCatchAll(value: string): string | null {
  const service = value.trim();
  if (!service) return null;
  return validateService(service);
}

export function validateTunnelName(value: string): string | null {
  const name = value.trim();
  if (!name) return "请输入隧道名称";
  if (name.length < 2) return "名称至少 2 个字符";
  if (name.length > 40) return "名称最多 40 个字符";
  if (/[\\/:*?"<>|]/.test(name)) {
    return '名称不能包含 \\ / : * ? " < > |';
  }
  return null;
}

export function validateHostname(value: string): string | null {
  const host = value.trim().toLowerCase();
  if (!host) return "请输入域名，如 app.example.com";
  if (host.includes("://")) return "只填域名，不要带 https://";
  if (!HOSTNAME_PATTERN.test(host)) {
    return "域名格式不正确（小写字母、数字、连字符与点）";
  }
  return null;
}

export function validateService(value: string): string | null {
  const service = value.trim();
  if (!service) return "请输入服务地址";
  if (/\s/.test(service)) return "服务地址不能包含空格";
  if (/^http_status:[1-5]\d\d$/.test(service)) return null;
  if (/^unix:\S+$/.test(service)) return null;
  if (!/^[a-z][a-z0-9+.-]*:\/\/\S+$/i.test(service)) {
    return "格式应为 http://host:port、tcp://host:port 或 http_status:404";
  }
  return null;
}

export function validateRoutePath(value: string): string | null {
  const path = value.trim();
  if (!path) return null;
  if (!path.startsWith("/")) return "路径必须以 / 开头";
  if (/\s/.test(path)) return "路径不能包含空格";
  return null;
}

/**
 * 路由整体校验：至少一条、半填行、重复 hostname+path。
 *
 * `allowEmpty` 用于「仅兜底」的配置：没有 hostname 路由时，只要 ingress 末尾
 * 有 catch-all service 也是合法配置（cloudflared 接受）。
 */
export function validateRoutes(
  routes: TunnelRoute[],
  options: { allowEmpty?: boolean } = {},
): string | null {
  if (routes.length === 0) {
    return options.allowEmpty ? null : "至少配置一条路由";
  }
  const seen = new Set<string>();
  for (const [index, route] of routes.entries()) {
    const hostname = route.hostname.trim().toLowerCase();
    const service = route.service.trim();
    if (!hostname && !service) {
      if (options.allowEmpty) continue;
      if (routes.length === 1) return "至少配置一条路由";
      return `第 ${index + 1} 行为空，请填写或删除`;
    }
    if (!hostname) return `第 ${index + 1} 行缺少域名`;
    if (!service) return `第 ${index + 1} 行缺少服务地址`;
    const key = `${hostname}${route.path?.trim() ?? ""}`;
    if (seen.has(key)) return `域名与路径重复：${key}`;
    seen.add(key);
  }
  return null;
}
