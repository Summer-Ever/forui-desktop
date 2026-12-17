//! TunnelDeck 的 Tauri 命令（Phase 4 起 19 个）。
//!
//! 契约见 `src/apps/tunneldeck/tauri-backend.ts`。`td_snapshot` 被前端每 2s 轮询，
//! 因此这里只读两个 JSON + 日志尾部，探测结果在 `detect::DETECT_TTL` 内复用。

use std::fs;
use std::path::{Path, PathBuf};
use std::time::Instant;

use tauri::AppHandle;

use super::detect;
use super::import;
use super::logs;
use super::managed;
use super::process;
use super::store::{self, ensure_loaded, DeckState};
use super::types::{
    CleanupReport, CleanupSkip, CloudflaredStatus, ConfigYaml, DeleteTunnelOptions,
    ImportCandidate, ImportOptions, ImportReport, ImportSelection, LogExportResult, ManagedRecord,
    ProcessClass, RuntimeLogLine, TcpProbe, TunnelDeckSettings, TunnelDraft, TunnelInfo,
    TunnelRunState, TunnelSnapshot,
};

const READONLY_ERR: &str = "默认配置为只读，请在 cloudflared 目录中维护";

async fn run_blocking<F, T>(job: F) -> Result<T, String>
where
    F: FnOnce() -> Result<T, String> + Send + 'static,
    T: Send + 'static,
{
    tauri::async_runtime::spawn_blocking(job)
        .await
        .map_err(|err| format!("后台任务失败: {err}"))?
}

/// 应用退出时终止本进程拉起的 cloudflared，避免留下孤儿隧道进程。
pub fn shutdown_all_processes() {
    let Ok(mut state) = store::deck() else {
        return;
    };
    let processes = std::mem::take(&mut state.processes);
    for (_, entry) in processes {
        let _ = process::terminate(entry.pid);
    }
    // 子进程都已结束，账本里不应再留下「存活」记录，否则下次启动会误判为遗留。
    managed::clear(&mut state);
    if mark_tunnels_stopped(&mut state) {
        let _ = store::save_tunnels(&state);
    }
}

/// 应用退出专用：强制结束、不等待（见 process::terminate_now）。
///
/// 托盘「退出」和 close_to_tray=false 的关窗都走 exit_app → 本函数。它不做
/// 任何优雅等待，只把 taskkill 发出去就返回，随后 app.exit(0) 立即执行，
/// 因此用户点退出后进程不会再有 2-3 秒卡顿。常规「停止隧道」仍走
/// shutdown_all_processes / td_stop_tunnel，保留优雅关闭语义。
pub fn shutdown_all_processes_now() {
    let Ok(mut state) = store::deck() else {
        return;
    };
    let processes = std::mem::take(&mut state.processes);
    for (_, entry) in processes {
        process::terminate_now(entry.pid);
    }
    managed::clear(&mut state);
    if mark_tunnels_stopped(&mut state) {
        let _ = store::save_tunnels(&state);
    }
}

/// 把内存里所有隧道标记为已停止；返回是否有变化（有变化才需要落盘）。
fn mark_tunnels_stopped(state: &mut DeckState) -> bool {
    let mut changed = false;
    for tunnel in &mut state.tunnels {
        if tunnel.pid.is_some() || tunnel.state != TunnelRunState::Stopped {
            tunnel.state = TunnelRunState::Stopped;
            tunnel.pid = None;
            tunnel.started_at = None;
            tunnel.remote_connections = 0;
            changed = true;
        }
    }
    changed
}

// ---------------------------------------------------------------------------
// 快照
// ---------------------------------------------------------------------------

fn snapshot_impl(
    app: &AppHandle,
    state: &mut DeckState,
    hosts: Option<Vec<managed::HostProcess>>,
) -> Result<TunnelSnapshot, String> {
    ensure_loaded(state)?;
    reconcile(state);
    refresh_remote_connections(state);
    refresh_credentials(state);
    let settings = store::clamp_settings(state.settings.clone());
    Ok(TunnelSnapshot {
        cloudflared: detect::cached_status_with(app, state, hosts),
        tunnels: state.tunnels.clone(),
        settings,
    })
}

/// 每次快照顺手刷新凭据存在性（不落盘，避免 2s 一次的写文件）。
fn refresh_credentials(state: &mut DeckState) {
    for tunnel in &mut state.tunnels {
        tunnel.credentials_exists = store::credentials_exist(&tunnel.credentials_file);
    }
}

/// 把已退出的 cloudflared 标回 stopped（进程句柄来自本进程的 spawn）。
///
/// 每次检测到退出都会交给 [`super::runtime::note_exit`] 记账：用户主动停止的
/// 隧道（`user_stopped`）不重连；其余在 `auto_reconnect=true` 时进入重连等待。
///
/// 应用重启后接管的进程没有 `Child`，这里按 [`managed::ADOPTED_CHECK_INTERVAL`]
/// 用 tasklist 探测存活，避免每 250ms 起一个子进程。
pub(crate) fn reconcile(state: &mut DeckState) {
    let ids: Vec<String> = state
        .processes
        .iter()
        .map(|(id, _)| id.clone())
        .collect();
    for id in ids {
        let mut exit: Option<Option<i32>> = None;
        if let Some(proc) = state.processes.get_mut(&id) {
            match proc.child.as_mut() {
                Some(child) => match child.try_wait_code() {
                    Ok(Some(code)) => exit = Some(code),
                    Ok(None) => {}
                    Err(_) => exit = Some(None),
                },
                None => {
                    if proc.checked_at.elapsed() >= managed::ADOPTED_CHECK_INTERVAL {
                        proc.checked_at = Instant::now();
                        if !process::is_alive(proc.pid) {
                            exit = Some(None);
                        }
                    }
                }
            }
        }
        if let Some(code) = exit {
            state.processes.remove(&id);
            // 进程没了，账本里的 PID 也不再是「受管」：清掉，避免下次启动误判。
            managed::forget_tunnel(state, &id);
            if let Some(tunnel) = state.tunnels.iter_mut().find(|t| t.id == id) {
                tunnel.state = TunnelRunState::Stopped;
                tunnel.pid = None;
                tunnel.started_at = None;
                tunnel.remote_connections = 0;
                tunnel.last_error = Some(match code {
                    Some(code) => format!("cloudflared 进程已退出（退出码 {code}）"),
                    None => "cloudflared 进程已退出".to_string(),
                });
            }
            // 自然退出/崩溃 → 交给运行时决定是否自动重连。
            super::runtime::note_exit(state, &id, code);
        }
    }
}

