/**
 * 后端契约 + 后端选择。
 *
 * - 真实实现：`tauri-backend.ts`，通过 `invoke` 调 Rust 命令管理 cloudflared
 *   进程、读写 YAML、tail 日志、探测运行时。
 * - 开发实现：`mock-backend.ts`，用内存状态 + localStorage 复现同一套语义。
 *
 * 只有“命令未注册”（Rust 侧还没接线）才降级到 mock；其它错误一律抛给页面，
 * 由错误条展示，避免把真实的启动失败伪装成成功。
 */
import { isTauriHost } from "@/lib/tauri-host";

import { createMockBackend } from "./mock-backend";
import { createTauriBackend } from "./tauri-backend";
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
  TunnelSnapshot,
} from "./types";

export interface DeleteTunnelOptions {
  /** 同时删除 Cloudflare 侧的隧道（需要 cert.pem 与网络）。 */
  removeRemote: boolean;
}

/** 页面只依赖这个接口；换 Rust 实现时不动 UI。 */
export interface TunnelDeckBackend {
  snapshot(): Promise<TunnelSnapshot>;
  startTunnel(id: string): Promise<TunnelInfo>;
  stopTunnel(id: string): Promise<TunnelInfo>;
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
  /** 扫描本机旧版 cloudflared 配置（只读）。 */
  scanLegacyConfigs(): Promise<ImportCandidate[]>;
  /** 导入选中的旧配置；`mode=reference` 时引用原文件、只读启动。 */
  importLegacyConfigs(
    paths: readonly string[],
    options: { mode: ImportMode },
  ): Promise<ImportReport>;
  /** 单次 TCP 可达性探测；“端口没人听”是正常结果（`ok: false`），不是异常。 */
  checkEndpoint(host: string, port: number, timeoutMs: number): Promise<TcpProbe>;
  /** 把界面上筛选后的日志落盘到 `%APPDATA%\TunnelDeck\logs\exports\`。 */
  exportLogs(id: string, content: string): Promise<LogExportResult>;
  /** 读取隧道 configPath 的磁盘原文（引用模式＝原文件，托管模式＝托管 yml）。 */
  readConfigYaml(id: string): Promise<ConfigYaml>;
  /**
   * 导出 YAML 到 `destDir\<fileName>`，返回真实落盘路径。
   * `fileName` 由前端按本地时区生成（`<隧道名>-<yyyyMMdd-HHmm>.yml`）；
   * 缺省时后端回退到 `<隧道名>-<UTC yyyymmdd>.yml`。
   */
  exportConfig(
    id: string,
    destDir: string,
    content: string,
    fileName?: string,
  ): Promise<ConfigYaml>;
  /**
   * 结束 TunnelDeck 上次运行遗留的 cloudflared 进程（分级为 leftover 的才允许）。
   * 后端会重新校验命令行，第三方进程只会出现在 `skipped` 里，不会被结束。
   */
  cleanupLeftovers(pids: readonly number[]): Promise<CleanupReport>;
}

/** Tauri 在命令未注册时抛出的错误（"Command td_xxx not found"）。 */
function isUnknownCommand(error: unknown): boolean {
  const message =
    error instanceof Error ? error.message : String(error ?? "");
  if (/\btd_[a-z_]+\b/i.test(message)) {
    return /not found|unknown|not registered|未实现|没有找到/i.test(message);
  }
  return /unknown command|command not found|not registered/i.test(message);
}

/**
 * 首次调用返回“未知命令”时永久切到 mock（仅限 Rust 未接线的开发期）；
 * 业务错误（凭据缺失、隧道不存在等）照常抛出，页面显示可操作的错误条。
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
      if (active === primary && isUnknownCommand(error)) {
        console.warn(
          "[tunneldeck] Tauri 命令尚未注册，已降级到本地 mock 后端",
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
    scanLegacyConfigs: () => run((backend) => backend.scanLegacyConfigs()),
    importLegacyConfigs: (paths, options) =>
      run((backend) => backend.importLegacyConfigs(paths, options)),
    checkEndpoint: (host, port, timeoutMs) =>
      run((backend) => backend.checkEndpoint(host, port, timeoutMs)),
    exportLogs: (id, content) =>
      run((backend) => backend.exportLogs(id, content)),
    readConfigYaml: (id) => run((backend) => backend.readConfigYaml(id)),
    exportConfig: (id, destDir, content, fileName) =>
      run((backend) => backend.exportConfig(id, destDir, content, fileName)),
    cleanupLeftovers: (pids) =>
      run((backend) => backend.cleanupLeftovers(pids)),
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
