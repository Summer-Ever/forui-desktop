//! 单实例与显式提权重启。
//!
//! 这里不把「看见已有实例」等同于「直接退出」：第二次启动通过本会话的
//! 命名事件唤醒已有窗口，普通权限启动器与管理员实例之间也不需要开放
//! 任意命令通道。事件只承载一个固定信号，不携带路径或参数。
//! `--elevated-restart` 由 LegionAuto 的显式 UAC 按钮使用；旧实例先退出并
//! 释放事件，新实例短暂等待后接管，避免两个 WebView 同时写同一份数据。

#[cfg(windows)]
use std::sync::atomic::{AtomicIsize, Ordering};
#[cfg(windows)]
use std::time::{Duration, Instant};

#[cfg(windows)]
use windows_sys::Win32::Foundation::{CloseHandle, GetLastError, LocalFree, ERROR_ALREADY_EXISTS};
#[cfg(windows)]
use windows_sys::Win32::Security::Authorization::{
    ConvertSidToStringSidW, ConvertStringSecurityDescriptorToSecurityDescriptorW, SDDL_REVISION_1,
};
#[cfg(windows)]
use windows_sys::Win32::Security::{
    GetTokenInformation, PSECURITY_DESCRIPTOR, SECURITY_ATTRIBUTES, TOKEN_QUERY, TOKEN_USER,
    TokenUser,
};
#[cfg(windows)]
use windows_sys::Win32::System::SystemInformation::GetSystemDirectoryW;
#[cfg(windows)]
use windows_sys::Win32::System::Threading::{
    CreateEventW, GetCurrentProcess, OpenEventW, OpenProcessToken, ResetEvent, SetEvent,
    WaitForSingleObject, EVENT_MODIFY_STATE,
};

#[cfg(windows)]
const ACTIVATION_NAME: &str = "Local\\Tenon.SingleInstance.Activate.v1";
#[cfg(windows)]
const READY_NAME: &str = "Local\\Tenon.SingleInstance.ElevatedReady.v1";
/// 「接管请求」事件：当前实例用 `schtasks /Run` 拉起免 UAC 的提权实例时，
/// 因为任务动作命令行固定为 `"<exe>" --autostart`、**无法注入 `--elevated-restart`**，
/// 所以用这个命名事件告诉被任务拉起的新实例「你是来接管本实例的」。
/// 只有已提权的新实例会消费它（`consume_takeover_request`）。
#[cfg(windows)]
const TAKEOVER_REQUEST_NAME: &str = "Local\\Tenon.SingleInstance.TakeoverRequest.v1";
#[cfg(windows)]
const SYNCHRONIZE: u32 = 0x0010_0000;
#[cfg(windows)]
const WAIT_OBJECT_0: u32 = 0;
#[cfg(windows)]
const INFINITE: u32 = u32::MAX;

#[cfg(windows)]
static ACTIVATION_EVENT: AtomicIsize = AtomicIsize::new(0);

/// 旧实例常驻持有的「接管就绪」事件句柄（0 表示尚未创建）。
///
/// 就绪事件是手动复位事件：只有常驻持有者存在时，信号才不会随
/// `signal_ready()` 那边的 Create→Set→Close 一起消失。
#[cfg(windows)]
static READY_EVENT: AtomicIsize = AtomicIsize::new(0);

/// 当前实例常驻持有的「接管请求」事件句柄（0 表示尚未创建）。
#[cfg(windows)]
static TAKEOVER_REQUEST_EVENT: AtomicIsize = AtomicIsize::new(0);

#[cfg(windows)]
struct EventSecurity {
    descriptor: PSECURITY_DESCRIPTOR,
    attributes: SECURITY_ATTRIBUTES,
}

#[cfg(windows)]
impl Drop for EventSecurity {
    fn drop(&mut self) {
        if !self.descriptor.is_null() {
            unsafe { LocalFree(self.descriptor as *mut std::ffi::c_void) };
        }
    }
}