/// 只读日志尾部 64KB 统计已注册连接数，避免整文件扫描。
fn refresh_remote_connections(state: &mut DeckState) {
    for tunnel in &mut state.tunnels {
        if tunnel.state != TunnelRunState::Running {
            continue;
        }
        if let Some(count) = count_registered_connections(Path::new(&tunnel.log_path)) {
            tunnel.remote_connections = count as u32;
        }
    }
}

fn count_registered_connections(path: &Path) -> Option<usize> {
    let meta = fs::metadata(path).ok()?;
    let len = meta.len();
    if len == 0 {
        return Some(0);
    }
    let read_len = len.min(64 * 1024);
    let mut file = fs::File::open(path).ok()?;
    use std::io::{Read, Seek, SeekFrom};
    file.seek(SeekFrom::Start(len - read_len)).ok()?;
    let mut buffer = Vec::with_capacity(read_len as usize + 1);
    file.read_to_end(&mut buffer).ok()?;
    let text = String::from_utf8_lossy(&buffer);
    Some(
        text.lines()
            .filter(|line| line.contains("Registered tunnel connection"))
            .count(),
    )
}

// ---------------------------------------------------------------------------
// 命令
// ---------------------------------------------------------------------------

#[tauri::command]
pub async fn td_snapshot(app: AppHandle) -> Result<TunnelSnapshot, String> {
    run_blocking(move || {
        // 进程扫描（PowerShell，实测 0.3–2s）放在 DECK 锁外：否则每 2s 一次的
        // 快照会长期占着锁，清理与启停命令被拖慢；扫描一旦卡死，整个界面停摆。
        let hosts = managed::scan_cached();
        let mut state = store::deck()?;
        snapshot_impl(&app, &mut state, hosts)
    })
    .await
}

#[tauri::command]
pub async fn td_start_tunnel(app: AppHandle, id: String) -> Result<TunnelInfo, String> {
    run_blocking(move || {
        let mut state = store::deck()?;
        start_impl(&app, &mut state, &id)
    })
    .await
}

#[tauri::command]
pub async fn td_stop_tunnel(id: String) -> Result<TunnelInfo, String> {
    run_blocking(move || {
        let mut state = store::deck()?;
        stop_impl(&mut state, &id)
    })
    .await
}

#[tauri::command]
pub async fn td_create_tunnel(draft: TunnelDraft) -> Result<TunnelInfo, String> {
    run_blocking(move || {
        let mut state = store::deck()?;
        create_impl(&mut state, draft)
    })
    .await
}

#[tauri::command]
pub async fn td_update_tunnel(
    app: AppHandle,
    id: String,
    draft: TunnelDraft,
) -> Result<TunnelInfo, String> {
    run_blocking(move || {
        let mut state = store::deck()?;
        update_impl(&app, &mut state, &id, draft)
    })
    .await
}

#[tauri::command]
pub async fn td_delete_tunnel(
    id: String,
    options: DeleteTunnelOptions,
) -> Result<(), String> {
    run_blocking(move || {
        let mut state = store::deck()?;
        delete_impl(&mut state, &id, options)
    })
    .await
}

#[tauri::command]
pub async fn td_set_auto_start(id: String, enabled: bool) -> Result<TunnelInfo, String> {
    run_blocking(move || {
        let mut state = store::deck()?;
        ensure_loaded(&mut state)?;
        let index = store::find_tunnel(&state.tunnels, &id)?;
        if !state.tunnels[index].managed {
            return Err("默认配置不支持开机自启".to_string());
        }
        state.tunnels[index].auto_start = enabled;
        let tunnel = state.tunnels[index].clone();
        store::save_tunnels(&state)?;
        Ok(tunnel)
    })
    .await
}

#[tauri::command]
pub async fn td_read_log(
    id: String,
    limit: Option<usize>,
) -> Result<Vec<RuntimeLogLine>, String> {
    run_blocking(move || {
        let mut state = store::deck()?;
        ensure_loaded(&mut state)?;
        let index = store::find_tunnel(&state.tunnels, &id)?;
        let path = PathBuf::from(&state.tunnels[index].log_path);
        logs::read_tail(&path, limit)
    })
    .await
}

#[tauri::command]
pub async fn td_clear_log(id: String) -> Result<(), String> {
    run_blocking(move || {
        let mut state = store::deck()?;
        ensure_loaded(&mut state)?;
        let index = store::find_tunnel(&state.tunnels, &id)?;
        let path = PathBuf::from(&state.tunnels[index].log_path);
        logs::clear(&path)
    })
    .await
}

#[tauri::command]
pub async fn td_detect_cloudflared(app: AppHandle) -> Result<CloudflaredStatus, String> {
    run_blocking(move || {
        let mut state = store::deck()?;
        ensure_loaded(&mut state)?;
        Ok(detect::cached_status(&app, &mut state))
    })
    .await
}

#[tauri::command]
pub async fn td_set_cloudflared_path(
    app: AppHandle,
    path: Option<String>,
) -> Result<CloudflaredStatus, String> {
    run_blocking(move || {
        let mut state = store::deck()?;
        ensure_loaded(&mut state)?;
        state.settings.cloudflared_path = path.unwrap_or_default().trim().to_string();
        state.settings = store::clamp_settings(state.settings.clone());
        store::save_settings(&state)?;
        state.detect_cache = None;
        Ok(detect::cached_status(&app, &mut state))
    })
    .await
}

