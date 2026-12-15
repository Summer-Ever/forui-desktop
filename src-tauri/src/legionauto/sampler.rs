//! 采样线程：把「电源模式 / 电源接入 / 电量」的真实变化写成事件与日志。
//!
//! 只有真实发生变化才落盘（模式变化 → switch 事件；AC 插拔 → 触发规则；
//! 电量变化 → 日志），避免日志页被同一条读数刷屏。首次采样写一条 start
//! 事件，之后的读数与之比较。

use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Mutex, OnceLock};
use std::sync::Once;
use std::time::Duration;

use super::types::*;
use super::{power, rules, store, win};

static ONCE: Once = Once::new();

/// 停止位：退出路径调用 `stop()` 后置 true，采样线程在 100ms 内自行退出。
static STOP: AtomicBool = AtomicBool::new(false);
/// 暂停位：窗口隐藏到托盘时置 true，线程存活但不取样；窗口重新显示时恢复。
static PAUSED: AtomicBool = AtomicBool::new(false);
/// 采样线程句柄，仅供退出路径带超时 join 使用。
static HANDLE: OnceLock<Mutex<Option<std::thread::JoinHandle<()>>>> = OnceLock::new();
/// 停止/暂停检查的睡眠切片，保证线程及时响应信号。
const TICK: Duration = Duration::from_millis(100);

/// 退出路径调用：置停止位（不阻塞）。真正的 join 见 `join_timeout`。
pub fn stop() {
    STOP.store(true, Ordering::Release);
}

/// 隐藏到托盘时暂停轮询，窗口重新显示时恢复（线程本身保留）。
pub fn set_paused(paused: bool) {
    PAUSED.store(paused, Ordering::Release);
}

/// 退出路径调用：最多等 `timeout`，超时则交由进程退出回收（绝不卡死退出）。
pub fn join_timeout(timeout: Duration) {
    let Some(slot) = HANDLE.get() else { return };
    let Ok(mut guard) = slot.lock() else { return };
    let Some(handle) = guard.take() else { return };
    let (tx, rx) = std::sync::mpsc::channel();
    let _ = std::thread::Builder::new()
        .name("legionauto-sampler-join".to_string())
        .spawn(move || {
            let _ = tx.send(handle.join().is_ok());
        });
    match rx.recv_timeout(timeout) {
        Ok(true) => eprintln!("[legionauto] 采样线程已停止"),
        Ok(false) => eprintln!("[legionauto] 采样线程 join 时 panic"),
        Err(_) => eprintln!(
            "[legionauto] 等待采样线程退出超时（{} ms），交由进程退出回收",
            timeout.as_millis()
        ),
    }
}

pub fn start() {
    ONCE.call_once(|| {
        let spawned = std::thread::Builder::new()
            .name("legionauto-sampler".to_string())
            .spawn(loop_forever);
        match spawned {
            Ok(handle) => {
                let slot = HANDLE.get_or_init(|| Mutex::new(None));
                if let Ok(mut guard) = slot.lock() {
                    *guard = Some(handle);
                }
            }
            Err(err) => store::log_error("采样", &format!("无法启动采样线程：{err}")),
        }
    });
}

fn loop_forever() {
    if let Err(err) = store::load() {
        eprintln!("[legionauto] 载入持久化数据失败：{err}");
    }
    loop {
        if STOP.load(Ordering::Acquire) {
            return;
        }
        if !PAUSED.load(Ordering::Acquire) {
            tick();
        }
        let wait = match store::lock() {
            Ok(st) => {
                if st.paused {
                    2_000
                } else {
                    st.settings.poll_ms.clamp(1_000, 60_000)
                }
            }
            Err(_) => 5_000,
        };
        // 分片睡眠：每 100ms 检查一次停止/暂停位，避免长轮询拖住退出。
        let mut remaining = Duration::from_millis(wait as u64);
        while !remaining.is_zero() {
            if STOP.load(Ordering::Acquire) {
                return;
            }
            let slice = if remaining > TICK { TICK } else { remaining };
            std::thread::sleep(slice);
            remaining -= slice;
        }
    }
}