/// 取当前进程令牌的用户 SID 字符串（`S-1-5-21-…`）。
/// UAC 提权前后用户 SID 不变，因此同一用户的中等完整性进程与管理员进程
/// 拿到的是同一个 SID，跨用户则是不同的 SID。
#[cfg(windows)]
fn current_user_sid() -> Option<String> {
    unsafe {
        let mut token: windows_sys::Win32::Foundation::HANDLE = std::ptr::null_mut();
        if OpenProcessToken(GetCurrentProcess(), TOKEN_QUERY, &mut token) == 0 {
            return None;
        }
        let mut needed: u32 = 0;
        GetTokenInformation(token, TokenUser, std::ptr::null_mut(), 0, &mut needed);
        if needed == 0 {
            CloseHandle(token);
            return None;
        }
        let mut buffer = vec![0u8; needed as usize];
        let ok = GetTokenInformation(
            token,
            TokenUser,
            buffer.as_mut_ptr() as *mut std::ffi::c_void,
            needed,
            &mut needed,
        );
        CloseHandle(token);
        if ok == 0 {
            return None;
        }
        let user = &*(buffer.as_ptr() as *const TOKEN_USER);
        let mut text: windows_sys::core::PWSTR = std::ptr::null_mut();
        if ConvertSidToStringSidW(user.User.Sid, &mut text) == 0 || text.is_null() {
            return None;
        }
        let mut len = 0usize;
        while *text.add(len) != 0 {
            len += 1;
        }
        let sid = String::from_utf16_lossy(std::slice::from_raw_parts(text, len));
        LocalFree(text as *mut std::ffi::c_void);
        Some(sid)
    }
}

/// 命名事件默认带创建者的完整性标签，管理员实例创建的 High 标签会把普通
/// 权限启动器挡在 OpenEvent 之外。显式给会话内事件低标签和写权限，确保
/// 普通双击能唤起管理员窗口；事件本身不承载路径或参数。
///
/// DACL 只授予 **当前用户 SID** 完全控制（不再给 Everyone / WD）：
/// 同一用户启动的第二个实例（无论是否提权）SID 相同，仍可 OpenEvent 唤醒
/// 旧实例；其他登录用户与其他会话被拒绝，无法向本实例注入激活信号。
#[cfg(windows)]
fn event_security() -> Option<EventSecurity> {
    let sid = current_user_sid()?;
    let sddl = wide(&format!("D:P(A;;GA;;;{sid})S:(ML;;NW;;;LW)"));
    let mut descriptor: PSECURITY_DESCRIPTOR = std::ptr::null_mut();
    let ok = unsafe {
        ConvertStringSecurityDescriptorToSecurityDescriptorW(
            sddl.as_ptr(), SDDL_REVISION_1, &mut descriptor, std::ptr::null_mut())
    };
    if ok == 0 {
        return None;
    }
    Some(EventSecurity {
        descriptor,
        attributes: SECURITY_ATTRIBUTES {
            nLength: std::mem::size_of::<SECURITY_ATTRIBUTES>() as u32,
            lpSecurityDescriptor: descriptor as *mut std::ffi::c_void,
            bInheritHandle: 0,
        },
    })
}

#[cfg(windows)]
fn wide(value: &str) -> Vec<u16> {
    value.encode_utf16().chain(Some(0)).collect()
}

#[cfg(windows)]
fn permit_foreground() {
    // 只允许本进程刚触发的窗口激活；不改变令牌、不传入可执行路径。
    unsafe { windows_sys::Win32::UI::WindowsAndMessaging::AllowSetForegroundWindow(u32::MAX) };
}

#[cfg(windows)]
fn signal_handle(handle: *mut std::ffi::c_void) {
    permit_foreground();
    unsafe { SetEvent(handle) };
}

/// 通知已存在的实例显示窗口。无实例（或对象不可用）时返回 false。
#[cfg(windows)]
pub fn signal_existing() -> bool {
    let name = wide(ACTIVATION_NAME);
    let handle = unsafe { OpenEventW(EVENT_MODIFY_STATE, 0, name.as_ptr()) };
    if handle.is_null() {
        return false;
    }
    signal_handle(handle);
    unsafe { CloseHandle(handle) };
    true
}