#[tauri::command]
pub async fn td_login_cloudflare() -> Result<CloudflaredStatus, String> {
    Err("尚未实现：申请浏览器 OAuth 登录（请先在终端执行 cloudflared tunnel login）".to_string())
}

#[tauri::command]
pub async fn td_save_settings(settings: TunnelDeckSettings) -> Result<TunnelDeckSettings, String> {
    run_blocking(move || {
        let mut state = store::deck()?;
        ensure_loaded(&mut state)?;
        let next = store::clamp_settings(settings);
        // launch_at_login 是系统级副作用：只在期望值与系统实时状态（任务/旧 Run 项是否存在）
        // 不一致时才真正写/删，失败就让整次保存失败，避免界面显示「已开启」而系统里没有。
        // 不能拿存储值做基准：存储值与现实分叉时（存储 true+任务缺失、存储 false+任务已存在）
        // 会漏掉必要的 apply；另外自启已开启时保存无关设置不再重复触发 UAC 提权。
        if next.launch_at_login != super::login_item::enabled() {
            super::login_item::apply(next.launch_at_login)?;
        }
        state.settings = next;
        state.detect_cache = None;
        store::save_settings(&state)?;
        Ok(state.settings.clone())
    })
    .await
}

#[tauri::command]
pub async fn td_scan_legacy_configs() -> Result<Vec<ImportCandidate>, String> {
    run_blocking(move || {
        let mut state = store::deck()?;
        ensure_loaded(&mut state)?;
        Ok(import::scan(&state))
    })
    .await
}

#[tauri::command]
pub async fn td_import_legacy_configs(
    app: AppHandle,
    selections: Vec<ImportSelection>,
    options: ImportOptions,
) -> Result<ImportReport, String> {
    run_blocking(move || {
        let mut state = store::deck()?;
        import::import(&app, &mut state, &selections, &options)
    })
    .await
}

/// 单次 TCP 可达性探测（`host:port` 由前端从 route.service 解析后传入）。
///
/// 「端口没人听」不是错误：返回 `TcpProbe { ok: false, error }`；只有 host 为空、
/// 端口 0、域名解析失败这类入参问题才返回 `Err`。
#[tauri::command]
pub async fn td_check_endpoint(
    host: String,
    port: u16,
    timeout_ms: u64,
) -> Result<TcpProbe, String> {
    run_blocking(move || super::probe::check(&host, port, timeout_ms)).await
}

/// 把界面上筛选后的日志正文落盘到 `%APPDATA%\TunnelDeck\logs\exports\`。
///
/// 前端负责筛选与排版（与「复制可见」共用 `logsToText`），这里只做鉴权
/// （隧道必须存在）+ 文件名去重 + 写盘，返回真实路径供界面展示。
#[tauri::command]
pub async fn td_export_logs(id: String, content: String) -> Result<LogExportResult, String> {
    run_blocking(move || {
        let mut state = store::deck()?;
        ensure_loaded(&mut state)?;
        let index = store::find_tunnel(&state.tunnels, &id)?;
        let name = state.tunnels[index].name.clone();
        let dir = state.paths.exports_dir();
        write_export(&dir, &name, &content)
    })
    .await
}

/// `sanitize_file_name(隧道名)-yyyyMMddHHmmss.log`；同秒重名时追加序号，不覆盖旧导出。
fn write_export(dir: &Path, tunnel_name: &str, content: &str) -> Result<LogExportResult, String> {
    fs::create_dir_all(dir)
        .map_err(|err| format!("创建导出目录失败 {}: {err}", dir.display()))?;
    let stem = format!("{}-{}", store::sanitize_file_name(tunnel_name), export_stamp());
    let mut path = dir.join(format!("{stem}.log"));
    let mut attempt = 1u32;
    while path.exists() {
        path = dir.join(format!("{stem}-{attempt}.log"));
        attempt += 1;
        if attempt > 999 {
            return Err(format!("导出文件名冲突过多: {stem}"));
        }
    }
    fs::write(&path, content)
        .map_err(|err| format!("写入导出文件失败 {}: {err}", path.display()))?;
    Ok(LogExportResult {
        path: path.to_string_lossy().into_owned(),
        bytes: content.len(),
        lines: content.lines().count(),
    })
}

/// `iso_now()` 形如 `2026-12-13T04:46:01.234Z`，取前 14 位数字得到 `20261213044601`。
fn export_stamp() -> String {
    let digits: String = store::iso_now()
        .chars()
        .filter(char::is_ascii_digit)
        .collect();
    digits.get(..14).map(str::to_string).unwrap_or(digits)
}

// ---------------------------------------------------------------------------
// Phase 4：配置原文读取 + YAML 导出
// ---------------------------------------------------------------------------

/// 读取隧道 `configPath` 指向文件的原文，供「复制 YAML」使用。
///
/// 内容必须是磁盘原文（引用模式＝原文件、托管模式＝托管 yml），不做前端重渲染；
/// 文件缺失时返回 `配置文件缺失：<path>`，界面原样提示。
#[tauri::command]
pub async fn td_read_config_yaml(id: String) -> Result<ConfigYaml, String> {
    run_blocking(move || {
        let mut state = store::deck()?;
        ensure_loaded(&mut state)?;
        let index = store::find_tunnel(&state.tunnels, &id)?;
        let path = state.tunnels[index].config_path.clone();
        read_config_yaml(&path)
    })
    .await
}

