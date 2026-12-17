//! 状态、路径、JSON 落盘、校验与时间/ID 小工具。

use std::collections::{HashMap, HashSet};
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::{Mutex, MutexGuard, OnceLock};
use std::time::{Instant, SystemTime, UNIX_EPOCH};

use serde::de::DeserializeOwned;
use serde::Serialize;

use super::types::{
    CloudflaredStatus, ManagedRecord, TunnelDeckSettings, TunnelDraft, TunnelInfo,
    TunnelRunState, TunnelRoute,
};

#[cfg(windows)]
use super::limited::LimitedChild;

/// 当前 Tenon 直接持有的 cloudflared 子进程。
#[cfg(windows)]
pub enum ManagedChild {
    Normal(std::process::Child),
    Limited(LimitedChild),
}

#[cfg(windows)]
impl ManagedChild {
    pub fn try_wait_code(&mut self) -> std::io::Result<Option<Option<i32>>> {
        match self {
            Self::Normal(child) => match child.try_wait()? {
                Some(status) => Ok(Some(status.code())),
                None => Ok(None),
            },
            Self::Limited(child) => child.try_wait_code(),
        }
    }
}

#[cfg(not(windows))]
pub type ManagedChild = std::process::Child;

pub const CREATE_NO_WINDOW: u32 = 0x0800_0000;
const DECK_DIRNAME: &str = "TunnelDeck";

#[derive(Clone, Debug)]
pub struct DeckPaths {
    pub root: PathBuf,
}

impl DeckPaths {
    pub fn resolve() -> Self {
        let base = std::env::var_os("APPDATA")
            .map(PathBuf::from)
            .or_else(|| std::env::var_os("LOCALAPPDATA").map(PathBuf::from))
            .unwrap_or_else(|| {
                std::env::current_dir().unwrap_or_else(|_| PathBuf::from("."))
            });
        Self {
            root: base.join(DECK_DIRNAME),
        }
    }

    pub fn tunnels_file(&self) -> PathBuf {
        self.root.join("tunnels.json")
    }

    pub fn settings_file(&self) -> PathBuf {
        self.root.join("settings.json")
    }

    /// 受管 cloudflared 进程账本：应用重启后据此识别「我上次启动的进程」。
    pub fn managed_file(&self) -> PathBuf {
        self.root.join(super::managed::LEDGER_FILE)
    }

    pub fn tunnels_dir(&self) -> PathBuf {
        self.root.join("tunnels")
    }

    pub fn logs_dir(&self) -> PathBuf {
        self.root.join("logs")
    }

    pub fn log_file(&self, name: &str) -> PathBuf {
        self.logs_dir()
            .join(format!("{}.log", sanitize_file_name(name)))
    }

    /// 导出日志（`td_export_logs`）的落盘目录：`%APPDATA%\TunnelDeck\logs\exports`。
    ///
    /// 刻意与 [`Self::log_file`] 平级的子目录，避免导出的筛选结果被下一次
    /// `td_clear_log` 或 cloudflared 的追加写覆盖。
    pub fn exports_dir(&self) -> PathBuf {
        self.logs_dir().join("exports")
    }

    pub fn ensure_dirs(&self) -> Result<(), String> {
        fs::create_dir_all(&self.root)
            .map_err(|err| format!("创建目录失败 {}: {err}", self.root.display()))?;
        fs::create_dir_all(self.tunnels_dir())
            .map_err(|err| format!("创建目录失败 {}: {err}", self.tunnels_dir().display()))?;
        fs::create_dir_all(self.logs_dir())
            .map_err(|err| format!("创建目录失败 {}: {err}", self.logs_dir().display()))?;
        fs::create_dir_all(self.exports_dir())
            .map_err(|err| format!("创建目录失败 {}: {err}", self.exports_dir().display()))?;
        Ok(())
    }
}

/// 由 Rust 持有的 cloudflared 子进程；`Child` 用来 `try_wait` 判定存活。
///
/// 应用重启后接管旧进程时没有 `Child`（`child = None`），只能按
/// `checked_at` 的节奏用 `tasklist` 探测存活，见 `commands::reconcile`。
pub struct ManagedProcess {
    pub pid: u32,
    pub child: Option<ManagedChild>,
    /// 接管进程上次存活检查的时刻；持有 `Child` 时无意义。
    pub checked_at: Instant,
    /// 该进程的 metrics 端口（`--metrics 127.0.0.1:P`）；未知时为 `None`，
    /// 由健康巡检从日志里补齐（端口被占用时 cloudflared 会自己换）。
    pub metrics_port: Option<u16>,
    /// cloudflared 启动时打印的 Connector ID；健康巡检用它确认
    /// 「这个 metrics 端口上的确是我这条隧道」，避免误判别人的连接器。
    pub connector_id: Option<String>,
}