#[cfg(windows)]
fn create_event(name: &str, manual: bool) -> Result<(windows_sys::Win32::Foundation::HANDLE, bool), u32> {
    let security = event_security().ok_or_else(|| unsafe { GetLastError() })?;
    let name = wide(name);
    let handle = unsafe {
        CreateEventW(&security.attributes, manual as i32, 0, name.as_ptr())
    };
    if handle.is_null() {
        return Err(unsafe { GetLastError() });
    }
    let exists = unsafe { GetLastError() } == ERROR_ALREADY_EXISTS;
    Ok((handle, exists))
}

/// 抢占结果：区分「正常唤起已有实例」与「接管等待超时 / 事件不可用」，
/// 让 `--elevated-restart` 的失败不再以退出码 0 静默结束。
#[cfg(windows)]
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum ClaimOutcome {
    /// 本进程成为唯一主实例。
    Primary,
    /// 已有实例收到激活信号，本进程正常退出。
    SignaledExisting,
    /// 接管模式下旧实例在超时内没有释放事件。
    PreviousStillRunning,
    /// 事件对象本身不可用（CreateEventW / 安全描述符失败）。
    Unavailable,
}

#[cfg(windows)]
fn claim_named(name: &str, takeover_after: Option<Duration>) -> ClaimOutcome {
    let started = Instant::now();
    loop {
        match create_event(name, false) {
            Ok((handle, false)) => {
                let old = ACTIVATION_EVENT.swap(handle as isize, Ordering::AcqRel);
                if old != 0 {
                    unsafe { CloseHandle(old as *mut std::ffi::c_void) };
                }
                return ClaimOutcome::Primary;
            }
            Ok((handle, true)) => {
                if takeover_after.is_none() {
                    // 普通二次启动只负责唤起已有窗口，绝不抢占它的事件或数据目录。
                    signal_handle(handle);
                    unsafe { CloseHandle(handle) };
                    return ClaimOutcome::SignaledExisting;
                }
                // 接管模式：旧实例收到退出请求后关闭句柄；短暂重试，不向旧实例
                // 提前发激活信号，否则旧实例可能在退出前把窗口重新显示出来。
                unsafe { CloseHandle(handle) };
                if started.elapsed() >= takeover_after.unwrap_or_default() {
                    eprintln!("[forui] instance: 等待前一个实例退出超时");
                    return ClaimOutcome::PreviousStillRunning;
                }
                std::thread::sleep(Duration::from_millis(40));
            }
            Err(code) => {
                // 没有可靠事件时宁可由操作系统拒绝第二个进程，也不能悄悄开双实例。
                eprintln!("[forui] instance: CreateEventW failed ({code})");
                return ClaimOutcome::Unavailable;
            }
        }
    }
}

/// 抢占主实例事件。`wait_for_previous_exit` 仅用于已经过用户授权的显式提权重启。
///
/// 等待上限必须大于旧实例的握手等待上限（旧实例 `wait_for_takeover(30s)`，
/// 见 legionauto/commands.rs 与 tunneldeck/login_item.rs），并留出旧实例
/// 收到信号后退出、关闭 ACTIVATION 句柄的余量：30s + 15s = 45s。
/// 旧实例超时后仍保留常驻 READY 句柄，用户可以再次点击重试。
#[cfg(windows)]
pub fn claim_primary(wait_for_previous_exit: bool) -> ClaimOutcome {
    claim_named(
        ACTIVATION_NAME,
        wait_for_previous_exit.then(|| Duration::from_secs(45)),
    )
}