/// 把配置原文导出成 `<destDir>/<fileName>.yml`，返回真实落盘路径。
///
/// `content` 是前端刚读到的原文（保存用户看到的内容）；为空时回退到磁盘原文。
/// `file_name` 由前端按本地时区生成（`<隧道名>-<yyyymmdd-HHmm>.yml`）：Rust 侧只有
/// UTC 的 `iso_now()`，跨过 UTC 零点会写出「昨天」的文件名，所以本地时间必须由
/// 前端给。缺省/清洗后为空时回退到旧的 `<隧道名>-<yyyymmdd>.yml`。
#[tauri::command]
pub async fn td_export_config(
    id: String,
    dest_dir: String,
    content: String,
    file_name: Option<String>,
) -> Result<ConfigYaml, String> {
    run_blocking(move || {
        let mut state = store::deck()?;
        ensure_loaded(&mut state)?;
        let index = store::find_tunnel(&state.tunnels, &id)?;
        let name = state.tunnels[index].name.clone();
        let config_path = state.tunnels[index].config_path.clone();
        // 先读一次源文件：文件缺失时直接报「配置文件缺失：<path>」，不写空文件。
        let source = read_config_yaml(&config_path)?;
        let body = if content.trim().is_empty() {
            source.content.clone()
        } else {
            content
        };
        let dir = PathBuf::from(dest_dir.trim());
        if dir.as_os_str().is_empty() {
            return Err("没有选择导出目录".to_string());
        }
        write_config_export(&dir, &name, &body, source, file_name.as_deref())
    })
    .await
}

fn read_config_yaml(path: &str) -> Result<ConfigYaml, String> {
    let file = Path::new(path);
    if !file.is_file() {
        return Err(format!("配置文件缺失：{}", file.display()));
    }
    let content = fs::read_to_string(file)
        .map_err(|err| format!("读取配置文件失败 {}: {err}", file.display()))?;
    Ok(ConfigYaml {
        path: file.to_string_lossy().into_owned(),
        lines: content.lines().count(),
        content,
        exported_path: None,
    })
}

/// `<file_name>.yml`（缺省时 `sanitize_file_name(隧道名)-yyyymmdd.yml`）；
/// 同名不覆盖，追加 `-1`、`-2`。
fn write_config_export(
    dir: &Path,
    tunnel_name: &str,
    content: &str,
    source: ConfigYaml,
    file_name: Option<&str>,
) -> Result<ConfigYaml, String> {
    fs::create_dir_all(dir).map_err(|err| format!("创建导出目录失败 {}: {err}", dir.display()))?;
    let stem = export_stem(tunnel_name, file_name);
    let mut path = dir.join(format!("{stem}.yml"));
    let mut attempt = 1u32;
    while path.exists() {
        path = dir.join(format!("{stem}-{attempt}.yml"));
        attempt += 1;
        if attempt > 999 {
            return Err(format!("导出文件名冲突过多: {stem}"));
        }
    }
    fs::write(&path, content)
        .map_err(|err| format!("写入 YAML 文件失败 {}: {err}", path.display()))?;
    Ok(ConfigYaml {
        exported_path: Some(path.to_string_lossy().into_owned()),
        ..source
    })
}

/// 把前端给的文件名收敛成可落盘的 stem。
///
/// 只取文件名部分（去掉用户/前端带上的目录），去掉 `.yml` / `.yaml` 后缀，
/// 用 `sanitize_file_name` 清洗 Windows 非法字符，再去掉 Windows 不允许的
/// 首尾点/空格；清洗后为空就回退到「隧道名-UTC 日期」，保证一定能写出文件。
fn export_stem(tunnel_name: &str, file_name: Option<&str>) -> String {
    let fallback = || {
        format!(
            "{}-{}",
            store::sanitize_file_name(tunnel_name),
            date_stamp()
        )
    };
    let Some(raw) = file_name.map(str::trim).filter(|value| !value.is_empty()) else {
        return fallback();
    };
    let base = raw.rsplit(['/', '\\']).next().unwrap_or(raw);
    // Windows 不接受结尾的点和空格，先去掉再判断 `.yml` 后缀。
    let base = base.trim().trim_end_matches(|ch: char| ch == '.' || ch == ' ');
    let base = match base.rsplit_once('.') {
        Some((head, ext))
            if ext.eq_ignore_ascii_case("yml") || ext.eq_ignore_ascii_case("yaml") =>
        {
            head
        }
        _ => base,
    };
    let cleaned: String = store::sanitize_file_name(base)
        .chars()
        .take(120)
        .collect();
    let cleaned = cleaned.trim_matches(|ch: char| ch == '.' || ch == ' ' || ch == '_');
    if cleaned.is_empty() {
        fallback()
    } else {
        cleaned.to_string()
    }
}

/// `iso_now()` 前 8 位数字 → `yyyymmdd`（导出文件名按天命名）。
fn date_stamp() -> String {
    let digits: String = store::iso_now()
        .chars()
        .filter(char::is_ascii_digit)
        .collect();
    digits.get(..8).map(str::to_string).unwrap_or(digits)
}

// ---------------------------------------------------------------------------
// 遗留进程清理
// ---------------------------------------------------------------------------

