//! TunnelDeck 进程运行时：启动时自动拉起、掉线自动重连、关闭到托盘策略。
//!
//! 这里只决定「何时」启动/重启进程，真正 spawn/kill 仍然复用
//! [`super::commands::start_impl`]，避免出现两套进程管理逻辑。
//!
//! 线程模型：`setup` 里调用 [`start`] 起一个常驻线程，前 1.5s 负责
//! `start_tunnels_on_launch`，之后每 250ms 采样一次进程退出与重连到期时间。
//! 所有状态都放在 `DeckState` 里，和命令共用同一把锁，不额外引入锁顺序风险。

use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::thread;
use std::time::{Duration, Instant};

use tauri::AppHandle;

use super::commands;
use super::logs::{self, StreamKind};
use super::store::{self, DeckState};
use super::types::TunnelRunState;

/// 应用启动后等待前端首帧渲染完成，再开始拉起隧道。
pub const LAUNCH_DELAY: Duration = Duration::from_millis(1500);
/// 串行启动相邻隧道之间的间隔。
pub const LAUNCH_GAP: Duration = Duration::from_millis(600);
/// 连续成功运行超过该时长，重连计数清零。
pub const STABLE_WINDOW: Duration = Duration::from_secs(30);
/// 单条隧道最多连续自动重连次数。
pub const MAX_ATTEMPTS: u32 = 3;
/// 监管线程的采样周期。
const TICK: Duration = Duration::from_millis(250);

static RUNTIME_STARTED: AtomicBool = AtomicBool::new(false);

/// 重连决策（纯函数，便于单测覆盖「最多连续 3 次」的边界）。
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum ReconnectDecision {
    /// 还能再试，附带这是第几次（1 起）。
    Retry(u32),
    /// 连续失败已达上限，放弃自动重连。
    GiveUp,
}

/// 根据「已经连续重连了几次」决定下一步动作。
pub fn reconnect_decision(attempts: u32) -> ReconnectDecision {
    if attempts >= MAX_ATTEMPTS {
        ReconnectDecision::GiveUp
    } else {
        ReconnectDecision::Retry(attempts + 1)
    }
}

/// 关闭主窗口是否隐藏到托盘（`close_to_tray` 设置）。
///
/// 读盘失败一律按 `true` 处理，保持历史行为（绝不因为一次读盘失败就把
/// 应用变成「点关闭直接退出」）。
pub fn close_to_tray_enabled() -> bool {
    match store::read_settings_from_disk() {
        Ok(settings) => settings.close_to_tray,
        Err(err) => {
            eprintln!("[forui] 读取 TunnelDeck 设置失败，按 close_to_tray=true 处理: {err}");
            true
        }
    }
}

/// 挂载运行时线程。`lib.rs` 的 `setup` 调用；重复调用是幂等的。
pub fn start(app: AppHandle) {
    if RUNTIME_STARTED.swap(true, Ordering::SeqCst) {
        return;
    }
    let spawned = thread::Builder::new()
        .name("tunneldeck-runtime".to_string())
        .spawn(move || {
            // 无头/验证环境可以关掉启动自启，避免自动化测试里凭空拉起真实隧道；
            // 自动重连监管线程照常工作。
            if std::env::var("FORUI_DISABLE_AUTOSTART").as_deref() == Ok("1") {
                eprintln!("[forui] FORUI_DISABLE_AUTOSTART=1 -> 跳过启动时自动拉起");
            } else {
                thread::sleep(LAUNCH_DELAY);
                if let Err(err) = launch_tunnels(&app) {
                    eprintln!("[forui] TunnelDeck 启动自启失败: {err}");
                }
            }
            supervise_loop(&app);
        });
    match spawned {
        Ok(_) => eprintln!("[forui] TunnelDeck 运行时线程已启动"),
        Err(err) => eprintln!("[forui] TunnelDeck 运行时线程启动失败: {err}"),
    }
}