#[cfg(windows)]
pub fn install_watcher(app: tauri::AppHandle) {
    let raw = ACTIVATION_EVENT.load(Ordering::Acquire);
    if raw == 0 {
        return;
    }
    let spawned = std::thread::Builder::new()
        .name("forui-single-instance".into())
        .spawn(move || {
            loop {
                let result = unsafe {
                    WaitForSingleObject(raw as *mut std::ffi::c_void, INFINITE)
                };
                if result != WAIT_OBJECT_0 {
                    eprintln!("[forui] instance: activation wait failed ({result})");
                    break;
                }
                let app = app.clone();
                let _ = app.clone().run_on_main_thread(move || {
                    use tauri::Manager;
                    if let Some(win) = app.get_webview_window("main") {
                        let _ = win.unminimize();
                        let hidden = std::env::var("FORUI_HIDDEN").map(|v| v == "1").unwrap_or(false);
                        if !hidden {
                            let _ = win.show();
                            crate::sync_rendering(&win);
                            // 窗口已重新可见：与 show_main_window 一致恢复托盘期间暂停的后台轮询。
                            crate::resume_background_pollers();
                        }
                        let _ = win.set_focus();
                    }
                });
            }
        });
    if let Err(err) = spawned {
        eprintln!("[forui] instance: 无法启动激活监听线程：{err}");
    }
}

/// 旧实例在请求 UAC 前清除上一次的接管就绪信号，并**常驻持有**该事件句柄。
///
/// 关键点：就绪事件是手动复位事件，只要本进程一直持有句柄，内核对象就不会
/// 随 `signal_ready()` 那边的 Create→Set→Close 一起销毁，SetEvent 之后信号
/// 会一直保持到下一次 `ResetEvent`，`wait_for_takeover` 的 40ms 轮询不会错过。
/// 句柄保留到接管完成（`wait_for_takeover` 返回 true 时释放）或进程退出；
/// 超时保留旧实例时句柄仍在，用户可以再次点击重试。
#[cfg(windows)]
pub fn prepare_takeover() -> Result<(), String> {
    let held = READY_EVENT.load(Ordering::Acquire);
    let handle = if held != 0 {
        // 已有常驻句柄（例如上一次握手超时后重试）：复用并重新复位，不重复创建。
        held as windows_sys::Win32::Foundation::HANDLE
    } else {
        let (handle, _) = create_event(READY_NAME, true)
            .map_err(|code| format!("无法准备管理员重启事件（{code}）"))?;
        let old = READY_EVENT.swap(handle as isize, Ordering::AcqRel);
        if old != 0 {
            unsafe { CloseHandle(old as *mut std::ffi::c_void) };
        }
        handle
    };
    if unsafe { ResetEvent(handle) } == 0 {
        return Err("无法重置管理员重启事件".into());
    }
    Ok(())
}

/// 已提权的新实例在进入接管等待前通知旧实例：UAC 流程已经成功并抵达 main。
/// 事件对象由旧实例常驻持有，这里 Create→Set→Close 不会销毁它，信号保持有效。
#[cfg(windows)]
pub fn signal_ready() {
    match create_event(READY_NAME, true) {
        Ok((handle, _)) => {
            unsafe { SetEvent(handle) };
            unsafe { CloseHandle(handle) };
        }
        // 与 claim_named 一致：创建失败不能静默吞掉，否则旧实例永远等不到信号。
        Err(code) => eprintln!("[forui] instance: CreateEventW failed ({code})"),
    }
}

/// 旧实例看到真实的新进程发出就绪信号后才退出，避免新进程尚未启动就盲退。
#[cfg(windows)]
pub fn wait_for_takeover(timeout: Duration) -> bool {
    let name = wide(READY_NAME);
    let started = Instant::now();
    loop {
        let handle = unsafe { OpenEventW(SYNCHRONIZE | EVENT_MODIFY_STATE, 0, name.as_ptr()) };
        if !handle.is_null() {
            let ready = unsafe { WaitForSingleObject(handle, 0) } == WAIT_OBJECT_0;
            unsafe { CloseHandle(handle) };
            if ready {
                // 接管完成：本进程即将退出，释放常驻句柄（超时路径不释放，保留重试能力）。
                let held = READY_EVENT.swap(0, Ordering::AcqRel);
                if held != 0 {
                    unsafe { CloseHandle(held as *mut std::ffi::c_void) };
                }
                return true;
            }
        }
        if started.elapsed() >= timeout {
            return false;
        }
        std::thread::sleep(Duration::from_millis(40));
    }
}

