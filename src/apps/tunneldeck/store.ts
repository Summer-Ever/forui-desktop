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
/** 上一次写入状态的快照指纹；未变化时轮询不 commit（不触发重渲染）。 */
let lastSnapshotFingerprint: string | null = null;

function snapshotFingerprint(snapshot: {
  tunnels: unknown;
  settings: unknown;
  cloudflared: unknown;
}): string {
  return JSON.stringify([snapshot.tunnels, snapshot.settings, snapshot.cloudflared]);
}

/** 日志行的廉价指纹：条数 + 首尾 id/at，不做全量序列化。 */
let lastLogsFingerprint: string | null = null;

function logsFingerprint(lines: readonly RuntimeLogLine[]): string {
  if (lines.length === 0) return "0";
  const first = lines[0];
  const last = lines[lines.length - 1];
  return `${lines.length}|${first.id}|${first.at}|${last.id}|${last.at}`;
}

/**
 * page-outlet.tsx 在子页浮层打开期间广播的挂起事件名（见
 * src/components/page-outlet.tsx 的 `PARENT_SUSPENDED_EVENT`）。
 * 这里只按字面量订阅，避免 store 反向依赖组件模块。
 */
const PARENT_SUSPENDED_EVENT = "page-outlet:parent-suspended";

/**
 * 当前被浮层挂起的 tunneldeck 父页路径集合。挂起期间不启动/立即停止 2 秒轮询，
 * 浮层关闭（suspended === false）后按原节奏恢复。
 */
const suspendedParents = new Set<string>();
let suspendListenerAttached = false;

/** 只有 tunneldeck 自己的父页才与本 store 相关。 */
function isOwnParentPath(path: unknown): path is string {
  return typeof path === "string" && path.startsWith("/tunneldeck");
}

function onParentSuspended(event: Event): void {
  const detail = (
    event as CustomEvent<{ parentPath?: string | null; suspended?: boolean }>
  ).detail;
  const parentPath = detail?.parentPath ?? null;
  if (!isOwnParentPath(parentPath)) return;
  if (detail?.suspended) suspendedParents.add(parentPath);
  else suspendedParents.delete(parentPath);
  syncPolling();
}

/**
 * 订阅重新建立时（首个子订阅者）从 DOM 补齐当前挂起状态：
 * page-outlet 会在父页容器上打 `data-suspended` / `data-parent-path`，
 * 这样即使错过了事件派发也不会在浮层打开期间恢复轮询。
 */
function detectSuspendedFromDom(): void {
  if (typeof document === "undefined") return;
  const nodes = document.querySelectorAll(
    '[data-suspended="true"][data-parent-path]',
  );
  nodes.forEach((node) => {
    const path = node.getAttribute("data-parent-path");
    if (isOwnParentPath(path)) suspendedParents.add(path);
  });
}

function startPolling(): void {
  if (pollTimer !== null || typeof window === "undefined") return;
  // 父页被浮层挂起：不启动定时器（恢复时由 syncPolling 统一启动）。
  if (suspendedParents.size > 0) return;
  pollTimer = window.setInterval(() => {
    if (typeof document !== "undefined" && document.hidden) return;
    void refresh();
  }, 2000);
}

function stopPolling(): void {
  if (pollTimer === null) return;
  window.clearInterval(pollTimer);
  pollTimer = null;
}

/**
 * 定时器的唯一收敛点：只有「有订阅者且没有父页被挂起」时才允许存在一条轮询。
 * startPolling 自带 `pollTimer !== null` 守卫，所以恢复后不会累积第二条。
 */
function syncPolling(): void {
  if (listeners.size === 0 || suspendedParents.size > 0) stopPolling();
  else startPolling();
}

async function refresh(): Promise<void> {
  if (refreshing) return;
  refreshing = true;
  try {
    const snapshot = await getBackend().snapshot();
    const fingerprint = snapshotFingerprint(snapshot);
    // 指纹未变且没有需要收敛的状态/错误：不 commit（不触发订阅者重渲染）。
    if (
      fingerprint === lastSnapshotFingerprint &&
      state.status === "ready" &&
      state.error === null
    ) {
      return;
    }
    lastSnapshotFingerprint = fingerprint;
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
    lastSnapshotFingerprint = null;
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
  if (listeners.size === 1 && typeof window !== "undefined") {
    detectSuspendedFromDom();
    if (!suspendListenerAttached) {
      window.addEventListener(PARENT_SUSPENDED_EVENT, onParentSuspended);
      suspendListenerAttached = true;
    }
  }
  ensureLoaded();
  syncPolling();
  return () => {
    listeners.delete(listener);
    if (listeners.size === 0) {
      stopPolling();
      if (suspendListenerAttached && typeof window !== "undefined") {
        window.removeEventListener(PARENT_SUSPENDED_EVENT, onParentSuspended);
        suspendListenerAttached = false;
      }
      // 最后一个订阅者卸载后丢弃挂起状态，避免残留标记永久挡住后续轮询。
      suspendedParents.clear();
    }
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
          lastLogsFingerprint = logsFingerprint(lines);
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
      lastLogsFingerprint = null;
      commit({ logsFor: id, logsStatus: "loading", logsError: null });
    }
    try {
      const lines = await getBackend().readLog(id, LOG_FETCH_LIMIT);
      if (state.logsFor !== id) return;
      const fingerprint = logsFingerprint(lines);
      // 指纹未变且状态已就绪：不 commit（轮询不再触发整页重渲染）。
      if (
        fingerprint === lastLogsFingerprint &&
        state.logsStatus === "ready" &&
        state.logsError === null
      ) {
        return;
      }
      lastLogsFingerprint = fingerprint;
      commit({ logs: lines, logsStatus: "ready", logsError: null });
    } catch (error) {
      if (state.logsFor !== id) return;
      lastLogsFingerprint = null;
      commit({ logsStatus: "error", logsError: messageOf(error) });
    }
  },

  async clearLogs(id: string): Promise<void> {
    await getBackend().clearLog(id);
    lastLogsFingerprint = null;
    if (state.logsFor === id) commit({ logs: [] });
  },

  logsFor(id: string | null): void {
    lastLogsFingerprint = null;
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
