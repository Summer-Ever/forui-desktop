//! cloudflared 探测：PATH / 常见位置 / 自定义路径，版本、证书与登录态。
//!
//! 进程计数不再是「tasklist 总数 - 内存里的进程数」：那样会把应用自己上次
//! 启动、重启后丢了句柄的 cloudflared 误报成「外部进程」。现在交给
//! [`super::managed`] 扫描命令行并分级（受管 / 遗留 / 第三方）。

use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::time::{Duration, Instant};

use tauri::Manager;

use super::managed;
use super::store::{expand_env, DeckState, CREATE_NO_WINDOW};
use super::types::{CloudflaredSource, CloudflaredStatus, LoginState};

/// 探测结果缓存 2s：快照轮询时不要每次都起子进程。
pub const DETECT_TTL: Duration = Duration::from_secs(2);

pub fn cached_status(app: &tauri::AppHandle, state: &mut DeckState) -> CloudflaredStatus {
    cached_status_with(app, state, None)
}

/// 与 [`cached_status`] 相同，但允许调用方在**取 DECK 锁之前**先扫描好进程表。
///
/// PowerShell 扫描实测 0.3–2s；如果在持有 DECK 锁时扫描，`td_cleanup_leftovers`
/// 与启停命令会被拖住，清理期间界面也会卡住。快照路径因此改为「先扫描、后加锁」。
pub fn cached_status_with(
    app: &tauri::AppHandle,
    state: &mut DeckState,
    hosts: Option<Vec<managed::HostProcess>>,
) -> CloudflaredStatus {
    cached_status_inner(app, state, hosts.as_deref())
}

fn cached_status_inner(
    app: &tauri::AppHandle,
    state: &mut DeckState,
    hosts: Option<&[managed::HostProcess]>,
) -> CloudflaredStatus {
    let now = Instant::now();
    if let Some((at, cached)) = &state.detect_cache {
        if now.duration_since(*at) < DETECT_TTL && hosts.is_none() {
            return cached.clone();
        }
    }
    let previous = state.detect_cache.as_ref().map(|(_, status)| status.clone());
    let custom = state.settings.cloudflared_path.trim().to_string();
    // 先做一次廉价路径解析：路径与来源都没变时直接复用旧结果，
    // 避免 snapshot 每 2s 都起一次 `cloudflared --version`。
    let (path, source) = resolve_cloudflared(app, &custom);
    let resolved = path.as_ref().map(|p| p.to_string_lossy().to_string());
    if let Some(prev) = previous {
        if prev.path == resolved && prev.source == source {
            let mut status = prev;
            // 证书文件是否出现/消失是廉价的 stat，顺手刷新登录态。
            let cert_exists = cert_path().map(|cert| cert.exists()).unwrap_or(false);
            status.cert_exists = cert_exists;
            status.login_state = login_state_for(cert_exists);
            fill_processes(&mut status, state, hosts);
            state.detect_cache = Some((now, status.clone()));
            return status;
        }
    }
    let status = detect(app, &custom, state, hosts);
    state.detect_cache = Some((now, status.clone()));
    status
}

fn login_state_for(cert_exists: bool) -> LoginState {
    if cert_exists {
        LoginState::LoggedIn
    } else if std::env::var("FORUI_FORCE_LOGGED_OUT").as_deref() == Ok("1") {
        LoginState::LoggedOut
    } else {
        LoginState::Unknown
    }
}

pub fn detect(
    app: &tauri::AppHandle,
    custom: &str,
    state: &mut DeckState,
    hosts: Option<&[managed::HostProcess]>,
) -> CloudflaredStatus {
    let (path, source) = resolve_cloudflared(app, custom);
    let mut status = CloudflaredStatus {
        path: path.as_ref().map(|p| p.to_string_lossy().to_string()),
        version: None,
        source,
        ready: false,
        cert_exists: false,
        login_state: LoginState::Unknown,
        external_processes: 0,
        managed_processes: 0,
        leftover_processes: 0,
        processes: Vec::new(),
    };
    if let Some(exe) = &path {
        status.ready = true;
        status.version = probe_version(exe);
    }
    if let Some(cert) = cert_path() {
        status.cert_exists = cert.exists();
    }
    // 证书存在 => 已登录；否则无法判定（cloudflared 也可能用 --token 运行）。
    status.login_state = login_state_for(status.cert_exists);
    fill_processes(&mut status, state, hosts);
    status
}