/// 提权实例启动后自愈开机自启任务：任务不存在或 `/TR` 与当前 exe 不一致时才更新，
/// 一致则不重写；未提权时直接返回（注册 `/RL HIGHEST` 任务需要管理员权限）。
///
/// `tunneldeck` 在 lib 内是私有模块，所以由本模块把入口转出给 `main.rs` 调用。
#[cfg(windows)]
pub fn heal_autostart_task() {
    crate::tunneldeck::login_item::heal_if_needed();
}

#[cfg(not(windows))]
pub fn heal_autostart_task() {}

/// 主实例启动时处理「待完成自启注册」标记：已提权则自动注册，未提权则清除标记。
/// 任何情况下都不会主动请求提权（启动时不弹 UAC）。
#[cfg(windows)]
pub fn complete_pending_autostart() {
    crate::tunneldeck::login_item::complete_pending_autostart();
}

#[cfg(not(windows))]
pub fn complete_pending_autostart() {}

/// 通过 UAC 重新启动同一个已安装可执行文件；不接收任意路径/命令行参数。
#[cfg(windows)]
pub fn relaunch_elevated() -> Result<(), String> {
    use std::os::windows::ffi::OsStrExt;
    use windows_sys::Win32::UI::Shell::ShellExecuteW;
    let exe = std::env::current_exe().map_err(|err| format!("无法定位当前程序：{err}"))?;
    prepare_takeover()?;
    let file: Vec<u16> = exe.as_os_str().encode_wide().chain(Some(0)).collect();
    let args: Vec<u16> = "--elevated-restart".encode_utf16().chain(Some(0)).collect();
    // 提权子进程不继承旧实例可能位于下载目录等位置的当前目录。
    let mut dir = vec![0u16; 260];
    let len = unsafe { GetSystemDirectoryW(dir.as_mut_ptr(), dir.len() as u32) };
    if len == 0 || len as usize >= dir.len() {
        return Err("无法定位 Windows 系统目录".into());
    }
    dir.truncate(len as usize);
    dir.push(0);
    let result = unsafe {
        ShellExecuteW(
            std::ptr::null_mut(),
            windows_sys::w!("runas"),
            file.as_ptr(),
            args.as_ptr(),
            dir.as_ptr(),
            1,
        )
    };
    if result as isize <= 32 {
        let code = unsafe { GetLastError() };
        if code == 1223 {
            return Err("已取消管理员授权".into());
        }
        return Err(format!("无法请求管理员权限（ShellExecuteW={}）", result as isize));
    }
    Ok(())
}

/// 免 UAC 提权路径：让已登记的 `/RL HIGHEST` 开机自启任务立刻运行一次。
///
/// 只在「任务存在 + 登记动作与当前 exe 一致」时才用，保证拉起的是当前程序；
/// 本函数**不创建、不修改、不删除任务**（`login_item::run_task` 只有 `schtasks /Run`）。
/// 任务动作固定为 `"<exe>" --autostart`，无法带 `--elevated-restart`，所以先置位
/// 「接管请求」事件，由被拉起的提权实例在 `main()` 里消费并走与 `--elevated-restart`
/// 等价的接管路径（`signal_ready` + `claim_primary(true)`）。
/// 任何一步失败都返回 `Err`，由调用方退回 `runas`（UAC）。
#[cfg(windows)]
fn relaunch_via_task() -> Result<(), String> {
    use crate::tunneldeck::login_item as login;
    let exe = std::env::current_exe().map_err(|err| format!("无法定位当前程序：{err}"))?;
    if !login::task_exists() {
        return Err("开机自启任务不存在".into());
    }
    match login::task_action_registered() {
        Some(action) if action.eq_ignore_ascii_case(&login::task_action(&exe)) => {}
        other => return Err(format!("自启任务动作与当前程序不一致（{other:?}）")),
    }
    // READY 事件必须先常驻持有并复位，新实例的 signal_ready 才不会丢失。
    prepare_takeover()?;
    prepare_takeover_request()?;
    if let Err(err) = login::run_task() {
        // /Run 失败：立刻撤销接管请求，避免之后某次普通启动误把它当成接管。
        cancel_takeover_request();
        return Err(err);
    }
    Ok(())
}

