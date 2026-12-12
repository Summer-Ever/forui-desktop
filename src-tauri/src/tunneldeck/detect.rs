//! cloudflared 探测：PATH / 常见位置 / 自定义路径，版本、证书与登录态。

use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::time::{Duration, Instant};

use tauri::Manager;

use super::store::{expand_env, DeckState, CREATE_NO_WINDOW};
use super::types::{CloudflaredSource, CloudflaredStatus, LoginState};

/// 探测结果缓存 2s：快照轮询时不要每次都起子进程。
pub const DETECT_TTL: Duration = Duration::from_secs(2);

pub fn cached_status(app: &tauri::AppHandle, state: &mut DeckState) -> CloudflaredStatus {
    let now = Instant::now();
    if let Some((at, cached)) = &state.detect_cache {
        if now.duration_since(*at) < DETECT_TTL {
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
            status.external_processes = if status.ready {
                count_external_cloudflared().saturating_sub(state.processes.len() as u32)
            } else {
                0
            };
            state.detect_cache = Some((now, status.clone()));
            return status;
        }
    }
    let status = detect(app, &custom, state.processes.len() as u32);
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

pub fn detect(app: &tauri::AppHandle, custom: &str, owned: u32) -> CloudflaredStatus {
    let (path, source) = resolve_cloudflared(app, custom);
    let mut status = CloudflaredStatus {
        path: path.as_ref().map(|p| p.to_string_lossy().to_string()),
        version: None,
        source,
        ready: false,
        cert_exists: false,
        login_state: LoginState::Unknown,
        external_processes: 0,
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
    // 仅给前端展示用：tasklist 会连本应用拉起的子进程一起数，扣掉后再展示“外部进程”。
    status.external_processes = if status.ready {
        count_external_cloudflared().saturating_sub(owned)
    } else {
        0
    };
    status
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
    let mut command = Command::new("cmd");
    command.args(["/C", &format!("\"{}\" --version", exe.display())]);
    command.stdin(Stdio::null()).stderr(Stdio::piped());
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

fn count_external_cloudflared() -> u32 {
    let mut command = Command::new("tasklist");
    command.args([
        "/FI",
        "IMAGENAME eq cloudflared.exe",
        "/FO",
        "CSV",
        "/NH",
    ]);
    command.stdin(Stdio::null()).stderr(Stdio::null());
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        command.creation_flags(CREATE_NO_WINDOW);
    }
    let Ok(output) = command.output() else {
        return 0;
    };
    let text = String::from_utf8_lossy(&output.stdout);
    text.lines()
        .filter(|line| line.contains("cloudflared.exe"))
        .count() as u32
}