/// 单条隧道的自动重连记账（只活在内存里，不落盘）。
///
/// `attempts` 是连续重连次数：成功运行超过 30s 后归零；`due` 是下一次重试
/// 的到期时刻（`None` 表示当前没有待办），`last_start` 用来计算连续运行时
/// 长，避免刚起来的进程被立刻判定为「不稳定」。
#[derive(Clone, Debug, Default)]
pub struct ReconnectBook {
    pub attempts: u32,
    pub due: Option<Instant>,
    pub last_start: Option<Instant>,
}

/// 单条隧道的健康巡检账本（只存在于内存，不落盘）。
///
/// `zero_streak` 是连续多少次探测到「进程活着但边缘连接数为 0」；`zero_since` 是
/// 这一轮连续零连接从什么时候开始（中间出现 Healthy / Unknown 就清空）。
/// `restarts` 是已经做过的健康重启次数，`last_restart` 用于冷静期。
/// `pid` / `first_seen` 记录账本对应的是哪个进程、什么时候开始观察它：PID 变了
/// 说明进程换了（刚重启或被外部重启），要重新给启动宽限期。
#[derive(Clone, Debug, Default)]
pub struct HealthBook {
    pub zero_streak: u32,
    pub zero_since: Option<Instant>,
    pub restarts: u32,
    pub last_probe: Option<Instant>,
    pub last_restart: Option<Instant>,
    pub pid: Option<u32>,
    pub first_seen: Option<Instant>,
}


pub struct DeckState {
    pub paths: DeckPaths,
    pub tunnels: Vec<TunnelInfo>,
    pub settings: TunnelDeckSettings,
    pub processes: HashMap<String, ManagedProcess>,
    /// 用户主动点击「停止」的隧道 id；遇到进程退出时据此区分「用户停止」与「意外退出」。
    pub user_stopped: HashSet<String>,
    /// 自动重连记账，键为隧道 id。
    pub reconnects: HashMap<String, ReconnectBook>,
    /// 健康巡检记账，键为隧道 id。
    pub health: HashMap<String, HealthBook>,
    /// 健康重启过的隧道：再次拉起时改走 `--protocol http2`（QUIC 在部分网络下
    /// 会「连上就断」，进程活着但一条边缘连接都没有）。
    pub force_http2: HashSet<String>,
    pub loaded: bool,
    pub detect_cache: Option<(Instant, CloudflaredStatus)>,
    /// 受管进程账本（`managed-processes.json` 的内存副本）。
    pub ledger: Vec<ManagedRecord>,
}

impl DeckState {
    fn new() -> Self {
        Self {
            paths: DeckPaths::resolve(),
            tunnels: Vec::new(),
            settings: TunnelDeckSettings::default(),
            processes: HashMap::new(),
            user_stopped: HashSet::new(),
            reconnects: HashMap::new(),
            health: HashMap::new(),
            force_http2: HashSet::new(),
            loaded: false,
            detect_cache: None,
            ledger: Vec::new(),
        }
    }
}

static DECK: OnceLock<Mutex<DeckState>> = OnceLock::new();

pub fn deck() -> Result<MutexGuard<'static, DeckState>, String> {
    let mutex = DECK.get_or_init(|| Mutex::new(DeckState::new()));
    mutex
        .lock()
        .map_err(|_| "TunnelDeck 状态锁已中毒（内部错误），请重启应用".to_string())
}

pub fn ensure_loaded(state: &mut DeckState) -> Result<(), String> {
    if state.loaded {
        return Ok(());
    }
    state.paths.ensure_dirs()?;
    if let Some(mut tunnels) = read_tunnels(&state.paths.tunnels_file())? {
        // 进程状态不能跨重启保留：崩溃/退出时还 running 的隧道一律回到 stopped。
        for tunnel in &mut tunnels {
            sanitize_runtime(tunnel);
        }
        state.tunnels = tunnels;
    }
    if let Some(settings) =
        read_json_optional::<TunnelDeckSettings>(&state.paths.settings_file())?
    {
        state.settings = settings;
    }
    state.settings = clamp_settings(state.settings.clone());
    // 账本只记录 PID 与配置，不在加载时判活：等第一次进程扫描再 prune，
    // 避免启动阶段额外起 tasklist/PowerShell。
    state.ledger = super::managed::load(&state.paths)?;
    state.loaded = true;
    Ok(())
}

// Windows PowerShell may unwrap a one-item JSON array in a pipeline. Never
// turn parse failures into an empty deck that a subsequent save could overwrite.
fn parse_tunnels(raw: &str) -> Result<Vec<TunnelInfo>, serde_json::Error> {
    let raw = raw.trim_start_matches('\u{feff}').trim_start();
    if raw.starts_with('{') {
        serde_json::from_str(raw).map(|tunnel| vec![tunnel])
    } else {
        serde_json::from_str(raw)
    }
}

