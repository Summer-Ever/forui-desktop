/**
 * 本地持久化接口。
 *
 * 浏览器预览与 Tauri WebView 共用 `localStorage`；换成 Rust 侧落盘时只需把
 * 这些函数替换成 invoke，调用点不用改（页面只依赖 store）。
 */
import { seedTunnels } from "./seed";
import {
  DEFAULT_SETTINGS,
  type TunnelDeckSettings,
  type TunnelInfo,
} from "./types";

const PREFIX = "tunneldeck.v1";
const KEYS = {
  tunnels: `${PREFIX}.tunnels`,
  settings: `${PREFIX}.settings`,
  activeTunnel: `${PREFIX}.active-tunnel`,
  editingTunnel: `${PREFIX}.editing-tunnel`,
  logTunnel: `${PREFIX}.log-tunnel`,
} as const;

function storage(): Storage | null {
  if (typeof window === "undefined") return null;
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}

function readRaw(key: string): string | null {
  try {
    return storage()?.getItem(key) ?? null;
  } catch {
    return null;
  }
}

function writeRaw(key: string, value: string | null): void {
  try {
    const target = storage();
    if (!target) return;
    if (value === null) target.removeItem(key);
    else target.setItem(key, value);
  } catch (error) {
    // 存储被禁用或配额满时不应让页面崩溃；后端接线后会改为写文件。
    console.warn(`[tunneldeck] 无法写入本地存储 ${key}`, error);
  }
}

function readJson<T>(key: string): T | null {
  const raw = readRaw(key);
  if (!raw) return null;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return null;
  }
}

function writeJson(key: string, value: unknown): void {
  try {
    writeRaw(key, JSON.stringify(value));
  } catch (error) {
    console.warn(`[tunneldeck] 无法序列化 ${key}`, error);
  }
}

function looksLikeTunnel(value: unknown): value is TunnelInfo {
  if (!value || typeof value !== "object") return false;
  const tunnel = value as Partial<TunnelInfo>;
  return (
    typeof tunnel.id === "string" &&
    typeof tunnel.name === "string" &&
    Array.isArray(tunnel.routes)
  );
}

/** 进程状态不能跨重启保留：上次退出时还 running 的隧道，这次从 stopped 开始。 */
function sanitizeRuntime(tunnel: TunnelInfo): TunnelInfo {
  if (tunnel.state === "stopped") return tunnel;
  return {
    ...tunnel,
    state: "stopped",
    startedAt: null,
    pid: null,
    remoteConnections: 0,
  };
}

export function loadTunnels(): TunnelInfo[] {
  const stored = readJson<TunnelInfo[]>(KEYS.tunnels);
  if (!Array.isArray(stored)) return seedTunnels();
  return stored.filter(looksLikeTunnel).map(sanitizeRuntime);
}

export function saveTunnels(tunnels: TunnelInfo[]): void {
  writeJson(KEYS.tunnels, tunnels);
}

export function loadSettings(): TunnelDeckSettings {
  const stored = readJson<Partial<TunnelDeckSettings>>(KEYS.settings);
  if (!stored || typeof stored !== "object") return { ...DEFAULT_SETTINGS };
  const merged = { ...DEFAULT_SETTINGS, ...stored };
  return {
    ...merged,
    cloudflaredPath:
      typeof merged.cloudflaredPath === "string" ? merged.cloudflaredPath : "",
    reconnectDelaySec: Number.isFinite(merged.reconnectDelaySec)
      ? Math.min(120, Math.max(3, Math.round(merged.reconnectDelaySec)))
      : DEFAULT_SETTINGS.reconnectDelaySec,
    logBufferLines: Number.isFinite(merged.logBufferLines)
      ? Math.min(5000, Math.max(100, Math.round(merged.logBufferLines)))
      : DEFAULT_SETTINGS.logBufferLines,
  };
}

export function saveSettings(settings: TunnelDeckSettings): void {
  writeJson(KEYS.settings, settings);
}

export function loadActiveTunnelId(): string | null {
  return readRaw(KEYS.activeTunnel);
}

export function saveActiveTunnelId(id: string | null): void {
  writeRaw(KEYS.activeTunnel, id);
}

export function loadEditingTunnelId(): string | null {
  return readRaw(KEYS.editingTunnel);
}

export function saveEditingTunnelId(id: string | null): void {
  writeRaw(KEYS.editingTunnel, id);
}

export function loadLogTunnelId(): string | null {
  return readRaw(KEYS.logTunnel);
}

export function saveLogTunnelId(id: string | null): void {
  writeRaw(KEYS.logTunnel, id);
}

/** 设置页「清除本地数据」：恢复首次启动的演示状态。 */
export function resetLocalData(): void {
  const target = storage();
  if (!target) return;
  const keys: string[] = [];
  for (let index = 0; index < target.length; index += 1) {
    const key = target.key(index);
    if (key && key.startsWith("tunneldeck.")) keys.push(key);
  }
  for (const key of keys) target.removeItem(key);
}

export { KEYS as TUNNELDECK_STORAGE_KEYS };
