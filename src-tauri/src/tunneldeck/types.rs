//! 领域模型，字段名与 `src/apps/tunneldeck/types.ts` 一一对应（camelCase）。

use serde::{Deserialize, Serialize};

#[derive(Serialize, Deserialize, Clone, Copy, Debug, PartialEq, Eq)]
#[serde(rename_all = "lowercase")]
pub enum TunnelRunState {
    Stopped,
    Starting,
    Running,
    Stopping,
    Error,
}

#[derive(Serialize, Deserialize, Clone, Copy, Debug, PartialEq, Eq)]
#[serde(rename_all = "kebab-case")]
pub enum CloudflaredSource {
    Custom,
    Bundled,
    UserDir,
    Path,
    Missing,
}

#[derive(Serialize, Deserialize, Clone, Copy, Debug, PartialEq, Eq)]
#[serde(rename_all = "kebab-case")]
pub enum LoginState {
    LoggedIn,
    LoggedOut,
    Unknown,
}

#[derive(Serialize, Deserialize, Clone, Copy, Debug, PartialEq, Eq)]
#[serde(rename_all = "lowercase")]
pub enum LogLevel {
    Debug,
    Info,
    Warn,
    Error,
}

#[derive(Serialize, Deserialize, Clone, Copy, Debug, PartialEq, Eq)]
#[serde(rename_all = "lowercase")]
pub enum LogStream {
    Stdout,
    Stderr,
}

/// 一条 ingress 规则；hostname 为空表示 catch-all（当前模型不允许空，见 validation）。
#[derive(Serialize, Deserialize, Clone, Debug, Default, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct TunnelRoute {
    pub id: String,
    pub hostname: String,
    pub service: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub path: Option<String>,
}

#[derive(Serialize, Deserialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct TunnelInfo {
    pub id: String,
    pub name: String,
    pub uuid: String,
    pub managed: bool,
    pub config_path: String,
    pub credentials_file: Option<String>,
    pub routes: Vec<TunnelRoute>,
    pub auto_start: bool,
    pub started_at: Option<String>,
    pub last_error: Option<String>,
    pub pid: Option<u32>,
    pub remote_connections: u32,
    pub state: TunnelRunState,
    pub created_at: String,
    pub log_path: String,
    /// 兜底 ingress 的 service（未匹配任何 hostname 的请求）；缺省为 `http_status:404`。
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub catch_all: Option<String>,
    /// 从旧版 `config*.yml` 导入时的源文件路径；手工创建的隧道为 None。
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub imported_from: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub imported_at: Option<String>,
    /// 导入时的 `size:mtime` 指纹，用于幂等判定。
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub import_fingerprint: Option<String>,
    /// 凭据 JSON 是否真的在磁盘上；由 `td_snapshot` 每次探测。
    #[serde(default)]
    pub credentials_exists: bool,
}

#[derive(Serialize, Deserialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct TunnelDraft {
    pub name: String,
    pub routes: Vec<TunnelRoute>,
    #[serde(default)]
    pub auto_dns: bool,
    #[serde(default)]
    pub auto_start: bool,
    /// 用户填写的 Cloudflare 隧道 UUID；留空则本地生成（仅适用于新隧道）。
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub uuid: Option<String>,
    /// 用户填写的凭据 JSON 路径；留空则用 `%USERPROFILE%\.cloudflared\<uuid>.json`。
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub credentials_file: Option<String>,
    /// 兜底 ingress service；留空表示 `http_status:404`。
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub catch_all: Option<String>,
}

// ---------------------------------------------------------------------------
// 旧配置导入
// ---------------------------------------------------------------------------

/// 旧配置的来源分类：主配置 / 同目录备份 / 其它。
#[derive(Serialize, Deserialize, Clone, Copy, Debug, Default, PartialEq, Eq)]
#[serde(rename_all = "lowercase")]
pub enum LegacyConfigKind {
    #[default]
    Main,
    Backup,
    Other,
}

