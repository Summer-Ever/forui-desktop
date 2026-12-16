//! Deliver Windows session events in order without running rules on the UI thread.
//!
//! 生命周期加固：
//! - 初始化顺序改为「先注册子类化 + 会话通知，全部成功后才建线程并 set(EVENTS)」，
//!   任一步失败都回滚已注册的钩子并返回 Err，上层可以重试；
//!   失败路径不再留下「无订阅者、永久阻塞」的线程。
//! - 事件通道改为有界 `sync_channel(256)`；hook 回调里用 `try_send`，
//!   满时丢弃新事件并计数，绝不阻塞 UI 线程。
//! - 消费线程按批次合并：一次唤醒先排空通道，再只做一次 `store::load()`。
//! - `shutdown()` 置停止位并最多等 2 秒确认线程退出。
use crate::legionauto::{rules, store, types::TriggerId};
use std::sync::{OnceLock, Mutex, atomic::{AtomicBool, AtomicU64, Ordering}, mpsc::{self, SyncSender, RecvTimeoutError}};
use std::time::Duration;
use windows_sys::Win32::{
    Foundation::{HWND, LPARAM, LRESULT, WPARAM},
    System::RemoteDesktop::{NOTIFY_FOR_THIS_SESSION, ProcessIdToSessionId, WTSRegisterSessionNotification, WTSUnRegisterSessionNotification},
    UI::{Shell::{DefSubclassProc, RemoveWindowSubclass, SetWindowSubclass}, WindowsAndMessaging::{WM_NCDESTROY, WM_WTSSESSION_CHANGE, WTS_SESSION_LOCK, WTS_SESSION_UNLOCK}},
};

static EVENTS: OnceLock<SyncSender<TriggerId>> = OnceLock::new();
static ACTIVE: AtomicBool = AtomicBool::new(false);
static STOP: AtomicBool = AtomicBool::new(false);
/// 因通道已满而丢弃的事件数（仅用于日志）。
static DROPPED: AtomicU64 = AtomicU64::new(0);
/// 消费线程退出时发一次信号，`shutdown()` 用它做带超时的等待。
static DONE: OnceLock<Mutex<mpsc::Receiver<()>>> = OnceLock::new();
/// `shutdown()` 幂等：已经等过一次就不再等。
static SHUTDOWN_DONE: AtomicBool = AtomicBool::new(false);
const SUBCLASS: usize = 0x54454e4f;
const QUEUE_CAPACITY: usize = 256;
const SHUTDOWN_TIMEOUT: Duration = Duration::from_secs(2);

pub fn available() -> bool { ACTIVE.load(Ordering::Acquire) }

fn trigger(code: usize, session: isize, ours: usize) -> Option<TriggerId> {
    if session as usize != ours { return None; }
    match code {
        n if n == WTS_SESSION_LOCK as usize => Some(TriggerId::SessionLock),
        n if n == WTS_SESSION_UNLOCK as usize => Some(TriggerId::SessionUnlock),
        _ => None,
    }
}

unsafe extern "system" fn on_event(hwnd: HWND, msg: u32, w: WPARAM, l: LPARAM, id: usize, session: usize) -> LRESULT {
    if msg == WM_WTSSESSION_CHANGE && available() {
        if let (Some(tx), Some(event)) = (EVENTS.get(), trigger(w, l, session)) {
            match tx.try_send(event) {
                Ok(()) => {}
                Err(mpsc::TrySendError::Full(_)) => {
                    let dropped = DROPPED.fetch_add(1, Ordering::Relaxed) + 1;
                    if dropped % 100 == 1 {
                        eprintln!("[session] 事件队列已满（容量 {QUEUE_CAPACITY}），已丢弃 {dropped} 个事件");
                    }
                }
                Err(mpsc::TrySendError::Disconnected(_)) => ACTIVE.store(false, Ordering::Release),
            }
        }
    } else if msg == WM_NCDESTROY {
        ACTIVE.store(false, Ordering::Release);
        unsafe {
            WTSUnRegisterSessionNotification(hwnd);
            RemoveWindowSubclass(hwnd, Some(on_event), id);
        }
    }
    unsafe { DefSubclassProc(hwnd, msg, w, l) }
}

