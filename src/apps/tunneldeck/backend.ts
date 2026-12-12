/**
 * 后端契约 + 后端选择。
 *
 * - 真实实现：`tauri-backend.ts`，通过 `invoke` 调 Rust 命令管理 cloudflared
 *   进程、读写 YAML、tail 日志、探测运行时。
 * - 开发实现：`mock-backend.ts`，用内存状态 + localStorage 复现同一套语义。
 *
 * Rust 命令尚未接线时（`td_snapshot` 不存在），第一次调用会自动降级到 mock，
 * 并在控制台留一条警告；接线后无需改动任何页面代码。
 */
import { isTauriHost } from "@/lib/tauri-host";

import { createMockBackend } from "./mock-backend";
import { createTauriBackend } from "./tauri-backend";
import type {
  CloudflaredStatus,
  RuntimeLogLine,
  TunnelDeckSettings,
  TunnelDraft,
  TunnelInfo,
  TunnelSnapshot,
} from "./types";

export interface DeleteTunnelOptions {
  /** 同时删除 Cloudflare 侧的隧道（需要 cert.pem 与网络）。 */
  removeRemote: boolean;
}

/** 页面只依赖这个接口；换 Rust 实现时不动 UI。 */
export interface TunnelDeckBackend {
  snapshot(): Promise<TunnelSnapshot>;
  startTunnel(id: string): Promise<void>;
  stopTunnel(id: string): Promise<void>;
  createTunnel(draft: TunnelDraft): Promise<TunnelInfo>;
  updateTunnel(id: string, draft: TunnelDraft): Promise<TunnelInfo>;
  deleteTunnel(id: string, options: DeleteTunnelOptions): Promise<void>;
  setAutoStart(id: string, enabled: boolean): Promise<void>;
  readLog(id: string, limit: number): Promise<RuntimeLogLine[]>;
  clearLog(id: string): Promise<void>;
  detectCloudflared(): Promise<CloudflaredStatus>;
  setCloudflaredPath(path: string | null): Promise<CloudflaredStatus>;
  loginCloudflare(): Promise<CloudflaredStatus>;
  saveSettings(settings: TunnelDeckSettings): Promise<void>;
}

/**
 * 首次调用失败时永久切到 mock。仅用于 Rust 命令尚未实现时的平滑开发；
 * 后端已接线后，业务错误（例如隧道不存在）会正常抛出，不会被吞掉。
 */
function withMockFallback(
  primary: TunnelDeckBackend,
  fallback: TunnelDeckBackend,
): TunnelDeckBackend {
  let active: TunnelDeckBackend = primary;

  async function run<T>(
    call: (backend: TunnelDeckBackend) => Promise<T>,
  ): Promise<T> {
    try {
      return await call(active);
    } catch (error) {
      if (active === primary) {
        console.warn(
          "[tunneldeck] Tauri 后端命令不可用，已降级到本地 mock 后端",
          error,
        );
        active = fallback;
        return call(fallback);
      }
      throw error;
    }
  }

  return {
    snapshot: () => run((backend) => backend.snapshot()),
    startTunnel: (id) => run((backend) => backend.startTunnel(id)),
    stopTunnel: (id) => run((backend) => backend.stopTunnel(id)),
    createTunnel: (draft) => run((backend) => backend.createTunnel(draft)),
    updateTunnel: (id, draft) =>
      run((backend) => backend.updateTunnel(id, draft)),
    deleteTunnel: (id, options) =>
      run((backend) => backend.deleteTunnel(id, options)),
    setAutoStart: (id, enabled) =>
      run((backend) => backend.setAutoStart(id, enabled)),
    readLog: (id, limit) => run((backend) => backend.readLog(id, limit)),
    clearLog: (id) => run((backend) => backend.clearLog(id)),
    detectCloudflared: () => run((backend) => backend.detectCloudflared()),
    setCloudflaredPath: (path) =>
      run((backend) => backend.setCloudflaredPath(path)),
    loginCloudflare: () => run((backend) => backend.loginCloudflare()),
    saveSettings: (settings) =>
      run((backend) => backend.saveSettings(settings)),
  };
}

let backend: TunnelDeckBackend | null = null;

export function getBackend(): TunnelDeckBackend {
  if (backend) return backend;
  const mock = createMockBackend();
  backend = isTauriHost()
    ? withMockFallback(createTauriBackend(), mock)
    : mock;
  return backend;
}