/// 导入模式：复制到 TunnelDeck（可编辑）或以原文件引用（只读启动）。
#[derive(Serialize, Deserialize, Clone, Copy, Debug, Default, PartialEq, Eq)]
#[serde(rename_all = "lowercase")]
pub enum ImportMode {
    #[default]
    Copy,
    Reference,
}

#[derive(Serialize, Deserialize, Clone, Debug, Default)]
#[serde(rename_all = "camelCase")]
pub struct ImportSelection {
    pub path: String,
}

#[derive(Serialize, Deserialize, Clone, Debug, Default)]
#[serde(rename_all = "camelCase")]
pub struct ImportOptions {
    #[serde(default)]
    pub mode: ImportMode,
}

/// 扫描结果：一个候选配置文件及其解析摘要。
#[derive(Serialize, Deserialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct ImportCandidate {
    pub path: String,
    pub kind: LegacyConfigKind,
    pub size: u64,
    pub modified_ms: u64,
    pub tunnel: Option<String>,
    /// 导入后会使用的隧道名（由文件名 + UUID 推导，供预览卡片展示）。
    pub name: Option<String>,
    /// 解析出的隧道 UUID（与 `tunnel` 同值，单独给出便于前端按 UUID 判定重复）。
    pub uuid: Option<String>,
    pub credentials_file: Option<String>,
    pub credentials_exists: bool,
    pub routes: Vec<TunnelRoute>,
    /// ingress 规则条数（不含兜底规则）。
    pub route_count: usize,
    pub catch_all: Option<String>,
    pub warnings: Vec<String>,
    pub already_imported: bool,
    pub parse_error: Option<String>,
    pub default_selected: bool,
}

/// 导入结果：计数 + 受影响隧道 + 提示。
#[derive(Serialize, Deserialize, Clone, Debug, Default)]
#[serde(rename_all = "camelCase")]
pub struct ImportReport {
    pub created: u32,
    pub updated: u32,
    pub skipped: u32,
    pub failed: u32,
    pub tunnels: Vec<TunnelInfo>,
    pub warnings: Vec<String>,
    pub backup_path: Option<String>,
    pub cloudflared_path: Option<String>,
    pub credentials_missing: Vec<String>,
}

#[derive(Serialize, Deserialize, Clone, Debug)]
#[serde(rename_all = "camelCase", default)]
pub struct TunnelDeckSettings {
    pub cloudflared_path: String,
    pub auto_reconnect: bool,
    pub reconnect_delay_sec: u32,
    pub launch_at_login: bool,
    pub start_tunnels_on_launch: bool,
    pub close_to_tray: bool,
    pub log_buffer_lines: u32,
    pub confirm_before_stop: bool,
}

impl Default for TunnelDeckSettings {
    fn default() -> Self {
        Self {
            cloudflared_path: String::new(),
            auto_reconnect: true,
            reconnect_delay_sec: 10,
            launch_at_login: false,
            start_tunnels_on_launch: true,
            close_to_tray: true,
            log_buffer_lines: 500,
            confirm_before_stop: false,
        }
    }
}

/// 受管进程账本（`managed-processes.json`）的一条记录。
///
/// 应用重启后内存里的 `Child` 就没了，只能靠这份账本认出「这个 PID 是我上次
/// 启动的 cloudflared」，从而标成「遗留」而不是吓人的「外部进程」。
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct ManagedRecord {
    pub tunnel_id: String,
    #[serde(default)]
    pub tunnel_name: String,
    pub pid: u32,
    pub config_path: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub started_at: Option<String>,
}

/// 主机 cloudflared 进程的归属分级。
#[derive(Serialize, Deserialize, Clone, Copy, Debug, PartialEq, Eq)]
#[serde(rename_all = "lowercase")]
pub enum ProcessClass {
    /// 当前 TunnelDeck 会话启动并持有（正常）。
    Managed,
    /// TunnelDeck 上次运行遗留、当前会话没有句柄（可一键清理/接管）。
    Leftover,
    /// 真正的第三方 cloudflared（含 Windows 服务），TunnelDeck 不动它。
    External,
}