/// 结束指定的「TunnelDeck 遗留」cloudflared 进程。
///
/// 前端传上来的 PID 不能直接信：服务端重新扫描命令行并再次分级，只有
/// `class=leftover` 的 PID 会被结束；当前会话管理的进程（应走「停止隧道」）
/// 与第三方 cloudflared 一律跳过，并在报告里给出原因。
#[tauri::command]
pub async fn td_cleanup_leftovers(pids: Vec<u32>) -> Result<CleanupReport, String> {
    run_blocking(move || {
        // 分三段执行，**结束进程时不持有 DECK 锁**：taskkill 最多要等 6s，
        // 持锁会让快照轮询与启停命令全部排队，界面表现为「清理卡死」。
        let mut report = CleanupReport::default();
        // 用最新进程表，避免拿 5s 缓存里的旧 PID 去结束一个已经被系统复用的 PID。
        managed::invalidate_scan();
        let Some(hosts) = managed::scan_host() else {
            for pid in pids {
                report.skipped.push(CleanupSkip {
                    pid,
                    reason: "无法读取本机进程命令行，未执行清理".to_string(),
                });
            }
            return Ok(report);
        };

        // 第一段：短暂加锁，只做分级；确认哪些 PID 是「TunnelDeck 遗留」。
        let mut targets: Vec<(u32, Option<String>)> = Vec::new();
        {
            let mut state = store::deck()?;
            ensure_loaded(&mut state)?;
            reconcile(&mut state);
            let mut seen = std::collections::HashSet::new();
            for &pid in &pids {
                if !seen.insert(pid) {
                    continue;
                }
                let Some(host) = hosts.iter().find(|host| host.pid == pid) else {
                    report.skipped.push(CleanupSkip {
                        pid,
                        reason: "进程已不存在".to_string(),
                    });
                    continue;
                };
                let detected = managed::classify_one(&state, host);
                if detected.class != ProcessClass::Leftover {
                    let reason = if detected.class == ProcessClass::Managed {
                        "该进程由当前 TunnelDeck 会话管理，请用「停止隧道」结束".to_string()
                    } else {
                        "第三方 cloudflared 进程，TunnelDeck 不会结束它，请手动处理".to_string()
                    };
                    report.skipped.push(CleanupSkip { pid, reason });
                    continue;
                }
                targets.push((pid, leftover_log_path(&state, host)));
            }
        }

        // 第二段：锁外逐 PID 结束（每个最多 6s，超时可重试）。
        for (pid, log_path) in targets {
            match process::terminate(pid) {
                Ok(true) => {
                    report.terminated.push(pid);
                    // 清理结果也写进该隧道自己的运行日志，清理后「运行日志」页刷新即可看到。
                    if let Some(path) = log_path {
                        let _ = logs::append_line(
                            std::path::Path::new(&path),
                            logs::StreamKind::Stdout,
                            &format!("已结束遗留 cloudflared 进程（PID {pid}）"),
                        );
                    }
                    eprintln!("[forui] TunnelDeck 已结束遗留 cloudflared PID {pid}");
                }
                Ok(false) => report.skipped.push(CleanupSkip {
                    pid,
                    reason: "结束失败：进程仍在运行（可能需要管理员权限）".to_string(),
                }),
                Err(err) => report.skipped.push(CleanupSkip { pid, reason: err }),
            }
        }

        // 第三段：再次短暂加锁，清账本与探测缓存。
        if !report.terminated.is_empty() {
            if let Ok(mut state) = store::deck() {
                for pid in &report.terminated {
                    managed::forget_pid(&mut state, *pid);
                }
                state.detect_cache = None;
            }
            // 被结束的进程仍可能出现在刚才的进程表里；清缓存，下次快照重新扫描。
            managed::invalidate_scan();
        }
        Ok(report)
    })
    .await
}

/// 遗留进程对应的隧道日志路径：配置与某条隧道一致时，清理结果也写进它的运行日志。
fn leftover_log_path(state: &store::DeckState, host: &managed::HostProcess) -> Option<String> {
    let config = host.config_path.as_deref()?;
    let key = managed::normalize_path(config);
    state
        .tunnels
        .iter()
        .find(|tunnel| managed::normalize_path(&tunnel.config_path) == key)
        .map(|tunnel| tunnel.log_path.clone())
}

// ---------------------------------------------------------------------------
// 启动挂载点
// ---------------------------------------------------------------------------

/// 启动时自动拉起 + 自动重连监管线程。
///
/// `lib.rs` 的 `setup` 里调用（规格要求的唯一挂载点）；内部起线程，所以不会
/// 阻塞窗口显示，`start_tunnels_on_launch=false` 时只跑重连监管。
pub fn autostart_tunnels(app: &AppHandle) {
    super::runtime::start(app.clone());
}

// ---------------------------------------------------------------------------
// 内部实现
// ---------------------------------------------------------------------------

