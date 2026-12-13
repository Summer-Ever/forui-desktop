/**
 * TunnelDeck 领域模型。
 *
 * 移植自 Flutter 版的 `core/models`：Cloudflare Tunnel 的配置、运行时状态、
 * 日志行与设置。这里只放类型与常量，不引入任何 UI 依赖，便于以后整体替换成
 * Rust 命令返回的真实结构。
 */

/** cloudflared 的发现来源，与源应用的 CloudflaredSource 一一对应。 */
export type CloudflaredSource =
  | "custom"
  | "bundled"
  | "user-dir"
  | "path"
  | "missing";

/** 隧道进程的运行状态。starting / stopping 是过渡态，由后端在几秒内推进。 */
export type TunnelRunState =
  | "stopped"
  | "starting"
  | "running"
  | "stopping"
  | "error";

export type RuntimeLogLevel = "debug" | "info" | "warn" | "error";

/** 一条 ingress 规则；hostname 为空表示 catch-all 兜底规则。 */
export interface TunnelRoute {
  id: string;
  hostname: string;
  service: string;
  /** 可选路径前缀，如 `/api`；源应用在 YAML 里是 `path` 字段。 */
  path?: string;
}

/** 一个隧道的完整视图：本地配置 + 运行状态。 */
export interface TunnelInfo {
  id: string;
  name: string;
  /** Cloudflare 侧隧道 UUID；未托管的手写配置为空字符串。 */
  uuid: string;
  /** false = 从 `~/.cloudflared/config.yml` 或外部 YAML 导入的只读隧道。 */
  managed: boolean;
  /** cloudflared 使用的本地 YAML 路径。 */
  configPath: string;
  /** 凭据 JSON 路径；未托管且未显式配置时为 null。 */
  credentialsFile: string | null;
  routes: TunnelRoute[];
  autoStart: boolean;
  /** ISO 时间；未运行时为 null。 */
  startedAt: string | null;
  lastError: string | null;
  pid: number | null;
  remoteConnections: number;
  state: TunnelRunState;
  createdAt: string;
  logPath: string;
  /** 兜底 ingress 的 service；null = `http_status:404`。 */
  catchAll?: string | null;
  /** 从旧版 `config*.yml` 导入时的源文件路径；手工创建为 null。 */
  importedFrom?: string | null;
  importedAt?: string | null;
  /** 导入时的 `size:mtime` 指纹，用于幂等判定（只读展示）。 */
  importFingerprint?: string | null;
  /** 凭据 JSON 是否真的存在；false 时禁止启动。 */
  credentialsExists?: boolean;
}

/** 新建/编辑向导收集的字段。 */
export interface TunnelDraft {
  name: string;
  routes: TunnelRoute[];
  /** 创建后自动写 DNS CNAME；编辑时不可用（源应用同样只在创建时提供）。 */
  autoDns: boolean;
  autoStart: boolean;
  /** Cloudflare 隧道 UUID；留空表示本地生成（仅用于全新隧道）。 */
  uuid?: string;
  /** 凭据 JSON 路径；留空用 `%USERPROFILE%\.cloudflared\<uuid>.json`。 */
  credentialsFile?: string;
  /** 兜底 ingress service；留空表示 `http_status:404`。 */
  catchAll?: string;
}

/** 旧配置来源分类。 */
export type LegacyConfigKind = "main" | "backup" | "other";

/** 导入模式：复制到 TunnelDeck（可编辑）/ 引用原文件（只读启动）。 */
export type ImportMode = "copy" | "reference";

/** `td_scan_legacy_configs` 的返回项。 */
export interface ImportCandidate {
  path: string;
  kind: LegacyConfigKind;
  size: number;
  modifiedMs: number;
  tunnel: string | null;
  /** 由文件名推断的隧道名（与 Rust `suggest_name` 一致），用于预览卡片标题。 */
  name: string | null;
  /** 从 YAML 解析出的 tunnel UUID；`tunnel` 是它的旧别名。 */
  uuid: string | null;
  credentialsFile: string | null;
  credentialsExists: boolean;
  routes: TunnelRoute[];
  /** ingress 规则条数（不含兜底），与 `routes.length` 相同，便于直接展示。 */
  routeCount: number;
  catchAll: string | null;
  warnings: string[];
  alreadyImported: boolean;
  parseError: string | null;
  defaultSelected: boolean;
}

/** `td_read_config_yaml` / `td_export_config` 的返回项：configPath 原文。 */
export interface ConfigYaml {
  path: string;
  content: string;
  /** 原文行数（`\n` 计数口径与 Rust `lines().count()` 一致）。 */
  lines: number;
  /** 仅导出时有值：实际写入的文件路径。 */
  exportedPath: string | null;
}