fn read_tunnels(path: &Path) -> Result<Option<Vec<TunnelInfo>>, String> {
    match fs::read_to_string(path) {
        Ok(raw) => parse_tunnels(&raw).map(Some)
            .map_err(|err| format!("隧道列表解析失败，已保留原文件 {}：{err}", path.display())),
        Err(err) if err.kind() == std::io::ErrorKind::NotFound => Ok(None),
        Err(err) => Err(format!("读取 {} 失败：{err}", path.display())),
    }
}

pub fn sanitize_runtime(tunnel: &mut TunnelInfo) {
    if tunnel.state != TunnelRunState::Stopped {
        tunnel.state = TunnelRunState::Stopped;
        tunnel.started_at = None;
        tunnel.pid = None;
        tunnel.remote_connections = 0;
    }
}

pub fn clamp_settings(mut settings: TunnelDeckSettings) -> TunnelDeckSettings {
    settings.reconnect_delay_sec = settings.reconnect_delay_sec.clamp(3, 120);
    settings.log_buffer_lines = settings.log_buffer_lines.clamp(100, 5000);
    settings.cloudflared_path = settings.cloudflared_path.trim().to_string();
    settings
}

pub fn read_json_optional<T: DeserializeOwned>(path: &Path) -> Result<Option<T>, String> {
    match fs::read_to_string(path) {
        Ok(raw) => match serde_json::from_str::<T>(&raw) {
            Ok(value) => Ok(Some(value)),
            Err(err) => Err(quarantine_corrupt(path, &err.to_string())),
        },
        Err(err) if err.kind() == std::io::ErrorKind::NotFound => Ok(None),
        Err(err) => Err(format!("读取 {} 失败: {err}", path.display())),
    }
}

// ---------------------------------------------------------------------------
// 损坏文件隔离（managed.rs 与本模块共用，行为一致）
// ---------------------------------------------------------------------------

/// 同一文件保留的 `.corrupt-*` 备份份数；更旧的备份会被清理。
pub const CORRUPT_BACKUP_KEEP: usize = 3;

fn corrupt_pending() -> &'static Mutex<HashSet<PathBuf>> {
    static PENDING: OnceLock<Mutex<HashSet<PathBuf>>> = OnceLock::new();
    PENDING.get_or_init(|| Mutex::new(HashSet::new()))
}

/// 该路径是否处于「损坏待修复」：本次进程内禁止任何 save 覆盖它。
pub fn is_corrupt_pending(path: &Path) -> bool {
    corrupt_pending()
        .lock()
        .map(|set| set.contains(path))
        .unwrap_or(false)
}

/// 解析失败时把原文件改名为 `<原名>.corrupt-<unix秒>`，登记「损坏待修复」标记，
/// 并返回给上层的错误文案。绝不按空数据继续，也绝不删除用户原始数据文件。
pub fn quarantine_corrupt(path: &Path, reason: &str) -> String {
    let stamp = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|duration| duration.as_secs())
        .unwrap_or(0);
    let file_name = path
        .file_name()
        .map(|name| name.to_string_lossy().to_string())
        .unwrap_or_else(|| "data".to_string());
    let backup = path.with_file_name(format!("{file_name}.corrupt-{stamp}"));
    if let Err(err) = fs::rename(path, &backup) {
        return format!(
            "解析 {} 失败（{reason}），且无法隔离原文件：{err}",
            path.display()
        );
    }
    if let Ok(mut set) = corrupt_pending().lock() {
        set.insert(path.to_path_buf());
    }
    prune_corrupt_backups(path, &file_name);
    eprintln!(
        "[forui] tunneldeck: 解析 {} 失败（{reason}），已隔离为 {}",
        path.display(),
        backup.display()
    );
    format!(
        "解析 {} 失败（{reason}）；原文件已隔离为 {}，本次进程内不会覆盖它，请修复后重启应用",
        path.display(),
        backup.display()
    )
}

