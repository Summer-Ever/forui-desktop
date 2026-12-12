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

#[derive(Serialize, Deserialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct CloudflaredStatus {
    pub path: Option<String>,
    pub version: Option<String>,
    pub source: CloudflaredSource,
    pub ready: bool,
    pub cert_exists: bool,
    pub login_state: LoginState,
    pub external_processes: u32,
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