/// 退出路径调用：置停止位，最多等 2 秒确认消费线程退出（超时则交由进程退出回收）。
pub fn shutdown() {
    STOP.store(true, Ordering::Release);
    ACTIVE.store(false, Ordering::Release);
    if SHUTDOWN_DONE.swap(true, Ordering::AcqRel) {
        return;
    }
    let Some(slot) = DONE.get() else { return };
    let Ok(rx) = slot.lock() else { return };
    match rx.recv_timeout(SHUTDOWN_TIMEOUT) {
        Ok(()) => eprintln!("[session] 消费线程已停止"),
        Err(_) => eprintln!("[session] 等待消费线程退出超时（{} ms），交由进程退出回收", SHUTDOWN_TIMEOUT.as_millis()),
    }
}

/// 一次性排空并处理：先合并批次，再只做一次 store::load()。
fn drain_batch(win: &tauri::WebviewWindow, first: TriggerId, rx: &mpsc::Receiver<TriggerId>) {
    let mut batch = vec![first];
    while let Ok(event) = rx.try_recv() {
        batch.push(event);
        if batch.len() >= QUEUE_CAPACITY { break; }
    }
    // Rendering is independent of rule settings and disk access.
    let locked = matches!(batch.last(), Some(TriggerId::SessionLock));
    crate::SESSION_LOCKED.store(locked, Ordering::Release);
    let main = win.clone();
    let _ = win.run_on_main_thread(move || crate::sync_rendering(&main));
    if let Err(error) = store::load() {
        eprintln!("[session] {error}");
        return;
    }
    if store::lock().map(|state| !state.paused).unwrap_or(false) {
        for event in batch {
            rules::fire(event);
        }
    }
}

/// Called once on the main window's owning thread. Hiding to tray preserves the HWND.
/// 失败时不设置 EVENTS、不留下线程，上层可重试。
pub fn install(win: &tauri::WebviewWindow) -> Result<(), String> {
    if EVENTS.get().is_some() {
        return Err("会话监听已初始化".to_string());
    }
    let hwnd = win.hwnd().map_err(|err| err.to_string())?.0;
    let mut session = 0;
    unsafe {
        if ProcessIdToSessionId(std::process::id(), &mut session) == 0 ||
            SetWindowSubclass(hwnd, Some(on_event), SUBCLASS, session as usize) == 0 {
            return Err(std::io::Error::last_os_error().to_string());
        }
        if WTSRegisterSessionNotification(hwnd, NOTIFY_FOR_THIS_SESSION) == 0 {
            let error = std::io::Error::last_os_error();
            RemoveWindowSubclass(hwnd, Some(on_event), SUBCLASS);
            return Err(error.to_string());
        }
    }

    // 钩子已就绪，再建线程与通道；任一步失败都回滚钩子。
    let (tx, rx) = mpsc::sync_channel::<TriggerId>(QUEUE_CAPACITY);
    let (done_tx, done_rx) = mpsc::channel::<()>();
    let _ = DONE.set(Mutex::new(done_rx));
    let main = win.clone();
    let spawned = std::thread::Builder::new().name("tenon-session".into()).spawn(move || {
        loop {
            if STOP.load(Ordering::Acquire) { break; }
            match rx.recv_timeout(Duration::from_millis(500)) {
                Ok(event) => drain_batch(&main, event, &rx),
                Err(RecvTimeoutError::Timeout) => continue,
                Err(RecvTimeoutError::Disconnected) => break,
            }
        }
        let _ = done_tx.send(());
    });
    if let Err(err) = spawned {
        unsafe {
            WTSUnRegisterSessionNotification(hwnd);
            RemoveWindowSubclass(hwnd, Some(on_event), SUBCLASS);
        }
        return Err(err.to_string());
    }
    if std::env::args().any(|arg| arg == "--autostart") {
        let _ = tx.try_send(TriggerId::Logon);
    }
    if EVENTS.set(tx).is_err() {
        // tx 已随之丢弃：消费线程在下一次 recv_timeout 看到 Disconnected 后自行退出。
        unsafe {
            WTSUnRegisterSessionNotification(hwnd);
            RemoveWindowSubclass(hwnd, Some(on_event), SUBCLASS);
        }
        return Err("会话监听已初始化".to_string());
    }
    ACTIVE.store(true, Ordering::Release);
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn only_current_session_lock_and_unlock() {
        assert_eq!(trigger(7, 3, 3), Some(TriggerId::SessionLock));
        assert_eq!(trigger(8, 3, 3), Some(TriggerId::SessionUnlock));
        assert_eq!(trigger(7, 4, 3), None);
        assert_eq!(trigger(5, 3, 3), None);
    }
}
