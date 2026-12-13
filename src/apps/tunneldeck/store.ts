/**
 * 页面共享状态。
 *
 * 没有引入状态库：用 `useSyncExternalStore`（与 `src/lib/logs.ts` 相同范式）
 * 暴露一份快照，页面通过 `actions` 触发后端调用。轮询间隔 2 秒，页面卸载时
 * 自动停止；日志页自己按更快的节奏调用 `loadLogs`。
 */
import * as React from "react";

import { getBackend, type DeleteTunnelOptions } from "./backend";
import type {
  CleanupReport,
  CloudflaredStatus,
  ConfigYaml,
  ImportCandidate,
  ImportMode,
  ImportReport,
  LogExportResult,
  RuntimeLogLine,
  TcpProbe,
  TunnelDeckSettings,
  TunnelDraft,
  TunnelInfo,
} from "./types";
import { DEFAULT_SETTINGS } from "./types";

export type DeckLoadStatus = "loading" | "ready" | "error";
export type LogLoadStatus = "idle" | "loading" | "ready" | "error";

/**
 * 日志一次从后端读取的上限。设置项 `log_buffer_lines` 只决定**渲染**多少行，
 * 所以这里固定拉满后端上限（logs.rs 的 MAX_READ_LINES = 5000），页面再按设置截断。
 */
const LOG_FETCH_LIMIT = 5000;

export interface TunnelDeckState {
  status: DeckLoadStatus;
  error: string | null;
  tunnels: TunnelInfo[];
  settings: TunnelDeckSettings;
  cloudflared: CloudflaredStatus;
  /** 日志页当前展示的隧道。 */
  logsFor: string | null;
  logs: RuntimeLogLine[];
  logsStatus: LogLoadStatus;
  logsError: string | null;
  /** 正在执行启动/停止的隧道 id。 */
  busyIds: string[];
  lastSyncedAt: number | null;
}

const INITIAL_STATE: TunnelDeckState = {
  status: "loading",
  error: null,
  tunnels: [],
  settings: { ...DEFAULT_SETTINGS },
  cloudflared: {
    path: null,
    version: null,
    source: "missing",
    ready: false,
    certExists: false,
    loginState: "unknown",
    externalProcesses: 0,
    managedProcesses: 0,
    leftoverProcesses: 0,
    processes: [],
  },
  logsFor: null,
  logs: [],
  logsStatus: "idle",
  logsError: null,
  busyIds: [],
  lastSyncedAt: null,
};

let state: TunnelDeckState = INITIAL_STATE;
const listeners = new Set<() => void>();