/// 只清理本模块自己产生的 `<原名>.corrupt-*` 备份，保留最新 [`CORRUPT_BACKUP_KEEP`] 份。
fn prune_corrupt_backups(path: &Path, file_name: &str) {
    let Some(dir) = path.parent() else { return };
    let prefix = format!("{file_name}.corrupt-");
    let Ok(entries) = fs::read_dir(dir) else {
        return;
    };
    let mut backups: Vec<(u64, PathBuf)> = entries
        .filter_map(Result::ok)
        .filter(|entry| entry.file_type().map(|kind| kind.is_file()).unwrap_or(false))
        .filter_map(|entry| {
            let name = entry.file_name().to_string_lossy().to_string();
            let stamp = name.strip_prefix(&prefix)?.parse::<u64>().ok()?;
            Some((stamp, entry.path()))
        })
        .collect();
    if backups.len() <= CORRUPT_BACKUP_KEEP {
        return;
    }
    backups.sort_by(|a, b| b.0.cmp(&a.0));
    for (_, old) in backups.split_off(CORRUPT_BACKUP_KEEP) {
        if let Err(err) = fs::remove_file(&old) {
            eprintln!(
                "[forui] tunneldeck: 清理旧损坏备份 {} 失败: {err}",
                old.display()
            );
        }
    }
}

pub fn write_json_atomic<T: Serialize>(path: &Path, value: &T) -> Result<(), String> {
    if is_corrupt_pending(path) {
        return Err(format!(
            "{} 解析失败已被隔离，本次进程内拒绝覆盖；请修复或恢复 .corrupt-* 备份后重启应用",
            path.display()
        ));
    }
    if let Some(parent) = path.parent() {
        fs::create_dir_all(parent)
            .map_err(|err| format!("创建目录失败 {}: {err}", parent.display()))?;
    }
    let body = serde_json::to_string_pretty(value)
        .map_err(|err| format!("序列化失败 {}: {err}", path.display()))?;
    let temp = path.with_extension("json.tmp");
    fs::write(&temp, body).map_err(|err| format!("写入失败 {}: {err}", temp.display()))?;
    fs::rename(&temp, path).map_err(|err| {
        format!(
            "替换失败 {} -> {}: {err}",
            temp.display(),
            path.display()
        )
    })
}

pub fn save_tunnels(state: &DeckState) -> Result<(), String> {
    write_json_atomic(&state.paths.tunnels_file(), &state.tunnels)
}

pub fn save_settings(state: &DeckState) -> Result<(), String> {
    write_json_atomic(&state.paths.settings_file(), &state.settings)
}

/// 直接从磁盘读取 TunnelDeck 设置（不经过全局 `DECK` 锁）。
///
/// 窗口关闭分支运行在 Tauri 事件回调里，此时若某个命令正持有 `DECK` 锁就会
/// 阻塞甚至死锁；关闭语义只依赖 `close_to_tray` 一个布尔值，因此这里独立读盘。
pub fn read_settings_from_disk() -> Result<TunnelDeckSettings, String> {
    let paths = DeckPaths::resolve();
    let settings =
        read_json_optional::<TunnelDeckSettings>(&paths.settings_file())?.unwrap_or_default();
    Ok(clamp_settings(settings))
}

pub fn find_tunnel<'a>(tunnels: &'a [TunnelInfo], id: &str) -> Result<usize, String> {
    tunnels
        .iter()
        .position(|tunnel| tunnel.id == id)
        .ok_or_else(|| "隧道不存在或已被删除".to_string())
}

// ---------------------------------------------------------------------------
// 时间 / ID
// ---------------------------------------------------------------------------

pub fn iso_from_epoch_ms(epoch_ms: u128) -> String {
    let secs = (epoch_ms / 1000) as i64;
    let millis = (epoch_ms % 1000) as u32;
    let days = secs.div_euclid(86_400);
    let rem = secs.rem_euclid(86_400);
    let (year, month, day) = civil_from_days(days);
    let hour = rem / 3600;
    let minute = (rem % 3600) / 60;
    let second = rem % 60;
    format!(
        "{year:04}-{month:02}-{day:02}T{hour:02}:{minute:02}:{second:02}.{millis:03}Z"
    )
}

/// Howard Hinnant 的 civil_from_days 算法（1970-01-01 起的天数 → 年月日）。
fn civil_from_days(days: i64) -> (i64, u32, u32) {
    let z = days + 719_468;
    let era = if z >= 0 { z } else { z - 146_096 } / 146_097;
    let doe = (z - era * 146_097) as u64;
    let yoe = (doe - doe / 1460 + doe / 36_524 - doe / 146_096) / 365;
    let y = yoe as i64 + era * 400;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let day = (doy - (153 * mp + 2) / 5 + 1) as u32;
    let month = if mp < 10 { mp + 3 } else { mp - 9 } as u32;
    (y + if month <= 2 { 1 } else { 0 }, month, day)
}

pub fn iso_now() -> String {
    iso_from_epoch_ms(
        SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .map(|duration| duration.as_millis())
            .unwrap_or(0),
    )
}