/// 一个 cloudflared 进程的归属明细（`td_snapshot.cloudflared.processes`）。
#[derive(Serialize, Deserialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct DetectedProcess {
    pub pid: u32,
    pub class: ProcessClass,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub tunnel_id: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub tunnel_name: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub config_path: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub started_at: Option<String>,
    /// 面向用户的判定依据（例如「TunnelDeck 上次运行遗留」）。
    pub reason: String,
}

/// `td_cleanup_leftovers` 的执行结果。
#[derive(Serialize, Deserialize, Clone, Debug, Default)]
#[serde(rename_all = "camelCase")]
pub struct CleanupReport {
    /// 真正被结束的 PID。
    #[serde(default)]
    pub terminated: Vec<u32>,
    /// 未结束的 PID 及原因（第三方进程、已退出、结束失败等）。
    #[serde(default)]
    pub skipped: Vec<CleanupSkip>,
}

#[derive(Serialize, Deserialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct CleanupSkip {
    pub pid: u32,
    pub reason: String,
}

#[derive(Serialize, Deserialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct CloudflaredStatus {
    pub path: Option<String>,
    pub version: Option<String>,
    pub source: CloudflaredSource,
    pub ready: bool,
    pub cert_exists: bool,
    pub login_state: LoginState,
    /// 真正的第三方 cloudflared 进程数（不含 TunnelDeck 自己启动的）。
    pub external_processes: u32,
    /// 当前 TunnelDeck 会话正在管理的进程数。
    #[serde(default)]
    pub managed_processes: u32,
    /// TunnelDeck 上次运行遗留、可一键清理的进程数。
    #[serde(default)]
    pub leftover_processes: u32,
    /// 每个 cloudflared 进程的归属分级明细。
    #[serde(default)]
    pub processes: Vec<DetectedProcess>,
}

#[derive(Serialize, Deserialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct TunnelSnapshot {
    pub tunnels: Vec<TunnelInfo>,
    pub settings: TunnelDeckSettings,
    pub cloudflared: CloudflaredStatus,
}

#[derive(Serialize, Deserialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct RuntimeLogLine {
    pub id: String,
    pub at: String,
    pub level: LogLevel,
    pub stream: LogStream,
    pub message: String,
}

#[derive(Serialize, Deserialize, Clone, Debug, Default)]
#[serde(rename_all = "camelCase")]
pub struct DeleteTunnelOptions {
    #[serde(default)]
    pub remove_remote: bool,
}

/// 单次 TCP 可达性探测的结果。
///
/// `ok: false` 是正常业务结果（端口没人听 / 超时），`error` 携带系统错误文本，
/// 命令本身只有在入参非法时才返回 `Err`。
#[derive(Serialize, Deserialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct TcpProbe {
    pub ok: bool,
    pub elapsed_ms: u64,
    pub error: Option<String>,
}

/// 导出筛选后的日志的落盘结果。
#[derive(Serialize, Deserialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct LogExportResult {
    /// 绝对路径，界面上直接展示给用户。
    pub path: String,
    pub bytes: usize,
    pub lines: usize,
}

/// 隧道磁盘配置的原文（`td_read_config_yaml` / `td_export_config` 共用）。
///
/// 「复制 YAML」用它拿原文（含行数），「导出 YAML」用它回执导出位置；内容来自
/// `configPath` 指向的真实文件，不是前端按模型重新渲染的结果。
#[derive(Serialize, Deserialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct ConfigYaml {
    /// 源配置文件绝对路径。
    pub path: String,
    pub content: String,
    pub lines: usize,
    /// 仅导出命令返回：导出文件落盘位置。
    pub exported_path: Option<String>,
}