fn percent_text(battery: Option<u8>) -> String {
    battery
        .map(|value| format!("{value}%"))
        .unwrap_or_else(|| "未知".to_string())
}

fn power_text(ac: Option<bool>) -> String {
    match ac {
        Some(true) => "已接入电源".to_string(),
        Some(false) => "使用电池".to_string(),
        None => "未知".to_string(),
    }
}

/// 单次采样：读环境 → 比较上次 → 写事件/日志 → 触发规则。
pub fn tick() {
    let _ = store::load();
    let (paused, enabled) = match store::lock() {
        Ok(st) => (st.paused, st.settings.sampler_enabled),
        Err(err) => {
            eprintln!("[legionauto] {err}");
            return;
        }
    };
    if paused || !enabled {
        return;
    }

    let (ac, battery) = win::power_status();
    let reading = power::read_mode(ac);
    let (proc, title) = win::foreground();
    let sample = store::Sample {
        ac,
        battery,
        fan1: None,
        fan2: None,
        thermal: None,
        smart: None,
        proc,
        title,
    };
    let mode_text = reading
        .mode
        .map(power::mode_label)
        .unwrap_or("未知")
        .to_string();
    let source = reading.source;
    let detail = reading.detail.clone();

    let mut triggers: Vec<TriggerId> = Vec::new();
    let mut logs: Vec<(LegionLogLevel, String, String)> = Vec::new();
    let mut events: Vec<(LegionEventKind, Option<String>, String, String)> = Vec::new();

    {
        let Ok(mut st) = store::lock() else {
            return;
        };
        let first_tick = st.last_mode.is_none();

        if first_tick {
            events.push((
                LegionEventKind::Start,
                None,
                mode_text.clone(),
                "启动采样".to_string(),
            ));
            logs.push((
                LegionLogLevel::Info,
                "采样".to_string(),
                format!(
                    "开始采样：模式={mode_text}（来源 {source}），电量={}，状态={}",
                    percent_text(battery),
                    power_text(ac)
                ),
            ));
            st.last_mode = Some(mode_text.clone());
        } else if st.last_mode.as_deref() != Some(mode_text.as_str()) {
            let previous = st.last_mode.clone().unwrap_or_else(|| "未知".to_string());
            events.push((
                LegionEventKind::Switch,
                Some(previous.clone()),
                mode_text.clone(),
                "外部变更".to_string(),
            ));
            logs.push((
                LegionLogLevel::Info,
                "模式".to_string(),
                format!("电源模式 {previous} → {mode_text}（来源 {source}；{detail}）"),
            ));
            st.last_mode = Some(mode_text.clone());
        }

        // A transient unknown reading must not be remembered as an AC transition
        // that fires when the bus returns (or ever gets reported as unplugged).
        if !first_tick {
            if let (Some(previous), Some(now)) = (st.last_ac, ac) {
                if previous != now {
                    triggers.push(if now { TriggerId::AcConnect } else { TriggerId::AcDisconnect });
                    logs.push((LegionLogLevel::Info, "电源".into(), format!(
                        "检测到{}（电量 {}）",
                        if now { "接入电源" } else { "断开电源，改用电池" }, percent_text(battery))));
                }
            }
        }
        if ac.is_some() { st.last_ac = ac; }

        if !first_tick && st.last_battery != battery {
            if let (Some(previous), Some(now)) = (st.last_battery, battery) {
                logs.push((
                    LegionLogLevel::Info,
                    "电量".to_string(),
                    format!("电量 {previous}% → {now}%"),
                ));
            }
        }
        st.last_battery = battery;
    }

    for (level, scope, message) in logs {
        store::log(level, &scope, &message);
    }
    for (kind, from, to, source) in events {
        let _ = store::push_event(kind, from, &to, &source, &sample);
    }
    for trigger in triggers {
        rules::fire(trigger);
    }
}