function commit(patch: Partial<TunnelDeckState>): void {
  state = { ...state, ...patch };
  for (const listener of listeners) listener();
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

let initialized = false;
let refreshing = false;
let pollTimer: number | null = null;

function startPolling(): void {
  if (pollTimer !== null || typeof window === "undefined") return;
  pollTimer = window.setInterval(() => {
    void refresh();
  }, 2000);
}

function stopPolling(): void {
  if (pollTimer === null) return;
  window.clearInterval(pollTimer);
  pollTimer = null;
}

async function refresh(): Promise<void> {
  if (refreshing) return;
  refreshing = true;
  try {
    const snapshot = await getBackend().snapshot();
    commit({
      status: "ready",
      error: null,
      tunnels: snapshot.tunnels,
      settings: snapshot.settings,
      cloudflared: snapshot.cloudflared,
      lastSyncedAt: Date.now(),
    });
  } catch (error) {
    const message = messageOf(error);
    // 已经有数据时保留页面，只把错误挂在 banner 上，避免轮询抖动清空列表。
    if (state.tunnels.length > 0) commit({ error: message });
    else commit({ status: "error", error: message });
  } finally {
    refreshing = false;
  }
}

function ensureLoaded(): void {
  if (initialized) return;
  initialized = true;
  void refresh();
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  ensureLoaded();
  startPolling();
  return () => {
    listeners.delete(listener);
    if (listeners.size === 0) stopPolling();
  };
}

function getSnapshot(): TunnelDeckState {
  return state;
}

export function useTunnelDeck(): TunnelDeckState {
  return React.useSyncExternalStore(subscribe, getSnapshot, getSnapshot);
}

async function runBusy<T>(id: string | null, task: () => Promise<T>): Promise<T> {
  if (id) commit({ busyIds: [...state.busyIds, id] });
  try {
    return await task();
  } finally {
    if (id) commit({ busyIds: state.busyIds.filter((item) => item !== id) });
  }
}

function tunnelById(id: string | null): TunnelInfo | null {
  if (!id) return null;
  return state.tunnels.find((tunnel) => tunnel.id === id) ?? null;
}

export const tunnelDeckActions = {
  refresh,

  /** 关掉阻塞错误条（用户确认后）。 */
  dismissError(): void {
    commit({ error: null });
  },

  async scanLegacyConfigs(): Promise<ImportCandidate[]> {
    return getBackend().scanLegacyConfigs();
  },

  async importLegacyConfigs(
    paths: readonly string[],
    mode: ImportMode,
  ): Promise<ImportReport> {
    const report = await getBackend().importLegacyConfigs(paths, { mode });
    await refresh();
    return report;
  },

  toggle(id: string): Promise<void> {
    const tunnel = tunnelById(id);
    if (!tunnel) return Promise.reject(new Error("隧道不存在"));
    const running = tunnel.state === "running" || tunnel.state === "starting";
    return runBusy(id, async () => {
      const backend = getBackend();
      if (running) await backend.stopTunnel(id);
      else await backend.startTunnel(id);
      await refresh();
    });
  },

  start(id: string): Promise<void> {
    return runBusy(id, async () => {
      await getBackend().startTunnel(id);
      await refresh();
    });
  },

  stop(id: string): Promise<void> {
    return runBusy(id, async () => {
      await getBackend().stopTunnel(id);
      await refresh();
    });
  },

  async create(draft: TunnelDraft): Promise<TunnelInfo> {
    const tunnel = await getBackend().createTunnel(draft);
    await refresh();
    return tunnel;
  },

  async update(id: string, draft: TunnelDraft): Promise<TunnelInfo> {
    const tunnel = await getBackend().updateTunnel(id, draft);
    await refresh();
    return tunnel;
  },

  async remove(
    ids: readonly string[],
    options: DeleteTunnelOptions,
  ): Promise<void> {
    const backend = getBackend();
    for (const id of ids) await backend.deleteTunnel(id, options);
    await refresh();
  },

  setAutoStart(id: string, enabled: boolean): Promise<void> {
    return runBusy(id, async () => {
      await getBackend().setAutoStart(id, enabled);
      await refresh();
    });
  },

  async saveSettings(next: TunnelDeckSettings): Promise<void> {
    await getBackend().saveSettings(next);
    commit({ settings: { ...next } });
    await refresh();
  },

  async detectCloudflared(): Promise<CloudflaredStatus> {
    const cloudflared = await getBackend().detectCloudflared();
    commit({ cloudflared });
    return cloudflared;
  },

  async setCloudflaredPath(path: string | null): Promise<CloudflaredStatus> {
    const cloudflared = await getBackend().setCloudflaredPath(path);
    commit({ cloudflared });
    await refresh();
    return cloudflared;
  },

  async loginCloudflare(): Promise<CloudflaredStatus> {
    const cloudflared = await getBackend().loginCloudflare();
    commit({ cloudflared });
    return cloudflared;
  },

  /**
   * 结束 TunnelDeck 上次运行遗留的 cloudflared 进程。
   * 清理后立刻刷新快照（横幅/计数/行状态），并重读正在查看的日志——
   * 被结束的进程不会再写新行，但清理本身会改变日志尾部。
   */
  async cleanupLeftovers(pids: readonly number[]): Promise<CleanupReport> {
    const report = await getBackend().cleanupLeftovers(pids);
    await refresh();
    const viewing = state.logsFor;
    if (viewing) {
      try {
        const lines = await getBackend().readLog(viewing, LOG_FETCH_LIMIT);
        if (state.logsFor === viewing) {
          commit({ logs: lines, logsStatus: "ready", logsError: null });
        }
      } catch {
        // 日志刷新失败不影响清理结果，下一页轮询会补上。
      }
    }
    return report;
  },

  async loadLogs(id: string, silent = false): Promise<void> {
    if (!silent || state.logsFor !== id) {
      commit({ logsFor: id, logsStatus: "loading", logsError: null });
    }
    try {
      const lines = await getBackend().readLog(id, LOG_FETCH_LIMIT);
      if (state.logsFor !== id) return;
      commit({ logs: lines, logsStatus: "ready", logsError: null });
    } catch (error) {
      if (state.logsFor !== id) return;
      commit({ logsStatus: "error", logsError: messageOf(error) });
    }
  },

  async clearLogs(id: string): Promise<void> {
    await getBackend().clearLog(id);
    if (state.logsFor === id) commit({ logs: [] });
  },

  logsFor(id: string | null): void {
    commit({ logsFor: id, logs: [], logsStatus: "idle", logsError: null });
  },

  /**
   * 探一次路由的 `host:port`。结果属于单个表格行，故意不写进全局状态，
   * 避免一次探测把整个 deck 重新渲染。
   */
  async checkEndpoint(
    host: string,
    port: number,
    timeoutMs = 3000,
  ): Promise<TcpProbe> {
    return getBackend().checkEndpoint(host, port, timeoutMs);
  },

  async exportLogs(id: string, content: string): Promise<LogExportResult> {
    return getBackend().exportLogs(id, content);
  },

  /** 读取 configPath 的磁盘原文（复制 YAML 用）。 */
  async readConfigYaml(id: string): Promise<ConfigYaml> {
    return getBackend().readConfigYaml(id);
  },

  /** 把 YAML 写到 destDir\<fileName>（缺省 <name>-<UTC yyyymmdd>.yml）。 */
  async exportConfig(
    id: string,
    destDir: string,
    content: string,
    fileName?: string,
  ): Promise<ConfigYaml> {
    return getBackend().exportConfig(id, destDir, content, fileName);
  },
};

export { tunnelById as findDeckTunnel };
