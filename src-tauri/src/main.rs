// Prevents additional console window on Windows in release, DO NOT REMOVE!!
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

/// 启动自动提权被拒绝（用户点了「否」/ ShellExecuteW 失败）时的一次性提示。
///
/// 只提示一次、只弹信息框，不重试、不再请求提权；`FORUI_HIDDEN=1` 的无头校验环境不弹。
/// 提示之后进程继续以普通权限运行，全部功能可用（切电源模式仍会报权限不足，
/// 界面里的 `legion_status` 也会给出「需要管理员权限」的说明）。
#[cfg(windows)]
fn notify_elevation_refused(detail: &str) {
    if std::env::var("FORUI_HIDDEN").map(|v| v == "1").unwrap_or(false) {
        return;
    }
    let message = format!(
        "Tenon 需要管理员权限才能切换电源模式。\n本次未获得授权（{detail}），\
         已继续以普通权限运行。\n稍后可在托盘菜单点击「以管理员身份重启」再次授权。\0"
    );
    let text: Vec<u16> = message.encode_utf16().collect();
    unsafe {
        windows_sys::Win32::UI::WindowsAndMessaging::MessageBoxW(
            std::ptr::null_mut(), text.as_ptr(), windows_sys::w!("Tenon 榫卯"), 0x40);
    }
}

#[cfg(windows)]
fn main() {
    // 常驻即提权：未提权启动时自动走一次现有 UAC 握手（READY 事件 + 45 秒接管等待），
    // 以管理员身份重启自己；新实例接管后旧实例退出。已提权启动不再触发任何重启。
    let args: Vec<std::ffi::OsString> = std::env::args_os().collect();
    let takeover_arg = args.iter().any(|arg| arg == "--elevated-restart");
    let elevated = app_lib::legionauto::win::is_elevated();
    // 免 UAC 路径：计划任务（/RL HIGHEST）拉起的实例命令行固定为 `--autostart`，
    // 无法带 `--elevated-restart`，由旧实例在 `schtasks /Run` 之前置位的
    // 「接管请求」事件识别。只在已提权时消费，普通权限的二次启动不会认领接管。
    let takeover_requested =
        elevated && !takeover_arg && app_lib::instance::consume_takeover_request();
    // 固定参数本身不产生权限；只有真正提权后的新进程才能认领就绪信号。
    let takeover = elevated && (takeover_arg || takeover_requested);
    if takeover {
        app_lib::instance::signal_ready();
    }
    // 先抢占单实例：已有实例（无论是否提权）时本进程只发唤醒信号并退出，
    // 绝不各自提权、绝不弹 UAC（与上游 TrayApp 的「已有提权实例则直接退出」一致）。
    let outcome = app_lib::instance::claim_primary(takeover);
    if outcome != app_lib::instance::ClaimOutcome::Primary {
        if takeover {
            // 接管失败（45 秒内旧实例未退出 / 事件对象不可用）必须报错并以非零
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

    // 本进程是唯一主实例。启动自动提权只在「未提权 + 非提权重启子进程」时请求：
    // 先走计划任务（免 UAC），不可用再退回 runas（UAC）；拒绝 UAC / 握手失败 / 超时都
    // 继续以普通权限运行并提示一次，不重试、不循环弹窗。
    // 已移除 `--no-elevate` 逃生阀：启动时未提权就必须尝试提权。
    // 无头校验环境 FORUI_HIDDEN=1 不请求提权（不会产生可交互的 UAC / 任务启动）。
    let headless = std::env::var("FORUI_HIDDEN").map(|v| v == "1").unwrap_or(false);
    let auto_elevate = !elevated && !takeover_arg && !headless;
    let mut handover_pending = false;
    if auto_elevate {
        match app_lib::instance::request_elevated_restart(
            std::time::Duration::from_secs(30),
            || std::process::exit(0),
        ) {
            Ok(()) => {
                eprintln!("[forui] instance: 已请求管理员权限，新实例就绪后交接");
                handover_pending = true;
            }
            Err(err) => {
                eprintln!("[forui] instance: 自动提权未发起，继续以普通权限运行：{err}");
                notify_elevation_refused(&err);
            }
        }
    }

    // 主实例已确定：先处理「待完成自启注册」标记（仅用户此前打开过自启开关时存在），
    // 再在提权运行时自愈开机自启任务（任务计划 /RL HIGHEST，登录时无 UAC）。
    // 已发起交接时跳过标记处理：未提权分支会清标记，而注册应由接管后的提权实例完成。
    if !handover_pending {
        app_lib::instance::complete_pending_autostart();
    }
    app_lib::instance::heal_autostart_task();
    app_lib::run();
}

#[cfg(not(windows))]
fn main() {
    app_lib::run();
}