/** `td_import_legacy_configs` 的返回项。 */
export interface ImportReport {
  created: number;
  updated: number;
  skipped: number;
  failed: number;
  tunnels: TunnelInfo[];
  warnings: string[];
  backupPath: string | null;
  cloudflaredPath: string | null;
  credentialsMissing: string[];
}

export const LEGACY_CONFIG_KIND_LABEL: Record<LegacyConfigKind, string> = {
  main: "主配置",
  backup: "备份",
  other: "其它",
};

/** 应用设置；由 `settings_update` 命令或本地 mock 持久化。 */
export interface TunnelDeckSettings {
  /** 空字符串 = 自动探测。 */
  cloudflaredPath: string;
  autoReconnect: boolean;
  reconnectDelaySec: number;
  launchAtLogin: boolean;
  startTunnelsOnLaunch: boolean;
  closeToTray: boolean;
  logBufferLines: number;
  confirmBeforeStop: boolean;
}

/** cloudflared 进程的归属分级：当前会话管理 / TunnelDeck 遗留 / 第三方。 */
export type CloudflaredProcessClass = "managed" | "leftover" | "external";

/** 一个 cloudflared 进程的归属明细（`snapshot.cloudflared.processes`）。 */
export interface CloudflaredProcess {
  pid: number;
  class: CloudflaredProcessClass;
  /** 能对上的隧道；第三方进程或旧版本遗留可能为 null。 */
  tunnelId: string | null;
  tunnelName: string | null;
  configPath: string | null;
  startedAt: string | null;
  /** 判定依据，界面原样展示。 */
  reason: string;
}

export interface CloudflaredStatus {
  path: string | null;
  version: string | null;
  source: CloudflaredSource;
  ready: boolean;
  certExists: boolean;
  loginState: "logged-in" | "logged-out" | "unknown";
  /** 真正的第三方 cloudflared 进程数（不含 TunnelDeck 自己启动/接管的）。 */
  externalProcesses: number;
  /** 当前 TunnelDeck 会话管理的进程数。 */
  managedProcesses: number;
  /** TunnelDeck 上次运行遗留、可一键清理的进程数。 */
  leftoverProcesses: number;
  /** 逐进程归属明细。 */
  processes: CloudflaredProcess[];
}

/** `td_cleanup_leftovers` 的返回项：结束成功的 PID + 被跳过的原因。 */
export interface CleanupReport {
  terminated: number[];
  skipped: { pid: number; reason: string }[];
}

export interface TunnelSnapshot {
  tunnels: TunnelInfo[];
  settings: TunnelDeckSettings;
  cloudflared: CloudflaredStatus;
}

/** 运行日志的一行；`stream` 区分 stdout/stderr（stderr 不一定是错误）。 */
export interface RuntimeLogLine {
  id: string;
  at: string;
  level: RuntimeLogLevel;
  stream: "stdout" | "stderr";
  message: string;
}

export const DEFAULT_SETTINGS: TunnelDeckSettings = {
  cloudflaredPath: "",
  autoReconnect: true,
  reconnectDelaySec: 10,
  launchAtLogin: false,
  startTunnelsOnLaunch: true,
  closeToTray: true,
  logBufferLines: 500,
  confirmBeforeStop: false,
};

export const CLOUDFLARED_SOURCE_LABEL: Record<CloudflaredSource, string> = {
  custom: "自定义路径",
  bundled: "应用内置",
  "user-dir": "用户目录",
  path: "系统 PATH",
  missing: "未找到",
};

export const RUN_STATE_LABEL: Record<TunnelRunState, string> = {
  stopped: "已停止",
  starting: "启动中",
  running: "运行中",
  stopping: "停止中",
  error: "异常",
};

export const LOG_LEVEL_LABEL: Record<RuntimeLogLevel, string> = {
  debug: "调试",
  info: "信息",
  warn: "警告",
  error: "错误",
};

/** 与服务地址输入框配套的常用服务模板。 */
export const SERVICE_PRESETS = [
  { value: "http://localhost:3000", label: "Web 开发服务器 · 3000" },
  { value: "http://localhost:8080", label: "本机 HTTP · 8080" },
  { value: "http://localhost:8096", label: "Jellyfin · 8096" },
  { value: "https://localhost:8443", label: "本机 HTTPS · 8443" },
  { value: "ssh://localhost:22", label: "SSH · 22" },
  { value: "rdp://localhost:3389", label: "远程桌面 · 3389" },
  { value: "http_status:404", label: "固定状态码 · 兜底" },
  { value: "unix:/run/app.sock", label: "Unix Socket" },
] as const;

/** 单次 TCP 可达性探测的结果（`td_check_endpoint`）。 */
export type TcpProbe = {
  ok: boolean;
  elapsedMs: number;
  error: string | null;
};

/** 导出筛选日志的落盘结果（`td_export_logs`）。 */
export type LogExportResult = {
  /** 绝对路径，界面直接展示。 */
  path: string;
  bytes: number;
  lines: number;
};
