// Prevents additional console window on Windows in release, DO NOT REMOVE!!
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

#[cfg(windows)]
fn main() {
    // 默认以中等完整性运行：登录自启、TunnelDeck 与普通 LegionAuto 采样都不再
    // 触发 UAC。管理员能力只能由用户在界面中显式请求 UAC 后启用。
    let takeover_arg = std::env::args_os().any(|arg| arg == "--elevated-restart");
    // 固定参数本身不产生权限；只有 UAC 真正提权后的新进程才能认领就绪信号。
    let takeover = takeover_arg && app_lib::legionauto::win::is_elevated();
    if takeover {
        app_lib::instance::signal_ready();
    }
    if !app_lib::instance::claim_primary(takeover) {
        if takeover {
            let text: Vec<u16> = "无法完成管理员重启：前一个 Tenon 尚未退出。\0".encode_utf16().collect();
            unsafe {
                windows_sys::Win32::UI::WindowsAndMessaging::MessageBoxW(
                    std::ptr::null_mut(), text.as_ptr(), windows_sys::w!("Tenon 榫卯"), 0x10);
            }
        }
        return;
    }
    app_lib::run();
}

#[cfg(not(windows))]
fn main() {
    app_lib::run();
}
