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
    let outcome = app_lib::instance::claim_primary(takeover);
    if outcome != app_lib::instance::ClaimOutcome::Primary {
        if takeover {
            // 接管失败（20 秒内旧实例未退出 / 事件对象不可用）必须报错并以非零
            // 退出码结束，避免调用方把「没重启成功」当成成功。
            let message = match outcome {
                app_lib::instance::ClaimOutcome::PreviousStillRunning => {
                    "无法完成管理员重启：前一个 Tenon 尚未退出。\0"
                }
                _ => "无法完成管理员重启：单实例事件不可用。\0",
            };
            let text: Vec<u16> = message.encode_utf16().collect();
            unsafe {
                windows_sys::Win32::UI::WindowsAndMessaging::MessageBoxW(
                    std::ptr::null_mut(), text.as_ptr(), windows_sys::w!("Tenon 榫卯"), 0x10);
            }
            eprintln!("[forui] instance: 管理员重启失败（{outcome:?}）");
            std::process::exit(1);
        }
        // 普通二次启动：已唤起已有实例，正常退出（退出码 0，行为不变）。
        return;
    }
    // 主实例已确定：先处理「待完成自启注册」标记（仅用户此前打开过自启开关时存在），
    // 再在提权运行时自愈开机自启任务（任务计划 /RL HIGHEST，登录时无 UAC）。
    app_lib::instance::complete_pending_autostart();
    app_lib::instance::heal_autostart_task();
    app_lib::run();
}

#[cfg(not(windows))]
fn main() {
    app_lib::run();
}