/// 进程内生成的 UUIDv4（不引入 uuid crate；足够作为本地标识）。
pub fn new_uuid() -> String {
    static COUNTER: std::sync::atomic::AtomicU64 = std::sync::atomic::AtomicU64::new(0);
    let nanos = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|duration| duration.as_nanos() as u64)
        .unwrap_or(0);
    let counter = COUNTER.fetch_add(1, std::sync::atomic::Ordering::Relaxed);
    let mut seed = nanos
        ^ counter.rotate_left(17)
        ^ (std::process::id() as u64).rotate_left(33);
    let mut bytes = [0u8; 16];
    for byte in &mut bytes {
        seed = seed
            .wrapping_mul(6_364_136_223_846_793_005)
            .wrapping_add(1_442_695_040_888_963_407);
        *byte = (seed >> 33) as u8;
    }
    bytes[6] = (bytes[6] & 0x0f) | 0x40;
    bytes[8] = (bytes[8] & 0x3f) | 0x80;
    format!(
        "{:02x}{:02x}{:02x}{:02x}-{:02x}{:02x}-{:02x}{:02x}-{:02x}{:02x}-{:02x}{:02x}{:02x}{:02x}{:02x}{:02x}",
        bytes[0],
        bytes[1],
        bytes[2],
        bytes[3],
        bytes[4],
        bytes[5],
        bytes[6],
        bytes[7],
        bytes[8],
        bytes[9],
        bytes[10],
        bytes[11],
        bytes[12],
        bytes[13],
        bytes[14],
        bytes[15]
    )
}

pub fn new_id(prefix: &str) -> String {
    format!("{}_{}", prefix, new_uuid())
}

// ---------------------------------------------------------------------------
// 路径 / 环境变量 / YAML
// ---------------------------------------------------------------------------

pub fn sanitize_file_name(name: &str) -> String {
    let mut cleaned: String = name
        .trim()
        .chars()
        .map(|ch| match ch {
            '<' | '>' | ':' | '"' | '/' | '\\' | '|' | '?' | '*' => '_',
            other => other,
        })
        .collect();
    if cleaned.is_empty() {
        cleaned = "tunnel".to_string();
    }
    cleaned
}

/// 展开 `%APPDATA%` 之类的环境变量（不支持的写法原样保留）。
pub fn expand_env(input: &str) -> String {
    if !input.contains('%') {
        return input.to_string();
    }
    let mut out = String::with_capacity(input.len());
    let mut rest = input;
    while let Some(start) = rest.find('%') {
        out.push_str(&rest[..start]);
        let after = &rest[start + 1..];
        match after.find('%') {
            Some(end) if end > 0 => {
                let name = &after[..end];
                let valid = name
                    .chars()
                    .all(|ch| ch.is_ascii_alphanumeric() || ch == '_' || ch == '(' || ch == ')');
                if valid {
                    if let Ok(value) = std::env::var(name) {
                        out.push_str(&value);
                        rest = &after[end + 1..];
                        continue;
                    }
                }
                out.push('%');
                rest = after;
            }
            _ => {
                out.push('%');
                rest = after;
            }
        }
    }
    out.push_str(rest);
    out
}

fn yaml_scalar(value: &str) -> String {
    let needs_quote = value.is_empty()
        || value.starts_with('-')
        || value
            .chars()
            .any(|ch| matches!(ch, ':' | '#' | '{' | '}' | '[' | ']' | ',' | '&' | '*' | '!' | '|' | '>' | '\'' | '"' | '%' | '@' | '`'));
    if needs_quote {
        format!("'{}'", value.replace('\'', "''"))
    } else {
        value.to_string()
    }
}

const CONFIG_HEADER: &str = "# 由 Forui TunnelDeck 管理；手动修改会在下次保存时被覆盖。\n";

/// 兜底 service 的 YAML 写法：`http_status:*` 与 URL 都保持裸标量（与真实
/// config.yml 一致），只有出现危险字符时才加引号。
fn plain_service(value: &str) -> String {
    let safe = !value.is_empty()
        && !value.starts_with('-')
        && value
            .chars()
            .all(|ch| ch.is_ascii_alphanumeric() || matches!(ch, '.' | '_' | ':' | '/' | '+' | '-'));
    if safe {
        value.to_string()
    } else {
        yaml_scalar(value)
    }
}

/// 兜底 ingress 的 service；空值/缺省统一回落到 `http_status:404`。
pub fn catch_all_service(tunnel: &TunnelInfo) -> String {
    tunnel
        .catch_all
        .as_deref()
        .map(str::trim)
        .filter(|value| !value.is_empty())
        .unwrap_or("http_status:404")
        .to_string()
}

