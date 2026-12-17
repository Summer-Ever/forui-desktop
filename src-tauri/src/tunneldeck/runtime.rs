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
use super::managed;
use super::probe;
use super::process;
use super::store::{self, DeckState, HealthBook};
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
/// 健康巡检周期：每 5s 探测一次隧道自己的 `/ready`。
pub const HEALTH_TICK: Duration = Duration::from_secs(5);
/// 至少连续这么多次「进程活着但边缘连接数为 0」才考虑重启。
pub const UNHEALTHY_LIMIT: u32 = 3;
/// 「连续零连接」必须持续这么久才允许重启（网络抖动后的重连退避常超过 15s）。
pub const ZERO_WINDOW: Duration = Duration::from_secs(60);
/// 进程刚启动或刚被观察时，边缘连接还没注册上，这段时间不计入零连接。
pub const STARTUP_GRACE: Duration = Duration::from_secs(60);
/// 两次健康重启之间的冷静期，留给新进程注册边缘连接。
pub const HEALTH_RESTART_COOLDOWN: Duration = Duration::from_secs(30);
/// 健康重启次数上限：达到后不再自动重启，把错误暴露给用户。
pub const MAX_HEALTH_RESTARTS: u32 = 3;
/// 健康运行这么久之后清零重启次数（允许以后再试）。
pub const HEALTH_RESET_AFTER: Duration = Duration::from_secs(30 * 60);
const READY_TIMEOUT_MS: u64 = 2_000;
const LOG_TAIL_BYTES: u64 = 64 * 1024;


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
    let health_app = app.clone();
    let health = thread::Builder::new()
        .name("tunneldeck-health".to_string())
        .spawn(move || health_loop(&health_app));
    if let Err(err) = health {
        eprintln!("[forui] TunnelDeck 健康巡检线程启动失败: {err}");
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

// ---------------------------------------------------------------------------
// 健康巡检：进程活着但边缘连接数为 0（公网 530/1033）时自动重启
// ---------------------------------------------------------------------------

/// 一次探测的结论。
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum HealthVerdict {
    /// 有边缘连接，状态正常。
    Healthy,
    /// 进程活着、metrics 正常，但一个边缘连接都没有。
    Unhealthy { ready_connections: u32 },
    /// 探测不到、端口没识别出来、Connector ID 对不上……一律不动。
    /// 宁可漏判，绝不误杀：正在启动的隧道、被外部接管的隧道都落在这里。
    Unknown(String),
}

/// 把一次 `/ready` 探测结果翻译成健康结论（纯函数，便于测试）。
pub fn health_verdict(
    expected_connector: Option<&str>,
    probe: &Result<probe::ReadyProbe, String>,
) -> HealthVerdict {
    let Ok(ready) = probe else {
        return HealthVerdict::Unknown("探测 /ready 失败".to_string());
    };
    match (expected_connector, ready.connector_id.as_deref()) {
        (Some(expected), Some(actual)) if expected.eq_ignore_ascii_case(actual) => {}
        (None, _) => {
            return HealthVerdict::Unknown("无法确认 metrics 端口属于本隧道".to_string())
        }
        (Some(_), None) => {
            return HealthVerdict::Unknown("/ready 没有返回 connectorId".to_string())
        }
        (Some(_), Some(_)) => {
            return HealthVerdict::Unknown(
                "metrics 端口上的 connectorId 与本隧道不一致".to_string(),
            )
        }
    }
    if ready.ready_connections == 0 {
        HealthVerdict::Unhealthy {
            ready_connections: 0,
        }
    } else {
        HealthVerdict::Healthy
    }
}

/// 连续零连接必须「次数够」且「持续时间够」才允许重启。
pub fn should_restart(zero_streak: u32, zero_window: Duration) -> bool {
    zero_streak >= UNHEALTHY_LIMIT && zero_window >= ZERO_WINDOW
}

struct HealthCandidate {
    id: String,
    pid: u32,
    log_path: PathBuf,
    metrics_port: Option<u16>,
    connector_id: Option<String>,
}

/// 一次探测的结果：只有在探测成功且 Connector ID 对上时，才把端口与 Connector
/// 记进账本；否则宁可留空，也不要把一个「刚探测失败的端口」固化下来。
struct ProbeOutcome {
    port: Option<u16>,
    verdict: HealthVerdict,
    connector: Option<String>,
}

/// 挑出本轮要探测的隧道：正在运行、Tenon 接管、用户没手动停、没有待办重连、
/// 不在冷静期里；用户关掉自动重连时整轮跳过（不替用户自动重启）。
fn collect_health_candidates(state: &mut DeckState) -> Vec<HealthCandidate> {
    let now = Instant::now();
    let mut out = Vec::new();
    if !state.settings.auto_reconnect {
        return out;
    }
    for tunnel in &state.tunnels {
        if tunnel.state != TunnelRunState::Running || !tunnel.managed {
            continue;
        }
        if state.user_stopped.contains(&tunnel.id) {
            continue;
        }
        if state
            .reconnects
            .get(&tunnel.id)
            .is_some_and(|book| book.due.is_some())
        {
            continue;
        }
        let Some(proc) = state.processes.get(&tunnel.id) else {
            continue;
        };
        if state.health.get(&tunnel.id).is_some_and(|book| {
            book.last_restart
                .is_some_and(|at| now.saturating_duration_since(at) < HEALTH_RESTART_COOLDOWN)
        }) {
            continue;
        }
        out.push(HealthCandidate {
            id: tunnel.id.clone(),
            pid: proc.pid,
            log_path: PathBuf::from(&tunnel.log_path),
            metrics_port: proc.metrics_port,
            connector_id: proc.connector_id.clone(),
        });
    }
    out
}

/// 探测一条隧道自己的 metrics 端口（先记账端口，再试日志里写的端口）。
///
/// Connector ID 有两个候选：日志里最后一条（属于当前进程）与账本里的旧值
/// （日志被清空、或接管的是别处启动的进程时用）。任何一个与 `/ready` 返回的
/// connectorId 对上就算确认；对不上就是 Unknown，绝不重启。
fn probe_candidate(cand: &HealthCandidate, facts: &logs::TailFacts) -> ProbeOutcome {
    let mut connectors: Vec<String> = Vec::new();
    for id in [facts.connector_id.clone(), cand.connector_id.clone()]
        .into_iter()
        .flatten()
    {
        if !connectors
            .iter()
            .any(|existing| existing.eq_ignore_ascii_case(&id))
        {
            connectors.push(id);
        }
    }
    let log_port = facts.metrics_port;
    let mut tried: Vec<u16> = Vec::new();
    for port in [cand.metrics_port, log_port].into_iter().flatten() {
        if tried.contains(&port) {
            continue;
        }
        tried.push(port);
        let result = probe::check_ready(port, READY_TIMEOUT_MS);
        for connector in &connectors {
            let verdict = health_verdict(Some(connector), &result);
            if !matches!(verdict, HealthVerdict::Unknown(_)) {
                let confirmed = result
                    .as_ref()
                    .ok()
                    .and_then(|ready| ready.connector_id.clone());
                return ProbeOutcome {
                    port: Some(port),
                    verdict,
                    connector: confirmed,
                };
            }
        }
    }
    ProbeOutcome {
        port: None,
        verdict: HealthVerdict::Unknown("探测 /ready 未得到可信结果".to_string()),
        connector: None,
    }
}

fn remember_discovery(id: &str, port: Option<u16>, connector: Option<&str>) {
    if port.is_none() && connector.is_none() {
        return;
    }
    let Ok(mut state) = store::deck() else {
        return;
    };
    let Some(proc) = state.processes.get_mut(id) else {
        return;
    };
    if let Some(port) = port {
        proc.metrics_port = Some(port);
    }
    if let Some(connector) = connector {
        proc.connector_id = Some(connector.to_string());
    }
}

static HEALTH_RUNNING: AtomicBool = AtomicBool::new(false);

/// 健康巡检线程：独立于监管线程，探测与重启都很慢，不能挡住 250ms 的退出采样。
fn health_loop(app: &AppHandle) {
    loop {
        thread::sleep(HEALTH_TICK);
        if HEALTH_RUNNING.swap(true, Ordering::SeqCst) {
            // 上一轮还没跑完（探测超时 / 正在重启），本轮跳过。
            continue;
        }
        health_sweep(app);
        HEALTH_RUNNING.store(false, Ordering::SeqCst);
    }
}

fn health_sweep(app: &AppHandle) {
    let candidates = match store::deck() {
        Ok(mut state) => match store::ensure_loaded(&mut state) {
            Ok(()) => collect_health_candidates(&mut state),
            Err(_) => return,
        },
        Err(_) => return,
    };
    for cand in candidates {
        // 日志没变就不重读（按长度 + 修改时间缓存），稳态下不碰磁盘。
        let facts = logs::tail_facts(&cand.log_path, LOG_TAIL_BYTES);
        let outcome = probe_candidate(&cand, &facts);
        remember_discovery(&cand.id, outcome.port, outcome.connector.as_deref());
        handle_verdict(app, &cand, &outcome.verdict);
    }
}

fn handle_verdict(app: &AppHandle, cand: &HealthCandidate, verdict: &HealthVerdict) {
    let now = Instant::now();
    match verdict {
        HealthVerdict::Healthy => {
            let mut reset_note: Option<String> = None;
            if let Ok(mut state) = store::deck() {
                let book = state
                    .health
                    .entry(cand.id.clone())
                    .or_insert_with(HealthBook::default);
                book.zero_streak = 0;
                book.zero_since = None;
                book.last_probe = Some(now);
                if book.pid != Some(cand.pid) {
                    book.pid = Some(cand.pid);
                    book.first_seen = Some(now);
                }
                if book.restarts > 0
                    && book.last_restart.is_some_and(|at| {
                        now.saturating_duration_since(at) >= HEALTH_RESET_AFTER
                    })
                {
                    book.restarts = 0;
                    reset_note =
                        Some("健康检查：已稳定运行一段时间，健康重启计数清零".to_string());
                }
            }
            if let Some(note) = reset_note {
                append_note(Some(&cand.log_path), &note);
            }
        }
        HealthVerdict::Unknown(_) => {
            // 探测不到 / 对不上：一律不动，但「连续零连接」必须断开，
            // 否则「两次零连接 + 很久探测不到 + 一次零连接」也会触发重启。
            if let Ok(mut state) = store::deck() {
                let book = state
                    .health
                    .entry(cand.id.clone())
                    .or_insert_with(HealthBook::default);
                book.zero_streak = 0;
                book.zero_since = None;
                book.last_probe = Some(now);
            }
        }
        HealthVerdict::Unhealthy { ready_connections } => {
            let (in_grace, restarts) = {
                let Ok(mut state) = store::deck() else {
                    return;
                };
                let book = state
                    .health
                    .entry(cand.id.clone())
                    .or_insert_with(HealthBook::default);
                if book.pid != Some(cand.pid) {
                    // 进程换了（刚重启，或被外部脚本重启）：重新给启动宽限期。
                    book.pid = Some(cand.pid);
                    book.first_seen = Some(now);
                    book.zero_streak = 0;
                    book.zero_since = None;
                }
                book.last_probe = Some(now);
                let in_grace = book
                    .first_seen
                    .is_some_and(|at| now.saturating_duration_since(at) < STARTUP_GRACE);
                (in_grace, book.restarts)
            };
            if in_grace {
                append_note(
                    Some(&cand.log_path),
                    &format!(
                        "健康检查：边缘连接数为 {ready_connections}，进程运行未满 {}s，暂不计入",
                        STARTUP_GRACE.as_secs()
                    ),
                );
                return;
            }
            if restarts >= MAX_HEALTH_RESTARTS {
                // 永久性故障（凭据失效、隧道被删）不该每 45s 无限重启。
                let message = format!(
                    "健康检查：已自动重启 {restarts}/{MAX_HEALTH_RESTARTS} 次仍未恢复，停止自动重启；请手动检查网络或凭据"
                );
                let mut changed = false;
                if let Ok(mut state) = store::deck() {
                    if let Some(tunnel) = state
                        .tunnels
                        .iter_mut()
                        .find(|tunnel| tunnel.id == cand.id)
                    {
                        if tunnel.last_error.as_deref() != Some(message.as_str()) {
                            tunnel.last_error = Some(message.clone());
                            changed = true;
                        }
                    }
                    if changed {
                        let _ = store::save_tunnels(&state);
                    }
                }
                if changed {
                    append_note(Some(&cand.log_path), &message);
                }
                return;
            }
            let (streak, window, restart) = {
                let Ok(mut state) = store::deck() else {
                    return;
                };
                let book = state
                    .health
                    .entry(cand.id.clone())
                    .or_insert_with(HealthBook::default);
                book.zero_streak = book.zero_streak.saturating_add(1);
                let since = *book.zero_since.get_or_insert(now);
                let window = now.saturating_duration_since(since);
                (
                    book.zero_streak,
                    window,
                    should_restart(book.zero_streak, window),
                )
            };
            if restart {
                restart_unhealthy(app, cand, *ready_connections);
            } else {
                append_note(
                    Some(&cand.log_path),
                    &format!(
                        "健康检查：边缘连接数为 {ready_connections}，已连续 {}s（{streak}/{UNHEALTHY_LIMIT} 次），继续观察",
                        window.as_secs()
                    ),
                );
            }
        }
    }
}

/// 不健康 → 摘掉账本 → 结束进程 → 重启（并改用 http2）。
fn restart_unhealthy(app: &AppHandle, cand: &HealthCandidate, ready_connections: u32) {
    {
        let Ok(mut state) = store::deck() else {
            return;
        };
        if store::ensure_loaded(&mut state).is_err() {
            return;
        }
        if state.user_stopped.contains(&cand.id) {
            return;
        }
        if !state.settings.auto_reconnect {
            return;
        }
        match state.processes.get(&cand.id) {
            Some(proc) if proc.pid == cand.pid => {}
            _ => return,
        }
        if !process::is_alive(cand.pid) {
            // 进程已经不在了：交给 reconcile 走正常的退出/重连流程，
            // 不要在这里再杀一次（PID 可能已经被别的进程复用）。
            return;
        }
        state.processes.remove(&cand.id);
        managed::forget_tunnel(&mut state, &cand.id);
        if let Some(tunnel) = state.tunnels.iter_mut().find(|tunnel| tunnel.id == cand.id) {
            tunnel.state = TunnelRunState::Stopped;
            tunnel.pid = None;
            tunnel.started_at = None;
            tunnel.remote_connections = 0;
            tunnel.last_error = Some(format!(
                "健康检查失败：边缘连接数为 {ready_connections}，正在重启 cloudflared"
            ));
        }
        let book = state
            .health
            .entry(cand.id.clone())
            .or_insert_with(HealthBook::default);
        book.zero_streak = 0;
        book.zero_since = None;
        book.restarts = book.restarts.saturating_add(1);
        book.last_restart = Some(Instant::now());
        book.first_seen = None;
        book.pid = None;
        // QUIC 在部分网络下会「连上就断」，重启过一次就改用 http2。
        state.force_http2.insert(cand.id.clone());
        let _ = store::save_tunnels(&state);
    }
    // 先结束进程，并让扫描缓存失效：否则 start_impl 会把这个「刚要杀」的进程
    // 当成可复用进程接管回来，形成「杀 → 接管 → 再杀」的循环。
    managed::invalidate_scan();
    let terminated = process::terminate(cand.pid);
    managed::invalidate_scan();
    let stop_error = match terminated {
        Ok(true) => None,
        Ok(false) => Some(format!("旧的 cloudflared 进程（PID {}）没有结束", cand.pid)),
        Err(err) => Some(format!(
            "结束旧的 cloudflared 进程（PID {}）失败：{err}",
            cand.pid
        )),
    };
    if let Some(message) = stop_error {
        // 杀不掉就绝不重启：否则会接管回旧进程，或叠出第二个 cloudflared。
        if let Ok(mut state) = store::deck() {
            if let Some(tunnel) = state.tunnels.iter_mut().find(|tunnel| tunnel.id == cand.id) {
                tunnel.last_error = Some(format!("{message}，已放弃本次自动重启，请手动处理"));
            }
            let _ = store::save_tunnels(&state);
        }
        append_note(
            Some(&cand.log_path),
            &format!("健康重启中止：{message}，已放弃本次自动重启"),
        );
        return;
    }
    // 结束进程期间用户可能点了「停止」：再确认一次，否则会把用户刚停掉的隧道复活。
    {
        let Ok(state) = store::deck() else {
            return;
        };
        if state.user_stopped.contains(&cand.id) {
            append_note(
                Some(&cand.log_path),
                "健康重启已取消：用户在重启期间停止了隧道",
            );
            return;
        }
        if state.processes.contains_key(&cand.id) {
            // 期间已经被别处接管或重启，交给正常流程。
            return;
        }
    }
    match start_tunnel(app, &cand.id, true) {
        Ok(()) => append_note(
            Some(&cand.log_path),
            &format!(
                "健康检查失败（边缘连接数 {ready_connections}），已重启 cloudflared，并改用 http2"
            ),
        ),
        Err(err) => {
            if let Ok(mut state) = store::deck() {
                if let Some(tunnel) = state.tunnels.iter_mut().find(|tunnel| tunnel.id == cand.id)
                {
                    tunnel.last_error = Some(format!("健康重启后启动 cloudflared 失败：{err}"));
                }
                let _ = store::save_tunnels(&state);
            }
            append_note(
                Some(&cand.log_path),
                &format!("健康检查失败后重启 cloudflared 失败：{err}"),
            );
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

    fn ready(status: u16, ready_connections: u32, connector: Option<&str>) -> Result<probe::ReadyProbe, String> {
        Ok(probe::ReadyProbe {
            status,
            ready_connections,
            connector_id: connector.map(str::to_string),
        })
    }

    #[test]
    fn health_verdict_requires_matching_connector() {
        let ok = ready(200, 4, Some("abc"));
        assert_eq!(health_verdict(Some("abc"), &ok), HealthVerdict::Healthy);
        assert_eq!(health_verdict(Some("ABC"), &ok), HealthVerdict::Healthy);
        assert!(matches!(
            health_verdict(Some("other"), &ok),
            HealthVerdict::Unknown(_)
        ));
        assert!(matches!(health_verdict(None, &ok), HealthVerdict::Unknown(_)));
        let no_id = ready(200, 4, None);
        assert!(matches!(
            health_verdict(Some("abc"), &no_id),
            HealthVerdict::Unknown(_)
        ));
    }

    #[test]
    fn health_verdict_flags_zero_connections_only() {
        let zero = ready(503, 0, Some("abc"));
        assert_eq!(
            health_verdict(Some("abc"), &zero),
            HealthVerdict::Unhealthy {
                ready_connections: 0
            }
        );
        let one = ready(200, 1, Some("abc"));
        assert_eq!(health_verdict(Some("abc"), &one), HealthVerdict::Healthy);
    }

    #[test]
    fn probe_failure_is_unknown_not_unhealthy() {
        let err: Result<probe::ReadyProbe, String> = Err("连接失败".to_string());
        assert!(matches!(
            health_verdict(Some("abc"), &err),
            HealthVerdict::Unknown(_)
        ));
    }

    #[test]
    fn restart_requires_three_consecutive_zero_probes() {
        let long = ZERO_WINDOW;
        assert!(!should_restart(0, long));
        assert!(!should_restart(1, long));
        assert!(!should_restart(UNHEALTHY_LIMIT - 1, long));
        assert!(should_restart(UNHEALTHY_LIMIT, long));
        assert!(should_restart(UNHEALTHY_LIMIT + 5, long));
    }

    #[test]
    fn restart_also_requires_a_long_enough_zero_window() {
        // 次数够但只持续了 10s：那是网络抖动后的正常重连，不该重启。
        assert!(!should_restart(UNHEALTHY_LIMIT, Duration::from_secs(10)));
        assert!(should_restart(UNHEALTHY_LIMIT, ZERO_WINDOW));
    }

    #[test]
    fn health_limits_match_spec_constants() {
        assert_eq!(UNHEALTHY_LIMIT, 3);
        assert_eq!(MAX_HEALTH_RESTARTS, 3);
        assert_eq!(HEALTH_TICK, Duration::from_secs(5));
        assert_eq!(STARTUP_GRACE, Duration::from_secs(60));
        assert_eq!(ZERO_WINDOW, Duration::from_secs(60));
        assert_eq!(HEALTH_RESTART_COOLDOWN, Duration::from_secs(30));
    }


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