/// 启动 1.5s 后，对 `auto_start=true` 且 `managed` 的隧道串行启动（间隔 600ms）。
/// 失败只写日志，不弹窗。
fn launch_tunnels(app: &AppHandle) -> Result<(), String> {
    if crate::legionauto::win::is_elevated() {
        eprintln!("[forui] 管理员模式仅用于 LegionAuto，已跳过 TunnelDeck 自动启动（避免高权限 cloudflared）");
        return Ok(());
    }
    let ids: Vec<String> = {
        let mut state = store::deck()?;
        store::ensure_loaded(&mut state)?;
        if !state.settings.start_tunnels_on_launch {
            eprintln!("[forui] start_tunnels_on_launch=false -> 不自动拉起隧道");
            return Ok(());
        }
        state
            .tunnels
            .iter()
            .filter(|tunnel| tunnel.auto_start && tunnel.managed)
            .map(|tunnel| tunnel.id.clone())
            .collect()
    };
    if ids.is_empty() {
        return Ok(());
    }
    eprintln!("[forui] 启动时自动拉起 {} 条隧道: {ids:?}", ids.len());
    for (index, id) in ids.iter().enumerate() {
        if index > 0 {
            thread::sleep(LAUNCH_GAP);
        }
        match start_tunnel(app, id, true) {
            Ok(()) => eprintln!("[forui] 自启隧道 {id} 已启动"),
            Err(err) => {
                eprintln!("[forui] 自启隧道 {id} 启动失败: {err}");
                note_tunnel(id, &format!("启动时自动拉起失败：{err}"));
            }
        }
    }
    Ok(())
}

/// 监管线程：采样进程退出、对齐重连到期时间、超过 30s 稳定运行后清零计数。
fn supervise_loop(app: &AppHandle) {
    loop {
        thread::sleep(TICK);
        let due = match store::deck() {
            Ok(mut state) => match store::ensure_loaded(&mut state) {
                Ok(()) => {
                    // 复用 commands 的退出判定，顺带把退出事件记进重连账本。
                    commands::reconcile(&mut state);
                    collect_due(&mut state)
                }
                Err(err) => {
                    eprintln!("[forui] TunnelDeck 状态加载失败: {err}");
                    Vec::new()
                }
            },
            Err(err) => {
                eprintln!("[forui] TunnelDeck 状态锁不可用: {err}");
                Vec::new()
            }
        };
        for id in due {
            if let Err(err) = restart_tunnel(app, &id) {
                eprintln!("[forui] 自动重连 {id} 失败: {err}");
            }
        }
    }
}

/// 收集「到期该重试」的隧道，并把稳定运行的计数清零。
fn collect_due(state: &mut DeckState) -> Vec<String> {
    let now = Instant::now();
    let active: Vec<String> = state
        .tunnels
        .iter()
        .filter(|tunnel| {
            matches!(
                tunnel.state,
                TunnelRunState::Running | TunnelRunState::Starting
            )
        })
        .map(|tunnel| tunnel.id.clone())
        .collect();
    let mut due = Vec::new();
    for (id, book) in state.reconnects.iter_mut() {
        if active.iter().any(|active_id| active_id == id) {
            if let Some(started) = book.last_start {
                if now.saturating_duration_since(started) >= STABLE_WINDOW {
                    book.attempts = 0;
                }
            }
            book.due = None;
            continue;
        }
        if let Some(when) = book.due {
            if now >= when {
                book.due = None;
                due.push(id.clone());
            }
        }
    }
    due
}

/// 记录一次「非用户停止」的退出，并计算下一次重连时间。
///
/// 由 [`commands::reconcile`] 在检测到 `try_wait` 返回退出码后调用。
pub fn note_exit(state: &mut DeckState, id: &str, code: Option<i32>) {
    if crate::legionauto::win::is_elevated() {
        // 管理员会话不排队重连；界面在下次显式普通启动后再恢复自动监管。
        state.reconnects.remove(id);
        let log_path = tunnel_log_path(state, id);
        append_note(
            log_path.as_deref(),
            "cloudflared 进程已退出；当前为管理员模式，TunnelDeck 不会自动重连",
        );
        return;
    }
    let manual = state.user_stopped.remove(id);
    let auto_reconnect = state.settings.auto_reconnect;
    let delay_sec = u64::from(state.settings.reconnect_delay_sec.max(1));
    let log_path = tunnel_log_path(state, id);
    let reason = match code {
        Some(code) => format!("cloudflared 进程已退出（退出码 {code}）"),
        None => "cloudflared 进程已退出".to_string(),
    };
    if manual || !auto_reconnect {
        // 用户主动停止（或功能关闭）绝不重连，顺手清掉旧账本。
        state.reconnects.remove(id);
        return;
    }
    let attempts = state
        .reconnects
        .get(id)
        .map(|book| book.attempts)
        .unwrap_or(0);
    match reconnect_decision(attempts) {
        ReconnectDecision::GiveUp => {
            state.reconnects.remove(id);
            append_note(
                log_path.as_deref(),
                &format!("自动重连已达上限（{MAX_ATTEMPTS} 次），停止重试：{reason}"),
            );
        }
        ReconnectDecision::Retry(attempt) => {
            let book = state.reconnects.entry(id.to_string()).or_default();
            book.attempts = attempt;
            book.last_start = None;
            book.due = Some(Instant::now() + Duration::from_secs(delay_sec));
            append_note(
                log_path.as_deref(),
                &format!("自动重连 {attempt}/{MAX_ATTEMPTS}：{reason}，{delay_sec} 秒后重启"),
            );
        }
    }
}