/// 渲染 cloudflared 的 ingress YAML（`ingress` 最后一条永远是兜底规则）。
pub fn render_config(tunnel: &TunnelInfo, header: &str) -> String {
    let mut yaml = String::new();
    yaml.push_str(header);
    if !tunnel.uuid.trim().is_empty() {
        yaml.push_str(&format!("tunnel: {}\n", yaml_scalar(tunnel.uuid.trim())));
    }
    if let Some(credentials) = &tunnel.credentials_file {
        let expanded = expand_env(credentials);
        if !expanded.trim().is_empty() {
            yaml.push_str(&format!(
                "credentials-file: {}\n",
                yaml_scalar(expanded.trim())
            ));
        }
    }
    yaml.push_str("ingress:\n");
    for route in &tunnel.routes {
        yaml.push_str(&format!(
            "  - hostname: {}\n    service: {}\n",
            yaml_scalar(route.hostname.trim()),
            yaml_scalar(route.service.trim())
        ));
        if let Some(path) = &route.path {
            yaml.push_str(&format!("    path: {}\n", yaml_scalar(path.trim())));
        }
    }
    yaml.push_str(&format!(
        "  - service: {}\n",
        plain_service(&catch_all_service(tunnel))
    ));
    yaml
}

/// 写 cloudflared 的 ingress YAML（managed 隧道在 create/update 时调用）。
pub fn write_config(paths: &DeckPaths, tunnel: &TunnelInfo) -> Result<(), String> {
    write_config_with_header(paths, tunnel, CONFIG_HEADER)
}

/// 带自定义头注释写配置（导入的隧道会在头里标注来源与时间）。
pub fn write_config_with_header(
    paths: &DeckPaths,
    tunnel: &TunnelInfo,
    header: &str,
) -> Result<(), String> {
    paths.ensure_dirs()?;
    let config = expand_env(&tunnel.config_path);
    let config_path = PathBuf::from(&config);
    if let Some(parent) = config_path.parent() {
        fs::create_dir_all(parent)
            .map_err(|err| format!("创建配置目录失败 {}: {err}", parent.display()))?;
    }
    let yaml = render_config(tunnel, header);
    fs::write(&config_path, yaml)
        .map_err(|err| format!("写入配置文件失败 {}: {err}", config_path.display()))
}

/// 凭据 JSON 是否存在。`None` 表示“交给 cloudflared 自己按 UUID 找”，无法从本机判断。
pub fn credentials_exist(credentials_file: &Option<String>) -> bool {
    let Some(value) = credentials_file else {
        return true;
    };
    let expanded = expand_env(value);
    let trimmed = expanded.trim();
    if trimmed.is_empty() {
        return true;
    }
    Path::new(trimmed).is_file()
}

// ---------------------------------------------------------------------------
// 校验（与 src/apps/tunneldeck/validation.ts 同规则）
// ---------------------------------------------------------------------------

pub fn validate_tunnel_name(value: &str) -> Result<String, String> {
    let name = value.trim();
    if name.is_empty() {
        return Err("请输入隧道名称".to_string());
    }
    if name.chars().count() < 2 {
        return Err("名称至少 2 个字符".to_string());
    }
    if name.chars().count() > 40 {
        return Err("名称最多 40 个字符".to_string());
    }
    if name.chars().any(|ch| "<>:\"/\\|?*".contains(ch)) {
        return Err("名称不能包含 \\ / : * ? \" < > |".to_string());
    }
    Ok(name.to_string())
}

pub fn normalize_routes(
    routes: &[TunnelRoute],
    allow_empty: bool,
) -> Result<Vec<TunnelRoute>, String> {
    if routes.is_empty() {
        // 只配置兜底规则（catch-all）是合法的 cloudflared ingress。
        if allow_empty {
            return Ok(Vec::new());
        }
        return Err("至少配置一条路由".to_string());
    }
    let mut seen: Vec<String> = Vec::new();
    let mut normalized = Vec::with_capacity(routes.len());
    for (index, route) in routes.iter().enumerate() {
        let hostname = route.hostname.trim().to_ascii_lowercase();
        let service = route.service.trim().to_string();
        if hostname.is_empty() && service.is_empty() {
            if routes.len() == 1 {
                return Err("至少配置一条路由".to_string());
            }
            return Err(format!("第 {} 行为空，请填写或删除", index + 1));
        }
        if hostname.is_empty() {
            return Err(format!("第 {} 行缺少域名", index + 1));
        }
        if service.is_empty() {
            return Err(format!("第 {} 行缺少服务地址", index + 1));
        }
        let path = route
            .path
            .as_ref()
            .map(|value| value.trim().to_string())
            .filter(|value| !value.is_empty());
        if let Some(prefix) = &path {
            if !prefix.starts_with('/') {
                return Err("路径必须以 / 开头".to_string());
            }
            if prefix.chars().any(char::is_whitespace) {
                return Err("路径不能包含空格".to_string());
            }
        }
        let key = format!("{hostname}{}", path.clone().unwrap_or_default());
        if seen.contains(&key) {
            return Err(format!("域名与路径重复：{key}"));
        }
        seen.push(key);
        let id = if route.id.trim().is_empty() {
            new_id("rt")
        } else {
            route.id.clone()
        };
        normalized.push(TunnelRoute {
            id,
            hostname,
            service,
            path,
        });
    }
    Ok(normalized)
}