/// 扫描主机 cloudflared 进程并按归属分级；顺手用真实进程表自愈账本。
///
/// 扫描失败时保持全 0（「未知」），宁可少报也不误报。`hosts` 由调用方传入时
/// 直接复用（快照路径在锁外先扫描），否则退回带缓存的 [`managed::scan_cached`]。
fn fill_processes(
    status: &mut CloudflaredStatus,
    state: &mut DeckState,
    hosts: Option<&[managed::HostProcess]>,
) {
    status.processes.clear();
    status.managed_processes = 0;
    status.leftover_processes = 0;
    status.external_processes = 0;
    if !status.ready {
        return;
    }
    let hosts: Vec<managed::HostProcess> = match hosts {
        Some(hosts) => hosts.to_vec(),
        None => match managed::scan_cached() {
            Some(hosts) => hosts,
            None => return,
        },
    };
    let detected = managed::classify(state, &hosts);
    managed::prune(state, &hosts);
    for process in &detected {
        match process.class {
            super::types::ProcessClass::Managed => status.managed_processes += 1,
            super::types::ProcessClass::Leftover => status.leftover_processes += 1,
            super::types::ProcessClass::External => status.external_processes += 1,
        }
    }
    status.processes = detected;
}

fn resolve_cloudflared(
    app: &tauri::AppHandle,
    custom: &str,
) -> (Option<PathBuf>, CloudflaredSource) {
    let trimmed = custom.trim();
    if !trimmed.is_empty() {
        return (
            Some(PathBuf::from(expand_env(trimmed))),
            CloudflaredSource::Custom,
        );
    }
    for candidate in bundled_candidates(app) {
        if is_executable(&candidate) {
            return (Some(candidate), CloudflaredSource::Bundled);
        }
    }
    for candidate in user_dir_candidates() {
        if is_executable(&candidate) {
            return (Some(candidate), CloudflaredSource::UserDir);
        }
    }
    if let Some(found) = find_on_path("cloudflared.exe") {
        return (Some(found), CloudflaredSource::Path);
    }
    (None, CloudflaredSource::Missing)
}

fn bundled_candidates(app: &tauri::AppHandle) -> Vec<PathBuf> {
    let mut candidates = Vec::new();
    let resource_dir = app.path().resource_dir().ok();
    if let Some(exe_dir) = std::env::current_exe()
        .ok()
        .and_then(|exe| exe.parent().map(Path::to_path_buf))
    {
        candidates.push(exe_dir.join("cloudflared.exe"));
        candidates.push(exe_dir.join("cloudflared").join("cloudflared.exe"));
    }
    if let Some(resource) = resource_dir {
        candidates.push(resource.join("cloudflared").join("cloudflared.exe"));
        candidates.push(resource.join("cloudflared.exe"));
    }
    candidates
}

fn user_dir_candidates() -> Vec<PathBuf> {
    let mut candidates = Vec::new();
    for dir in cloudflared_dirs() {
        candidates.push(dir.join("cloudflared.exe"));
        candidates.push(dir.join("bin").join("cloudflared.exe"));
    }
    candidates
}

fn cloudflared_dirs() -> Vec<PathBuf> {
    let mut dirs = Vec::new();
    if let Some(base) = std::env::var_os("APPDATA") {
        dirs.push(PathBuf::from(base).join("cloudflared"));
    }
    if let Some(base) = std::env::var_os("LOCALAPPDATA") {
        dirs.push(PathBuf::from(base).join("cloudflared"));
    }
    if let Some(base) = std::env::var_os("USERPROFILE") {
        dirs.push(PathBuf::from(base).join(".cloudflared"));
    }
    dirs
}

fn cert_path() -> Option<PathBuf> {
    cloudflared_dirs()
        .into_iter()
        .map(|dir| dir.join("cert.pem"))
        .find(|cert| cert.exists())
        .or_else(|| cloudflared_dirs().first().map(|dir| dir.join("cert.pem")))
}

fn find_on_path(name: &str) -> Option<PathBuf> {
    let path_var = std::env::var_os("PATH")?;
    for dir in std::env::split_paths(&path_var) {
        let candidate = dir.join(name);
        if is_executable(&candidate) {
            return Some(candidate);
        }
    }
    None
}

fn is_executable(path: &Path) -> bool {
    path.is_file()
}

fn probe_version(exe: &Path) -> Option<String> {
    // 管理员实例不允许执行可能来自用户可写目录的 cloudflared（连 --version 也不行）。
    // 版本读取延后到普通权限实例；隧道启动由 start_impl 同样拦截。
    if crate::legionauto::win::is_elevated() {
        return None;
    }
    // 直接传参数，绝不经过 cmd /C：自定义路径里的引号或 shell 元字符
    // 不能变成第二条命令（尤其是 LegionAuto 已显式提权时）。
    let mut command = Command::new(exe);
    command.arg("--version");
    command
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped());
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        command.creation_flags(CREATE_NO_WINDOW);
    }
    let output = command.output().ok()?;
    let text = String::from_utf8_lossy(&output.stdout);
    let line = text
        .lines()
        .map(str::trim)
        .filter(|line| !line.is_empty())
        .next_back()?;
    Some(line.to_string())
}
