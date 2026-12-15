//! Deliver Windows session events in order without running rules on the UI thread.
use crate::legionauto::{rules, store, types::TriggerId};
use std::sync::{OnceLock, atomic::{AtomicBool, Ordering}, mpsc::{self, Sender}};
use windows_sys::Win32::{
    Foundation::{HWND, LPARAM, LRESULT, WPARAM},
    System::RemoteDesktop::{NOTIFY_FOR_THIS_SESSION, ProcessIdToSessionId, WTSRegisterSessionNotification, WTSUnRegisterSessionNotification},
    UI::{Shell::{DefSubclassProc, RemoveWindowSubclass, SetWindowSubclass}, WindowsAndMessaging::{WM_NCDESTROY, WM_WTSSESSION_CHANGE, WTS_SESSION_LOCK, WTS_SESSION_UNLOCK}},
};

static EVENTS: OnceLock<Sender<TriggerId>> = OnceLock::new();
static ACTIVE: AtomicBool = AtomicBool::new(false);
const SUBCLASS: usize = 0x54454e4f;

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
            if tx.send(event).is_err() { ACTIVE.store(false, Ordering::Release); }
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

/// Called once on the main window's owning thread. Hiding to tray preserves the HWND.
pub fn install(win: &tauri::WebviewWindow) -> Result<(), String> {
    let (tx, rx) = mpsc::channel();
    std::thread::Builder::new().name("tenon-session".into()).spawn(move || {
        for event in rx {
            if let Err(error) = store::load() {
                eprintln!("[session] {error}");
                continue;
            }
            if store::lock().map(|state| !state.paused).unwrap_or(false) {
                rules::fire(event);
            }
        }
    }).map_err(|err| err.to_string())?;
    if std::env::args().any(|arg| arg == "--autostart") {
        tx.send(TriggerId::Logon).map_err(|err| err.to_string())?;
    }
    EVENTS.set(tx).map_err(|_| "会话监听已初始化".to_string())?;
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