pub fn draft_routes(draft: &TunnelDraft) -> Result<Vec<TunnelRoute>, String> {
    let allow_empty = draft
        .catch_all
        .as_deref()
        .map(str::trim)
        .is_some_and(|value| !value.is_empty());
    normalize_routes(&draft.routes, allow_empty)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn singleton_and_normal_lists_preserve_config() {
        let mut item = sample();
        item.auto_start = true;
        item.state = TunnelRunState::Running;
        item.pid = Some(123);
        let raw = serde_json::to_string(&item).unwrap();
        assert!(serde_json::from_str::<Vec<TunnelInfo>>(&raw).is_err());
        for input in [raw.clone(), format!("\u{feff} [{raw}]")] {
            let mut rows = parse_tunnels(&input).unwrap();
            assert_eq!(rows.len(), 1);
            sanitize_runtime(&mut rows[0]);
            assert_eq!(rows[0].pid, None);
            assert!(rows[0].auto_start);
            assert_eq!(rows[0].routes, item.routes);
        }
        assert!(parse_tunnels("[]").unwrap().is_empty());
        assert!(parse_tunnels("{}").is_err());
        assert!(parse_tunnels("[{").is_err());
    }

    #[test]
    #[ignore = "read-only check against a supplied local backup"]
    fn verify_local_deck_backup() {
        let file = std::env::var_os("TENON_TEST_DECK").unwrap();
        let rows = read_tunnels(Path::new(&file)).unwrap().unwrap();
        println!("tunnels={}, routes={}, autostart={}", rows.len(), rows.iter().map(|t| t.routes.len()).sum::<usize>(), rows.iter().filter(|t| t.auto_start).count());
        assert!(!rows.is_empty());
    }

    fn sample() -> TunnelInfo {
        TunnelInfo {
            id: "td_test".into(),
            name: "demo".into(),
            uuid: "uuid-1".into(),
            managed: true,
            config_path: "C:\\tmp\\x.yml".into(),
            credentials_file: Some("%APPDATA%\\cloudflared\\uuid-1.json".into()),
            routes: vec![TunnelRoute {
                id: "rt_1".into(),
                hostname: "a.example.com".into(),
                service: "http://localhost:3000".into(),
                path: None,
            }],
            auto_start: false,
            started_at: None,
            last_error: None,
            pid: None,
            remote_connections: 0,
            state: TunnelRunState::Stopped,
            created_at: "2026-01-01T00:00:00.000Z".into(),
            log_path: "C:\\tmp\\x.log".into(),
            catch_all: None,
            imported_from: None,
            imported_at: None,
            import_fingerprint: None,
            credentials_exists: false,
        }
    }

    #[test]
    fn settings_and_tunnel_serialize_as_camel_case() {
        let settings = serde_json::to_value(TunnelDeckSettings::default()).unwrap();
        for key in [
            "cloudflaredPath",
            "autoReconnect",
            "reconnectDelaySec",
            "launchAtLogin",
            "startTunnelsOnLaunch",
            "closeToTray",
            "logBufferLines",
            "confirmBeforeStop",
        ] {
            assert!(settings.get(key).is_some(), "missing key {key}");
        }
        let tunnel = serde_json::to_value(sample()).unwrap();
        for key in [
            "configPath",
            "credentialsFile",
            "autoStart",
            "startedAt",
            "lastError",
            "remoteConnections",
            "createdAt",
            "logPath",
        ] {
            assert!(tunnel.get(key).is_some(), "missing key {key}");
        }
        assert_eq!(tunnel["state"], "stopped");
        assert!(tunnel.get("config_path").is_none());
    }

    #[test]
    fn draft_deserializes_camel_case_and_normalizes() {
        let draft: TunnelDraft = serde_json::from_value(serde_json::json!({
            "name": "demo",
            "routes": [{"id": "rt_1", "hostname": "A.Example.com", "service": "http://localhost:3000", "path": "/api"}],
            "autoDns": true,
            "autoStart": true
        }))
        .unwrap();
        assert!(draft.auto_dns && draft.auto_start);
        let routes = draft_routes(&draft).unwrap();
        assert_eq!(routes[0].hostname, "a.example.com");
        assert_eq!(routes[0].path.as_deref(), Some("/api"));
    }

    #[test]
    fn validation_matches_frontend_rules() {
        assert!(validate_tunnel_name(" ").is_err());
        assert!(validate_tunnel_name("a").is_err());
        assert!(validate_tunnel_name("a:b").is_err());
        assert!(validate_tunnel_name("demo").is_ok());

        let one_empty = vec![TunnelRoute {
            id: String::new(),
            hostname: String::new(),
            service: String::new(),
            path: None,
        }];
        assert_eq!(normalize_routes(&one_empty, false).unwrap_err(), "至少配置一条路由");

        // 只有兜底规则的配置是合法的：draft 带了 catch_all 就允许空路由。
        let catch_all_only = TunnelDraft {
            name: "demo".into(),
            routes: Vec::new(),
            auto_dns: false,
            auto_start: false,
            uuid: None,
            credentials_file: None,
            catch_all: Some("http_status:404".into()),
        };
        assert!(draft_routes(&catch_all_only).unwrap().is_empty());
        let mut bare = catch_all_only.clone();
        bare.catch_all = None;
        assert!(draft_routes(&bare).is_err());

        let bad_path = vec![TunnelRoute {
            id: "rt".into(),
            hostname: "a.com".into(),
            service: "http://x".into(),
            path: Some("api".into()),
        }];
        assert_eq!(
            normalize_routes(&bad_path, false).unwrap_err(),
            "路径必须以 / 开头"
        );

        let duplicated = vec![
            TunnelRoute {
                id: "rt1".into(),
                hostname: "a.com".into(),
                service: "http://x".into(),
                path: None,
            },
            TunnelRoute {
                id: "rt2".into(),
                hostname: "A.com".into(),
                service: "http://y".into(),
                path: None,
            },
        ];
        assert!(normalize_routes(&duplicated, false)
            .unwrap_err()
            .contains("重复"));
    }

    #[test]
    fn write_config_emits_ingress_and_catch_all() {
        let dir = std::env::temp_dir().join(format!("forui-td-test-{}", std::process::id()));
        let paths = DeckPaths { root: dir.clone() };
        let mut tunnel = sample();
        tunnel.config_path = dir.join("tunnel.yml").to_string_lossy().to_string();
        write_config(&paths, &tunnel).unwrap();
        let yaml = fs::read_to_string(&tunnel.config_path).unwrap();
        assert!(yaml.contains("tunnel: uuid-1"));
        assert!(yaml.contains("hostname: a.example.com"));
        assert!(yaml.contains("service: 'http://localhost:3000'"));
        assert!(yaml.contains("http_status:404"));
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn uuid_has_v4_layout() {
        let uuid = new_uuid();
        assert_eq!(uuid.len(), 36);
        let bytes = uuid.as_bytes();
        assert_eq!(bytes[8], b'-');
        assert_eq!(bytes[13], b'-');
        assert_eq!(bytes[14], b'4');
        assert!(matches!(bytes[19], b'8' | b'9' | b'a' | b'b'));
    }

    #[test]
    fn write_config_uses_custom_catch_all() {
        let dir = std::env::temp_dir().join(format!("forui-td-catch-{}", std::process::id()));
        let paths = DeckPaths { root: dir.clone() };
        let mut tunnel = sample();
        tunnel.config_path = dir.join("tunnel.yml").to_string_lossy().to_string();
        tunnel.catch_all = Some("http_status:418".into());
        write_config(&paths, &tunnel).unwrap();
        let yaml = fs::read_to_string(&tunnel.config_path).unwrap();
        assert!(yaml.contains("  - service: http_status:418\n"));
        assert!(!yaml.contains("http_status:404"));

        // 空路由（仅兜底）也必须能写出合法配置。
        tunnel.routes.clear();
        tunnel.catch_all = None;
        write_config_with_header(&paths, &tunnel, "# imported\n").unwrap();
        let yaml = fs::read_to_string(&tunnel.config_path).unwrap();
        assert!(yaml.starts_with("# imported\n"));
        assert!(yaml.contains("ingress:\n  - service: http_status:404\n"));
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn credentials_exist_checks_disk() {
        let dir = std::env::temp_dir().join(format!("forui-td-cred-{}", std::process::id()));
        fs::create_dir_all(&dir).unwrap();
        let file = dir.join("cred.json");
        fs::write(&file, "{}").unwrap();
        assert!(credentials_exist(&None));
        assert!(credentials_exist(&Some(String::new())));
        assert!(credentials_exist(&Some(file.to_string_lossy().to_string())));
        assert!(!credentials_exist(&Some(
            dir.join("missing.json").to_string_lossy().to_string()
        )));
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn iso_epoch_roundtrip() {
        assert_eq!(iso_from_epoch_ms(0), "1970-01-01T00:00:00.000Z");
        assert_eq!(iso_from_epoch_ms(1_787_000_000_000).len(), 24);
    }
}