/// 按账本重启一条隧道；启动失败也会累加次数并回到「等待重试」，避免死循环。
fn restart_tunnel(app: &AppHandle, id: &str) -> Result<(), String> {
    let mut state = store::deck()?;
    store::ensure_loaded(&mut state)?;
    if state.user_stopped.contains(id) {
        state.reconnects.remove(id);
        return Ok(());
    }
    let Some(tunnel) = state
        .tunnels
        .iter()
        .find(|tunnel| tunnel.id == id)
        .cloned()
    else {
        // 隧道已在重连等待期间被删除。
        state.reconnects.remove(id);
        return Ok(());
    };
    let log_path = PathBuf::from(&tunnel.log_path);
    let delay_sec = u64::from(state.settings.reconnect_delay_sec.max(1));
    let outcome = commands::start_impl(app, &mut state, id);
    match outcome {
        Ok(info) => {
            if let Some(book) = state.reconnects.get_mut(id) {
                book.due = None;
                book.last_start = Some(Instant::now());
            }
            let pid = info
                .pid
                .map(|pid| pid.to_string())
                .unwrap_or_else(|| "-".to_string());
            let _ = logs::append_line(
                &log_path,
                StreamKind::Stdout,
                &format!("自动重连成功：已重新拉起 cloudflared（PID {pid}）"),
            );
            Ok(())
        }
        Err(err) => {
            let attempts = match state.reconnects.get_mut(id) {
                Some(book) => {
                    book.attempts = book.attempts.saturating_add(1);
                    book.attempts
                }
                None => 0,
            };
            let give_up = attempts >= MAX_ATTEMPTS;
            if let Some(book) = state.reconnects.get_mut(id) {
                book.due = if give_up {
                    None
                } else {
                    Some(Instant::now() + Duration::from_secs(delay_sec))
                };
            }
            let _ = logs::append_line(
                &log_path,
                StreamKind::Stderr,
                &if give_up {
                    format!("自动重连失败（{attempts}/{MAX_ATTEMPTS}），停止重试：{err}")
                } else {
                    format!("自动重连 {attempts}/{MAX_ATTEMPTS} 失败：{err}，{delay_sec} 秒后重试")
                },
            );
            Err(err)
        }
    }
}

/// 串行启动的公共入口：拿锁 → `start_impl` → 清掉「用户停止」标记。
fn start_tunnel(app: &AppHandle, id: &str, reset_attempts: bool) -> Result<(), String> {
    let mut state = store::deck()?;
    store::ensure_loaded(&mut state)?;
    state.user_stopped.remove(id);
    if reset_attempts {
        state.reconnects.remove(id);
    }
    commands::start_impl(app, &mut state, id).map(|_| ())
}

fn tunnel_log_path(state: &DeckState, id: &str) -> Option<PathBuf> {
    state
        .tunnels
        .iter()
        .find(|tunnel| tunnel.id == id)
        .map(|tunnel| PathBuf::from(&tunnel.log_path))
}

fn append_note(path: Option<&Path>, message: &str) {
    if let Some(path) = path {
        let _ = logs::append_line(path, StreamKind::Stdout, message);
    }
}

fn note_tunnel(id: &str, message: &str) {
    if let Ok(state) = store::deck() {
        append_note(tunnel_log_path(&state, id).as_deref(), message);
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reconnect_decision_allows_three_consecutive_attempts() {
        assert_eq!(reconnect_decision(0), ReconnectDecision::Retry(1));
        assert_eq!(reconnect_decision(1), ReconnectDecision::Retry(2));
        assert_eq!(reconnect_decision(2), ReconnectDecision::Retry(3));
        assert_eq!(reconnect_decision(3), ReconnectDecision::GiveUp);
        assert_eq!(reconnect_decision(9), ReconnectDecision::GiveUp);
    }

    #[test]
    fn reconnect_limits_match_spec_constants() {
        // 规格：最多连续 3 次；成功运行 >30s 后计数清零；启动 1.5s 后拉起、间隔 600ms。
        assert_eq!(MAX_ATTEMPTS, 3);
        assert_eq!(STABLE_WINDOW, Duration::from_secs(30));
        assert_eq!(LAUNCH_DELAY, Duration::from_millis(1500));
        assert_eq!(LAUNCH_GAP, Duration::from_millis(600));
    }
}