/// 置位「接管请求」事件（手动复位、常驻持有句柄，与 READY 事件同理）。
#[cfg(windows)]
fn prepare_takeover_request() -> Result<(), String> {
    let held = TAKEOVER_REQUEST_EVENT.load(Ordering::Acquire);
    let handle = if held != 0 {
        held as windows_sys::Win32::Foundation::HANDLE
    } else {
        let (handle, _) = create_event(TAKEOVER_REQUEST_NAME, true)
            .map_err(|code| format!("无法准备接管请求事件（{code}）"))?;
        let old = TAKEOVER_REQUEST_EVENT.swap(handle as isize, Ordering::AcqRel);
        if old != 0 {
            unsafe { CloseHandle(old as *mut std::ffi::c_void) };
        }
        handle
    };
    if unsafe { ResetEvent(handle) } == 0 {
        return Err("无法重置接管请求事件".into());
    }
    unsafe { SetEvent(handle) };
    Ok(())
}

/// 撤销并释放「接管请求」事件（/Run 失败或握手超时后调用）。
#[cfg(windows)]
fn cancel_takeover_request() {
    let raw = TAKEOVER_REQUEST_EVENT.swap(0, Ordering::AcqRel);
    if raw != 0 {
        unsafe { CloseHandle(raw as *mut std::ffi::c_void) };
    }
}

/// 已提权的新实例消费「接管请求」：事件已置位则复位并返回 true（只消费一次）。
///
/// 只有 `main()` 里已确认 `is_elevated()` 的实例才会调用；普通权限的二次启动
/// 不会调用，因此不会误认领接管。未提权的任务实例即使被拉起也什么都不做。
#[cfg(windows)]
pub fn consume_takeover_request() -> bool {
    let name = wide(TAKEOVER_REQUEST_NAME);
    let handle = unsafe { OpenEventW(SYNCHRONIZE | EVENT_MODIFY_STATE, 0, name.as_ptr()) };
    if handle.is_null() {
        return false;
    }
    let requested = unsafe { WaitForSingleObject(handle, 0) } == WAIT_OBJECT_0;
    if requested {
        unsafe { ResetEvent(handle) };
    }
    unsafe { CloseHandle(handle) };
    requested
}

/// 请求一次提权重启，并在新实例发出就绪信号后执行 `on_takeover`（旧实例交接退出）。
///
/// 顺序固定且**最多两次尝试**：
/// 1. 先走免 UAC 的计划任务路径（`relaunch_via_task`）；任务不存在 / 动作不一致 /
///    `schtasks /Run` 失败时立刻退回 `relaunch_elevated()`（`ShellExecuteW("runas")`，UAC）。
/// 2. 后台线程等 `wait_for_takeover(timeout)`；任务路径握手超时再退回一次 `runas`。
/// 拒绝 UAC / ShellExecuteW 失败直接返回 `Err`；第二次仍超时只记日志、保留当前实例，
/// 绝不重试，因此不会循环弹 UAC。
#[cfg(windows)]
pub fn request_elevated_restart<F>(timeout: Duration, on_takeover: F) -> Result<(), String>
where
    F: FnOnce() + Send + 'static,
{
    let started_via_task = match relaunch_via_task() {
        Ok(()) => {
            eprintln!("[forui] instance: 已通过计划任务请求管理员权限（免 UAC），等待新实例就绪");
            true
        }
        Err(err) => {
            eprintln!("[forui] instance: 计划任务免 UAC 提权不可用（{err}），退回 UAC 请求");
            relaunch_elevated()?;
            false
        }
    };
    let mut on_takeover = Some(on_takeover);
    let spawned = std::thread::Builder::new()
        .name("forui-elevate-handover".into())
        .spawn(move || {
            if wait_for_takeover(timeout) {
                eprintln!("[forui] instance: 提权实例已就绪，当前实例交接退出");
                if let Some(on_takeover) = on_takeover.take() {
                    on_takeover();
                }
                return;
            }
            cancel_takeover_request();
            if !started_via_task {
                eprintln!("[forui] instance: 未收到提权实例就绪信号，保留当前实例（不重复请求提权）");
                return;
            }
            // 任务路径拉起的实例没有握手成功：退回一次 runas（唯一的第二次尝试）。
            eprintln!("[forui] instance: 计划任务提权未握手成功，退回 UAC 请求一次");
            if let Err(err) = relaunch_elevated() {
                eprintln!("[forui] instance: UAC 请求失败，保留当前实例：{err}");
                return;
            }
            if wait_for_takeover(timeout) {
                eprintln!("[forui] instance: 提权实例已就绪，当前实例交接退出");
                if let Some(on_takeover) = on_takeover.take() {
                    on_takeover();
                }
            } else {
                eprintln!("[forui] instance: 未收到提权实例就绪信号，保留当前实例（不重复请求提权）");
            }
        });
    spawned
        .map(|_| ())
        .map_err(|err| format!("无法启动提权交接等待线程：{err}"))
}