pub(crate) fn start_impl(
    app: &AppHandle,
    state: &mut DeckState,
    id: &str,
) -> Result<TunnelInfo, String> {
    ensure_loaded(state)?;
    reconcile(state);
    // 手动/自启/重连拉起都表示「用户不再要求这条隧道停止」。
    state.user_stopped.remove(id);
    let index = store::find_tunnel(&state.tunnels, id)?;
    // 引用模式（managed=false）的隧道进程由原 YAML 侧管理：UI 已禁用启动，
    // 后端再兜一层，避免通过 IPC 直接拉起一条不受管的 cloudflared。
    if !state.tunnels[index].managed {
        return Err(
            "引用模式隧道不支持从 TunnelDeck 启动：请在原 YAML 所在环境运行 cloudflared".into(),
        );
    }
    // 与 mock 语义一致：已在运行/启动中时幂等返回，不报错。
    // 但要把「第二次启动被忽略」写进该隧道的日志，方便用户核对没有叠加进程。
    if matches!(
        state.tunnels[index].state,
        TunnelRunState::Running | TunnelRunState::Starting
    ) {
        let info = state.tunnels[index].clone();
        if let Some(pid) = info.pid {
            let _ = logs::append_line(
                Path::new(&info.log_path),
                logs::StreamKind::Stdout,
                &format!("启动请求已忽略：隧道已在运行（PID {pid}），未启动第二个进程"),
            );
        }
        return Ok(info);
    }
    // 托管隧道才走到这里；凭据缺失时直接给可操作的错误，而不是让
    // cloudflared 起一个连不上的空进程。
    if !store::credentials_exist(&state.tunnels[index].credentials_file) {
        let path = state.tunnels[index]
            .credentials_file
            .clone()
            .unwrap_or_default();
        return Err(format!(
            "凭据文件不存在：{path}。请在「编辑隧道」中改为正确的 credentials JSON 路径，或重新导入配置"
        ));
    }
    // 启动去重：同一个 configPath 已经有 cloudflared 在跑时不再叠加第二个进程。
    // 受管/遗留/同配置的进程一律接管（复用 PID，child=None 走存活探测），
    // 这同时修掉了「应用重启后重复点启动 → 一串孤儿进程」的根因。
    let config_key = state.tunnels[index].config_path.clone();
    if let Some(host) = managed::find_reusable(state, &config_key) {
        return Ok(adopt_running(state, index, host.pid, host.started_at));
    }
    let status = detect::cached_status(app, state);
    let Some(exe) = status
        .path
        .clone()
        .map(PathBuf::from)
        .filter(|path| path.is_file())
    else {
        return Err("未找到可用的 cloudflared，请先在设置中指定路径".to_string());
    };
    let managed = state.tunnels[index].managed;
    let mut config = PathBuf::from(store::expand_env(&state.tunnels[index].config_path));
    if !config.is_file() {
        if !managed {
            return Err(format!(
                "配置文件不存在：{}。引用模式不会改写原文件，请检查路径或改用「复制到 TunnelDeck」模式重新导入",
                config.display()
            ));
        }
        // managed 隧道首次启动前生成默认 ingress 配置（config_path 由 tunnel 自身决定）。
        store::write_config(&state.paths, &state.tunnels[index])?;
        config = PathBuf::from(store::expand_env(&state.tunnels[index].config_path));
    }
    let log_path = PathBuf::from(&state.tunnels[index].log_path);
    state.tunnels[index].state = TunnelRunState::Starting;
    state.tunnels[index].last_error = None;

    // 每条隧道用独立的 metrics 端口：健康巡检靠它探测 `/ready`，避免多条隧道
    // 抢默认的 20241。
    let metrics_port = process::reserve_local_port();
    // 健康重启过的隧道改走 http2：QUIC 在部分网络下会「连上就断」，进程活着
    // 但一条边缘连接都没有，公网表现为 530/1033。
    let protocol = state.force_http2.contains(id).then_some("http2");
    match process::spawn_cloudflared(&exe, &config, &log_path, metrics_port, protocol) {
        Ok(spawned) => {
            let spawned_pid = spawned.pid;
            state.processes.insert(
                id.to_string(),
                super::store::ManagedProcess {
                    pid: spawned_pid,
                    child: Some(spawned.child),
                    checked_at: Instant::now(),
                    metrics_port,
                    connector_id: None,
                },
            );
            let tunnel = &mut state.tunnels[index];
            tunnel.pid = Some(spawned_pid);
            tunnel.started_at = Some(store::iso_now());
            tunnel.state = TunnelRunState::Running;
            tunnel.remote_connections = 0;
            let tunnel = tunnel.clone();
            // 落账本：应用重启后据此认出「这是我上次启动的进程」。
            managed::record(
                state,
                ManagedRecord {
                    tunnel_id: id.to_string(),
                    tunnel_name: tunnel.name.clone(),
                    pid: spawned_pid,
                    config_path: config.to_string_lossy().into_owned(),
                    started_at: tunnel.started_at.clone(),
                },
            );
            store::save_tunnels(state)?;
            Ok(tunnel)
        }
        Err(err) => {
            state.tunnels[index].state = TunnelRunState::Error;
            state.tunnels[index].last_error = Some(err.clone());
            store::save_tunnels(state)?;
            Err(err)
        }
    }
}

/// 接管一个已经在跑的 cloudflared（应用重启后的遗留进程或同配置的旧进程）。
///
/// 不重新 spawn：复用 PID、写账本、记一条日志，界面看到的是「运行中」。
fn adopt_running(
    state: &mut DeckState,
    index: usize,
    pid: u32,
    started_at: Option<String>,
) -> TunnelInfo {
    let log_path = PathBuf::from(&state.tunnels[index].log_path);
    let started = started_at.unwrap_or_else(store::iso_now);
    let tunnel = &mut state.tunnels[index];
    tunnel.state = TunnelRunState::Running;
    tunnel.pid = Some(pid);
    tunnel.started_at = Some(started.clone());
    tunnel.last_error = None;
    let info = tunnel.clone();
    // 接管来的进程没有 `Child`，健康检查只能靠 metrics 端口：从它自己的日志里
    // 找实际监听端口与 Connector ID（日志里找不到就暂不做健康检查，宁可漏检，
    // 也不能拿别人的连接器去判定这条隧道不健康）。
    let tail = logs::read_tail_text(&log_path, 64 * 1024).unwrap_or_default();
    let metrics_port = logs::find_metrics_port(&tail);
    let connector_id = logs::find_connector_id(&tail);
    state.processes.insert(
        info.id.clone(),
        super::store::ManagedProcess {
            pid,
            child: None,
            checked_at: Instant::now(),
            metrics_port,
            connector_id: connector_id.clone(),
        },
    );
    managed::record(
        state,
        ManagedRecord {
            tunnel_id: info.id.clone(),
            tunnel_name: info.name.clone(),
            pid,
            config_path: info.config_path.clone(),
            started_at: Some(started),
        },
    );
    let health_note = match (metrics_port, connector_id.as_deref()) {
        (Some(port), Some(_)) => format!("健康检查已就绪（metrics 127.0.0.1:{port}）"),
        (Some(port), None) => format!(
            "metrics 127.0.0.1:{port}，但日志里没有 Connector ID，暂不做健康检查"
        ),
        (None, _) => "日志里没有 metrics 端口信息，暂不做健康检查".to_string(),
    };
    let _ = logs::append_line(
        &log_path,
        logs::StreamKind::Stdout,
        &format!(
            "隧道已在运行（PID {pid}），已接管该进程，未重复启动；该进程的输出不会再写入本日志；{health_note}"
        ),
    );
    let _ = store::save_tunnels(state);
    info
}

