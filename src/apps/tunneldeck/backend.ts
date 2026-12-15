/**
 * 后端契约 + 后端选择。
 *
 * - 真实实现：`tauri-backend.ts`，通过 `invoke` 调 Rust 命令管理 cloudflared
 *   进程、读写 YAML、tail 日志、探测运行时。
 * - 开发实现：`mock-backend.ts`，用内存状态 + localStorage 复现同一套语义。
 *
 * 只有“命令未注册”（Rust 侧还没接线，Tauri 原文 `Command td_xxx not found`）
 * 才降级到 mock，且**仅限开发预览**（`import.meta.env.DEV && !isTauriHost()`）；
 * release 构建直接用 Tauri 后端，永不降级。其它错误一律抛给页面，由错误条展示，
 * 避免把真实的启动失败伪装成成功。
 */
import { isTauriHost } from "@/lib/tauri-host";
import { notify } from "@/lib/notify";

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

/**
 * Tauri 在命令未注册时抛出的原始文案，逐字匹配：
 * `Command td_xxx not found`（大小写敏感、整串锚定）。
 * 不再接受 unknown / not registered / 未实现 / 没有找到 之类的泛化文案，
 * 免得把真实的业务故障误判成“命令没接线”。
 */
const TAURI_UNKNOWN_COMMAND = /^Command td_[a-z0-9_]+ not found$/;

function isUnknownCommand(error: unknown): boolean {
  const message =
    error instanceof Error ? error.message : String(error ?? "");
  return TAURI_UNKNOWN_COMMAND.test(message.trim());
}

/** 降级发生时同时写控制台与 UI 通知通道，绝不静默。 */
function announceDegraded(error: unknown): void {
  const reason = error instanceof Error ? error.message : String(error ?? "");
  console.error(
    "[tunneldeck] Tauri 命令尚未注册，已降级到本地 mock 后端（仅开发预览）",
    error,
  );
  notify({
    destructive: true,
    title: "已降级到本地 mock 后端",
    description: `Tauri 命令未注册：${reason || "未知错误"}。当前显示的是演示数据。`,
  });
  if (typeof window !== "undefined") {
    window.dispatchEvent(
      new CustomEvent("tunneldeck:backend-degraded", {
        detail: { reason },
      }),
    );
  }
}

/**
 * 首次调用返回“未知命令”时切到 mock（仅限 `import.meta.env.DEV && !isTauriHost()`
 * 的开发预览；release 不会构造这个包装器）。业务错误（凭据缺失、隧道不存在等）
 * 照常抛出，页面显示可操作的错误条。
 *
 * `fallback` 是惰性加载器：mock-backend 只在真正降级时才被动态 import，
 * 且整段代码在 release 构建里被 `import.meta.env.DEV` 静态消除。
 */
function withMockFallback(
  primary: TunnelDeckBackend,
  fallback: () => Promise<TunnelDeckBackend>,
  /** 开发预览里根本没有 Tauri 宿主，primary 必然失败：此时任何失败都降级。 */
  hostMissing: boolean,
): TunnelDeckBackend {
  let active: TunnelDeckBackend = primary;
  let degraded = false;
  let loading: Promise<TunnelDeckBackend> | null = null;

  async function run<T>(
    call: (backend: TunnelDeckBackend) => Promise<T>,
  ): Promise<T> {
    try {
      return await call(active);
    } catch (error) {
      if (!degraded && (isUnknownCommand(error) || hostMissing)) {
        degraded = true;
        announceDegraded(error);
        loading ??= fallback();
        active = await loading;
        return call(active);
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

/** 只在开发预览里用：mock-backend 通过动态 import 加载，不进 release 主包。 */
function loadMockBackend(): Promise<TunnelDeckBackend> {
  return import("./mock-backend").then((mod) => mod.createMockBackend());
}

export function getBackend(): TunnelDeckBackend {
  if (backend) return backend;
  const primary = createTauriBackend();
  // 仅开发预览（DEV 且不在 Tauri 宿主里）允许降级；release 直接用 Tauri 后端，
  // `import.meta.env.DEV` 在生产构建里是常量 false，整段分支（含 mock 的动态
  // import）会被静态消除，产物不含 mock-backend。
  backend =
    import.meta.env.DEV && !isTauriHost()
      ? withMockFallback(primary, loadMockBackend, true)
      : primary;
  return backend;
}