#[cfg(test)]
mod tests {
    #[cfg(windows)]
    use super::*;

    #[cfg(windows)]
    #[test]
    fn takeover_request_is_set_then_consumed_once() {
        // 无接管请求时（事件不存在）必须返回 false，普通启动不会误认领接管。
        cancel_takeover_request();
        assert!(!consume_takeover_request());
        prepare_takeover_request().expect("prepare takeover request");
        assert!(consume_takeover_request());
        // 手动复位事件：消费后不再置位，重复启动不会反复接管。
        assert!(!consume_takeover_request());
        cancel_takeover_request();
        assert!(!consume_takeover_request());
    }

    #[cfg(windows)]
    #[test]
    fn second_claim_signals_without_becoming_primary() {
        let name = format!("Local\\Tenon.InstanceTest.{}", std::process::id());
        assert_eq!(claim_named(&name, None), ClaimOutcome::Primary);
        let raw = ACTIVATION_EVENT.swap(0, Ordering::AcqRel);
        assert_ne!(raw, 0);
        let handle = raw as windows_sys::Win32::Foundation::HANDLE;
        // 仍由测试持有原句柄时，第二次 claim 必须失败并留下激活信号。
        assert_eq!(claim_named(&name, None), ClaimOutcome::SignaledExisting);
        let result = unsafe { WaitForSingleObject(handle, 0) };
        assert_eq!(result, WAIT_OBJECT_0);
        unsafe { CloseHandle(handle) };
    }

    #[cfg(windows)]
    #[test]
    fn takeover_retries_while_the_first_instance_is_alive() {
        let name = format!("Local\\Tenon.TakeoverTest.{}", std::process::id());
        assert_eq!(claim_named(&name, None), ClaimOutcome::Primary);
        let raw = ACTIVATION_EVENT.swap(0, Ordering::AcqRel);
        assert_ne!(raw, 0);
        let handle = raw as windows_sys::Win32::Foundation::HANDLE;
        let started = Instant::now();
        assert_eq!(
            claim_named(&name, Some(Duration::from_millis(120))),
            ClaimOutcome::PreviousStillRunning
        );
        assert!(started.elapsed() >= Duration::from_millis(120));
        unsafe { CloseHandle(handle) };
        // 旧实例释放后，同样带接管标志的实例可以成为唯一主实例。
        assert_eq!(
            claim_named(&name, Some(Duration::from_millis(120))),
            ClaimOutcome::Primary
        );
        let new_raw = ACTIVATION_EVENT.swap(0, Ordering::AcqRel);
        assert_ne!(new_raw, 0);
        unsafe { CloseHandle(new_raw as windows_sys::Win32::Foundation::HANDLE) };
    }
}