fn stop_impl(state: &mut DeckState, id: &str) -> Result<TunnelInfo, String> {
    ensure_loaded(state)?;
    // 先记下「这是用户主动停止」：即使随后进程以非 0 退出码结束，也不触发自动重连。
    state.user_stopped.insert(id.to_string());
    state.reconnects.remove(id);
    let index = store::find_tunnel(&state.tunnels, id)?;
    let pid = state.tunnels[index]
        .pid
        .or_else(|| state.processes.get(id).map(|proc| proc.pid));
    let Some(pid) = pid else {
        // 与 mock 语义一致：未运行时 stop 幂等；starting/error/running 但无 PID 时直接归位。
        let tunnel = &mut state.tunnels[index];
        if tunnel.state != TunnelRunState::Stopped && tunnel.state != TunnelRunState::Stopping {
            tunnel.state = TunnelRunState::Stopped;
        }
        tunnel.pid = None;
        tunnel.started_at = None;
        tunnel.remote_connections = 0;
        let tunnel = tunnel.clone();
        managed::forget_tunnel(state, id);
        store::save_tunnels(state)?;
        return Ok(tunnel);
    };
    state.tunnels[index].state = TunnelRunState::Stopping;
    state.processes.remove(id);
    managed::forget_tunnel(state, id);
    let gone = process::terminate(pid)?;
    let tunnel = &mut state.tunnels[index];
    tunnel.pid = None;
    tunnel.started_at = None;
    tunnel.remote_connections = 0;
    if gone {
        tunnel.state = TunnelRunState::Stopped;
        tunnel.last_error = None;
    } else {
        tunnel.state = TunnelRunState::Error;
        tunnel.last_error = Some(format!("无法结束 cloudflared 进程（PID {pid}）"));
    }
    let tunnel = tunnel.clone();
    store::save_tunnels(state)?;
    Ok(tunnel)
}

fn create_impl(state: &mut DeckState, draft: TunnelDraft) -> Result<TunnelInfo, String> {
    ensure_loaded(state)?;
    let name = store::validate_tunnel_name(&draft.name)?;
    let routes = store::draft_routes(&draft)?;
    // 与 mock 一致：隧道名大小写不敏感去重。
    if state
        .tunnels
        .iter()
        .any(|tunnel| tunnel.name.eq_ignore_ascii_case(&name))
    {
        return Err(format!("隧道名「{name}」已存在"));
    }
    let id = store::new_id("td");
    // 导入/手动填写的隧道沿用 Cloudflare 侧 UUID；留空时本地生成。
    let uuid = normalize_tunnel_uuid(draft.uuid.as_deref())?.unwrap_or_else(store::new_uuid);
    let credentials_file = draft
        .credentials_file
        .as_deref()
        .map(str::trim)
        .filter(|value| !value.is_empty())
        .map(store::expand_env)
        .or_else(|| Some(format!("%USERPROFILE%\\.cloudflared\\{uuid}.json")));
    let catch_all = normalize_catch_all(draft.catch_all.as_deref())?;
    let config_path = state
        .paths
        .tunnels_dir()
        .join(format!("{}.yml", store::sanitize_file_name(&id)))
        .to_string_lossy()
        .to_string();
    let log_path = state
        .paths
        .log_file(&format!("{}-{}", store::sanitize_file_name(&name), &id[..8.min(id.len())]))
        .to_string_lossy()
        .to_string();
    let mut tunnel = TunnelInfo {
        id: id.clone(),
        name: name.clone(),
        uuid: uuid.clone(),
        managed: true,
        config_path: config_path.clone(),
        credentials_exists: store::credentials_exist(&credentials_file),
        credentials_file,
        routes,
        auto_start: draft.auto_start,
        started_at: None,
        last_error: None,
        pid: None,
        remote_connections: 0,
        state: TunnelRunState::Stopped,
        created_at: store::iso_now(),
        log_path: log_path.clone(),
        catch_all,
        imported_from: None,
        imported_at: None,
        import_fingerprint: None,
    };
    // 先落 YAML，前端「开始」按钮才能拿到可用的 --config。
    store::write_config(&state.paths, &tunnel)?;
    tunnel.config_path = config_path;
    state.tunnels.push(tunnel.clone());
    store::save_tunnels(state)?;
    Ok(tunnel)
}

fn update_impl(
    app: &AppHandle,
    state: &mut DeckState,
    id: &str,
    draft: TunnelDraft,
) -> Result<TunnelInfo, String> {
    ensure_loaded(state)?;
    reconcile(state);
    let index = store::find_tunnel(&state.tunnels, id)?;
    if !state.tunnels[index].managed {
        return Err(READONLY_ERR.to_string());
    }
    let name = store::validate_tunnel_name(&draft.name)?;
    let routes = store::draft_routes(&draft)?;
    if state
        .tunnels
        .iter()
        .any(|other| other.id != id && other.name.eq_ignore_ascii_case(&name))
    {
        return Err(format!("隧道名「{name}」已存在"));
    }
    let was_running = state.tunnels[index].state == TunnelRunState::Running;
    if was_running {
        if let Some(pid) = state.tunnels[index].pid {
            let _ = process::terminate(pid);
        }
        state.processes.remove(id);
    }
    // 配置/名称可能变化，旧账本记录（configPath + PID）不再可信。
    managed::forget_tunnel(state, id);
    let mut tunnel = state.tunnels[index].clone();
    tunnel.name = name;
    tunnel.routes = routes;
    tunnel.auto_start = draft.auto_start;
    tunnel.catch_all = normalize_catch_all(draft.catch_all.as_deref())?;
    tunnel.credentials_exists = store::credentials_exist(&tunnel.credentials_file);
    tunnel.state = TunnelRunState::Stopped;
    tunnel.pid = None;
    tunnel.started_at = None;
    tunnel.remote_connections = 0;
    // 先改内存副本再落 YAML，避免同时可变借 state.tunnels 与不可变借 state.paths。
    store::write_config(&state.paths, &tunnel)?;
    state.tunnels[index] = tunnel.clone();
    store::save_tunnels(state)?;
    if was_running {
        // 与 mock 一致：运行中修改配置后立即重启。
        return start_impl(app, state, id);
    }
    Ok(tunnel)
}

fn delete_impl(
    state: &mut DeckState,
    id: &str,
    options: DeleteTunnelOptions,
) -> Result<(), String> {
    ensure_loaded(state)?;
    reconcile(state);
    let index = store::find_tunnel(&state.tunnels, id)?;
    let tunnel = state.tunnels[index].clone();
    // 引用模式导入的隧道 managed=false，但本地只是元数据：允许从列表移除，且不碰原文件。
    let reference_import = !tunnel.managed && tunnel.imported_from.is_some();
    if !tunnel.managed && !reference_import {
        return Err("默认配置为只读，不能删除".to_string());
    }
    if options.remove_remote {
        // 需要 cert.pem + cloudflared tunnel delete / 网络登录；先明确拒绝，避免"删了本地却没删远端"。
        return Err(
            "尚未实现「同时删除 Cloudflare 侧隧道」（需要 cert.pem 与 cloudflared tunnel delete），本次未做任何修改"
                .to_string(),
        );
    }
    if let Some(pid) = tunnel.pid {
        let _ = process::terminate(pid);
    }
    state.processes.remove(id);
    managed::forget_tunnel(state, id);
    state.health.remove(id);
    state.force_http2.remove(id);
    if reference_import {
        state.tunnels.remove(index);
        store::save_tunnels(state)?;
        return Ok(());
    }
    let mut failures: Vec<String> = Vec::new();
    for (label, raw) in [("配置", &tunnel.config_path), ("日志", &tunnel.log_path)] {
        let path = PathBuf::from(store::expand_env(raw));
        if !path.exists() {
            continue;
        }
        if let Err(err) = fs::remove_file(&path) {
            failures.push(format!("{label} {}：{err}", path.display()));
        }
    }
    if !failures.is_empty() {
        // 进程已终止：先把内存状态归位并落盘，让用户能修复占用后重试删除。
        let tunnel = &mut state.tunnels[index];
        tunnel.state = TunnelRunState::Stopped;
        tunnel.pid = None;
        tunnel.started_at = None;
        tunnel.remote_connections = 0;
        let _ = store::save_tunnels(state);
        return Err(format!(
            "已停止隧道，但删除本地文件失败：{}（隧道仍保留在列表中）",
            failures.join("；")
        ));
    }
    state.tunnels.remove(index);
    store::save_tunnels(state)?;
    Ok(())
}

/// 兜底服务地址：空值表示回到 `http_status:404`。
fn normalize_catch_all(value: Option<&str>) -> Result<Option<String>, String> {
    let Some(text) = value.map(str::trim).filter(|text| !text.is_empty()) else {
        return Ok(None);
    };
    if text.chars().any(char::is_whitespace) {
        return Err("兜底服务地址不能包含空格".to_string());
    }
    if !text.contains(':') {
        return Err("兜底服务地址必须形如 http_status:404 或 http://localhost:8080".to_string());
    }
    Ok(Some(text.to_string()))
}

/// Cloudflare 隧道 UUID：36 位、4 个连字符、十六进制。
fn normalize_tunnel_uuid(value: Option<&str>) -> Result<Option<String>, String> {
    let Some(text) = value.map(str::trim).filter(|text| !text.is_empty()) else {
        return Ok(None);
    };
    let compact: Vec<char> = text.chars().filter(|ch| *ch != '-').collect();
    if text.chars().count() != 36
        || text.chars().filter(|ch| *ch == '-').count() != 4
        || compact.len() != 32
        || !compact.iter().all(|ch| ch.is_ascii_hexdigit())
    {
        return Err(
            "隧道 UUID 格式不正确，应为 36 位 UUID（例如 6f1c2a9e-3b47-4d1a-9c62-8b0e5a7d4f21）"
                .to_string(),
        );
    }
    Ok(Some(text.to_ascii_lowercase()))
}

#[cfg(test)]
mod tests {
    use super::{export_stem, write_config_export, ConfigYaml};

    fn sample() -> ConfigYaml {
        ConfigYaml {
            path: "C:/tmp/config.yml".to_string(),
            lines: 1,
            content: "tunnel: t\n".to_string(),
            exported_path: None,
        }
    }

    #[test]
    fn export_stem_keeps_front_end_local_name() {
        // 前端传入的本地时间文件名必须原样保留（Rust 侧只有 UTC）。
        assert_eq!(
            export_stem("默认配置", Some("默认配置-20261213-0615.yml")),
            "默认配置-20261213-0615"
        );
        // 只取文件名部分、大小写不敏感地去后缀、清洗 Windows 非法字符。
        assert_eq!(
            export_stem("默认配置", Some(r"C:\tmp\evil:name?.YAML")),
            "evil_name"
        );
        // 全部是非法/空白字符时回退到「隧道名-yyyymmdd」，不会写出空文件名。
        let fallback = export_stem("默认配置", Some(" ...yml "));
        assert!(fallback.starts_with("默认配置-"), "unexpected stem: {fallback}");
        assert_eq!(fallback.chars().filter(char::is_ascii_digit).count(), 8);
    }

    #[test]
    fn write_config_export_keeps_dedupe_suffix() {
        let stamp = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .map(|value| value.as_nanos())
            .unwrap_or(0);
        let dir = std::env::temp_dir().join(format!("td-export-test-{}-{stamp}", std::process::id()));
        let name = Some("默认配置-20261213-0615.yml");
        let first = write_config_export(&dir, "默认配置", "tunnel: t\n", sample(), name).unwrap();
        let second = write_config_export(&dir, "默认配置", "tunnel: t\n", sample(), name).unwrap();
        let first_path = first.exported_path.clone().unwrap();
        let second_path = second.exported_path.clone().unwrap();
        assert!(first_path.ends_with("默认配置-20261213-0615.yml"), "{first_path}");
        assert!(
            second_path.ends_with("默认配置-20261213-0615-1.yml"),
            "{second_path}"
        );
        assert_eq!(std::fs::read_to_string(&first_path).unwrap(), "tunnel: t\n");
        let _ = std::fs::remove_dir_all(&dir);
    }
}
