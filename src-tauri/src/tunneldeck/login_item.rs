//! `launch_at_login`：把「开机启动」注册成**任务计划程序任务**，登录时以最高权限拉起。
//!
//! 旧实现写 HKCU\...\Run 的 `ForuiDesktop` 值。Run 项由 explorer 以中等完整性启动，
//! 因此登录启动拿不到管理员权限；想要管理员只能每次点 UAC。
//!
//! 现在改为 `schtasks /Create /SC ONLOGON /RL HIGHEST`：任务计划程序在登录时用
//! 当前用户的最高权限令牌启动，**不弹 UAC**。代价是注册任务本身需要管理员权限，
//! 所以 `apply(true)` 只在进程已提权时执行——用户在界面里点过一次 UAC
//! （LegionAuto 的显式提权重启）之后完成一次性设置，之后每次开机都不再弹。
//!
//! 任务名固定为 [`TASK_NAME`]，删除时按同一名字删，不会碰到用户的其他任务。
//! 不使用 `/IT`（仅交互登录时运行），避免非交互登录时不启动。
//!
//! 仍然保留对旧 Run 项的读取与清理：升级后首次以管理员身份启动时把旧值迁移成任务，
//! 避免「界面显示已关闭但旧值仍在自启」或「新旧两条自启同时触发」。
//!
//! 这是**唯一**的开机自启实现：设置页（settings_set_autostart）与 TunnelDeck 的
//! `td_set_auto_start` 共用本模块。

use std::path::Path;

/// 任务计划程序里的固定任务名（创建 / 查询 / 删除都用它）。
pub const TASK_NAME: &str = "ForUI AutoStart";
/// 旧版本写入的 HKCU Run 键（仅用于迁移与清理）。
pub const RUN_KEY: &str = r"HKCU\Software\Microsoft\Windows\CurrentVersion\Run";
/// 旧版本写入的注册表值名。
pub const VALUE_NAME: &str = "ForuiDesktop";
/// `reg.exe delete` 找不到值时的退出码（视为幂等成功）。
const REG_NOT_FOUND_EXIT: i32 = 1;

/// 任务的 `/TR` 数据：`"<exe 路径>" --autostart`（`--autostart` 让开机启动直接隐藏到托盘）。
pub fn task_action(exe: &Path) -> String {
    format!("\"{}\" --autostart", exe.display())
}

/// `schtasks /Create ...` 的参数（不含程序名），单测直接校验拼写。
///
/// `/TR` 的值自带一层双引号包住 exe 路径，兼容含空格的安装路径；
/// 不用 `/IT`、不用 `/NP`、不指定 `/RU`（默认当前用户、仅登录时运行）。
pub fn create_args(exe: &Path) -> Vec<String> {
    vec![
        "/Create".to_string(),
        "/TN".to_string(),
        TASK_NAME.to_string(),
        "/TR".to_string(),
        task_action(exe),
        "/SC".to_string(),
        "ONLOGON".to_string(),
        "/RL".to_string(),
        "HIGHEST".to_string(),
        "/F".to_string(),
    ]
}

/// `schtasks /Run ...` 的参数（不含程序名）：立即运行已登记的任务，**不修改任务定义**。
///
/// 任务本身带 `/RL HIGHEST`，所以由任务计划程序拉起的实例直接拿到管理员令牌、不弹 UAC。
/// 任务的动作命令行是固定的 `"<exe>" --autostart`，无法注入 `--elevated-restart`，
/// 接管语义由 `instance` 模块的「接管请求」命名事件补齐（见 `instance::relaunch_via_task`）。
pub fn run_args() -> Vec<String> {
    vec!["/Run".to_string(), "/TN".to_string(), TASK_NAME.to_string()]
}

/// 立即运行已存在的自启任务。任务不存在 / 无权限 / 启动失败都返回 `Err`，
/// 调用方据此退回 `runas`（UAC）路径。本函数只运行任务，不创建、不修改、不删除。
#[cfg(windows)]
pub fn run_task() -> Result<(), String> {
    let output = run_schtasks(&run_args())?;
    if !output.status.success() {
        return Err(format!(
            "schtasks /Run 失败（退出码 {:?}）: {}",
            output.status.code(),
            describe(&output)
        ));
    }
    Ok(())
}

#[cfg(not(windows))]
pub fn run_task() -> Result<(), String> {
    Err("仅支持 Windows".to_string())
}

/// `schtasks /Delete ...` 的参数（不含程序名），只删固定任务名。
pub fn delete_args() -> Vec<String> {
    vec![
        "/Delete".to_string(),
        "/TN".to_string(),
        TASK_NAME.to_string(),
        "/F".to_string(),
    ]
}

/// `schtasks /Query ...` 的参数（不含程序名）。`/FO LIST /V` 便于按行取值。
pub fn query_args() -> Vec<String> {
    vec![
        "/Query".to_string(),
        "/TN".to_string(),
        TASK_NAME.to_string(),
        "/FO".to_string(),
        "LIST".to_string(),
        "/V".to_string(),
    ]
}

/// 从 `schtasks /Query /FO LIST /V` 的输出里取出 `/TR` 那一行的值。
///
/// 输出标签随系统语言变化（`Task To Run:` / `要运行的任务:`），所以不匹配标签，
/// 只比较「第一个冒号之后的值」是否等于期望的动作串。
pub fn action_from_query_output(stdout: &str) -> Option<String> {
    for line in stdout.lines() {
        let Some(idx) = line.find(':') else { continue };
        let value = line[idx + 1..].trim();
        if value.starts_with('"') || value.starts_with('\'') {
            return Some(value.to_string());
        }
    }
    None
}

#[cfg(windows)]
fn run_schtasks(args: &[String]) -> Result<std::process::Output, String> {
    use std::os::windows::process::CommandExt;
    use std::process::Command;
    Command::new("schtasks.exe")
        .args(args)
        .creation_flags(super::store::CREATE_NO_WINDOW)
        .output()
        .map_err(|err| format!("调用 schtasks.exe 失败: {err}"))
}

#[cfg(windows)]
fn describe(output: &std::process::Output) -> String {
    let stderr = String::from_utf8_lossy(&output.stderr).trim().to_string();
    if stderr.is_empty() {
        String::from_utf8_lossy(&output.stdout).trim().to_string()
    } else {
        stderr
    }
}

/// 任务是否存在（只判断查询是否成功，与 `/TR` 解析无关）。
#[cfg(windows)]
pub fn task_exists() -> bool {
    match run_schtasks(&query_args()) {
        Ok(output) => output.status.success(),
        Err(err) => {
            eprintln!("[forui] {err}");
            false
        }
    }
}

/// 查询任务当前登记的 `/TR`；任务不存在（查询失败）时返回 `None`。
#[cfg(windows)]
pub fn task_action_registered() -> Option<String> {
    match run_schtasks(&query_args()) {
        Ok(output) if output.status.success() => {
            action_from_query_output(&String::from_utf8_lossy(&output.stdout))
        }
        Ok(output) => {
            eprintln!(
                "[forui] 自启任务查询失败（退出码 {:?}）: {}",
                output.status.code(),
                describe(&output)
            );
            None
        }
        Err(err) => {
            eprintln!("[forui] {err}");
            None
        }
    }
}

#[cfg(windows)]
fn legacy_run_value_exists() -> bool {
    std::process::Command::new("reg")
        .args(["query", RUN_KEY, "/v", VALUE_NAME])
        .output()
        .map(|out| out.status.success())
        .unwrap_or(false)
}

#[cfg(windows)]
fn remove_legacy_run_value() -> Result<(), String> {
    let output = std::process::Command::new("reg")
        .args(["delete", RUN_KEY, "/v", VALUE_NAME, "/f"])
        .output()
        .map_err(|err| format!("调用 reg.exe 失败: {err}"))?;
    if output.status.success() || output.status.code() == Some(REG_NOT_FOUND_EXIT) {
        return Ok(());
    }
    Err(format!(
        "清理旧注册表自启项失败（退出码 {:?}）: {}",
        output.status.code(),
        describe(&output)
    ))
}

/// 「待完成自启注册」标记：只在用户打开自启开关且当前进程未提权时写入，
/// 提权后的新进程成为主实例时据此自动完成注册。放在本应用数据目录内。
#[cfg(windows)]
fn pending_marker_path() -> std::path::PathBuf {
    crate::legionauto::store::data_dir().join("autostart-pending.flag")
}

/// 写入待注册标记。失败只记日志并返回 `false`（不 panic、不影响主流程）。
#[cfg(windows)]
fn set_pending_autostart() -> bool {
    let path = pending_marker_path();
    if let Some(parent) = path.parent() {
        if let Err(err) = std::fs::create_dir_all(parent) {
            eprintln!("[forui] 自启待注册标记：创建目录失败（{}）: {err}", parent.display());
            return false;
        }
    }
    match std::fs::write(&path, b"1") {
        Ok(()) => {
            eprintln!("[forui] 自启待注册标记已写入: {}", path.display());
            true
        }
        Err(err) => {
            eprintln!("[forui] 自启待注册标记写入失败（{}）: {err}", path.display());
            false
        }
    }
}

/// 清除待注册标记；文件不存在视为成功。任何失败只记日志。
#[cfg(windows)]
fn clear_pending_autostart() {
    let path = pending_marker_path();
    match std::fs::remove_file(&path) {
        Ok(()) => eprintln!("[forui] 自启待注册标记已清除: {}", path.display()),
        Err(err) if err.kind() == std::io::ErrorKind::NotFound => {}
        Err(err) => eprintln!("[forui] 自启待注册标记清除失败（{}）: {err}", path.display()),
    }
}

#[cfg(windows)]
fn pending_autostart() -> bool {
    pending_marker_path().exists()
}

/// 提权重启已发起：等新实例发出就绪信号后退出当前（未提权）实例，完成交接。
/// 超时则保留当前实例与标记，不重复请求提权（标记由下次非提权启动清除）。
#[cfg(windows)]
fn spawn_handover_after_takeover() {
    std::thread::spawn(|| {
        if crate::instance::wait_for_takeover(std::time::Duration::from_secs(30)) {
            eprintln!("[forui] 自启：提权实例已就绪，当前实例退出以完成交接");
            std::process::exit(0);
        } else {
            eprintln!("[forui] 自启：未收到提权实例就绪信号，保留当前实例（不重复请求提权）");
        }
    });
}

/// 启动时调用（仅主实例）：发现待注册标记时完成注册。
///
/// - 已提权：调用 [`apply(true)`] 完成注册；**注册成功后才清标记**，失败则保留标记，
///   下次提权启动时再试一次（每次启动只试一次，不弹窗、不循环）。
/// - 未提权：直接清标记并记日志，**绝不**主动请求提权（启动时不弹 UAC）。
/// - debug 构建：只清标记不注册，避免把 `target\debug` 下的 exe 写进登录任务。
#[cfg(windows)]
pub fn complete_pending_autostart() {
    if !pending_autostart() {
        return;
    }
    if cfg!(debug_assertions) {
        clear_pending_autostart();
        eprintln!("[forui] 自启待注册标记：开发模式不注册，已清除");
        return;
    }
    if !crate::legionauto::win::is_elevated() {
        clear_pending_autostart();
        eprintln!("[forui] 自启待注册标记：当前进程未提权，已清除（不会自动请求提权）");
        return;
    }
    // 先注册、注册成功后才清标记：注册失败或注册过程中崩溃时标记仍在，
    // 用户的自启请求不会被静默丢弃，下次提权启动时再试一次。
    match apply(true) {
        Ok(()) => {
            clear_pending_autostart();
            eprintln!("[forui] 自启：已在提权进程中自动完成开机自启注册");
        }
        Err(err) => {
            eprintln!("[forui] 自启：自动完成开机自启注册失败，保留待注册标记待下次提权启动重试: {err}");
        }
    }
}

#[cfg(not(windows))]
pub fn complete_pending_autostart() {}

/// 开启/关闭开机启动。非 Windows 平台返回 unsupported 错误。
///
/// 开启：创建/更新任务（需要管理员权限，否则返回错误，不静默成功），并清掉旧 Run 项。
/// 关闭：删除任务（不存在则跳过）并清掉旧 Run 项。
#[cfg(windows)]
pub fn apply(enabled: bool) -> Result<(), String> {
    let exe = std::env::current_exe()
        .map_err(|err| format!("无法获取可执行文件路径，无法设置开机自启: {err}"))?;

    if enabled {
        if !crate::legionauto::win::is_elevated() {
            // 未提权：不再只报错，而是留「待完成自启注册」标记并复用现有的一次性
            // UAC 提权重启机制（`instance::relaunch_elevated`，与
            // `legion_relaunch_elevated` 命令同一实现）。提权后的新进程成为主实例时
            // 由 `complete_pending_autostart()` 自动完成注册。
            if !set_pending_autostart() {
                return Err(
                    "开启开机自启需要管理员权限：无法写入待注册标记，请先在界面中点击一次\
                     「以管理员身份重启」（UAC 授权）"
                        .to_string(),
                );
            }
            return match crate::instance::relaunch_elevated() {
                Ok(()) => {
                    eprintln!("[forui] 自启：已请求管理员权限，新实例就绪后自动完成注册");
                    spawn_handover_after_takeover();
                    Ok(())
                }
                Err(err) => {
                    // 拒绝 UAC / 提权失败：立即清标记，保证后续启动不会重复弹窗。
                    clear_pending_autostart();
                    eprintln!("[forui] 自启：提权重启失败，已清除待注册标记: {err}");
                    Err(format!("开启开机自启需要管理员权限：{err}"))
                }
            };
        }
        let output = run_schtasks(&create_args(&exe))?;
        if !output.status.success() {
            let message = format!(
                "schtasks /Create 失败（退出码 {:?}）: {}",
                output.status.code(),
                describe(&output)
            );
            eprintln!("[forui] {message}");
            return Err(message);
        }
        eprintln!(
            "[forui] 开机启动任务已写入（{} = {}）",
            TASK_NAME,
            task_action(&exe)
        );
        // 旧 Run 项与新任务同时存在会导致登录时启动两次，清理失败要可见。
        if let Err(err) = remove_legacy_run_value() {
            eprintln!("[forui] {err}");
            return Err(err);
        }
        return Ok(());
    }

    // 关闭：任务不存在时不报错（幂等），但删除失败必须返回错误。
    // 顺带清除「待完成自启注册」标记，避免之前发起过但未完成的提权注册在之后被自动执行。
    clear_pending_autostart();
    if task_exists() {
        let output = run_schtasks(&delete_args())?;
        if !output.status.success() {
            let message = format!(
                "schtasks /Delete 失败（退出码 {:?}）: {}",
                output.status.code(),
                describe(&output)
            );
            eprintln!("[forui] {message}");
            return Err(message);
        }
        eprintln!("[forui] 开机启动任务已删除（{TASK_NAME}）");
    }
    if let Err(err) = remove_legacy_run_value() {
        eprintln!("[forui] {err}");
        return Err(err);
    }
    Ok(())
}

#[cfg(not(windows))]
pub fn apply(_enabled: bool) -> Result<(), String> {
    Err("开机启动仅支持 Windows（当前平台不支持）".to_string())
}

/// 实时读状态：任务存在，或旧 Run 项仍在（尚未迁移）即视为已开启自启。
#[cfg(windows)]
pub fn enabled() -> bool {
    task_exists() || legacy_run_value_exists()
}

#[cfg(not(windows))]
pub fn enabled() -> bool {
    false
}

/// 自愈：进程已提权时调用。任务存在且 `/TR` 与当前 exe 一致 → 什么都不做（不无条件重写）；
/// 不一致（用户移动 / 更新了 exe）→ 更新任务；任务不存在但旧 Run 项还在 → 迁移成任务。
/// debug 构建跳过，避免把 `target\debug` 下的 exe 写进登录任务。
#[cfg(windows)]
pub fn heal_if_needed() {
    // 用 cfg! 而不是 #[cfg]，保证 release 专属分支在 debug 构建里也会被类型检查。
    if cfg!(debug_assertions) {
        return;
    }
    if !crate::legionauto::win::is_elevated() {
        return;
    }
    let exe = match std::env::current_exe() {
        Ok(exe) => exe,
        Err(err) => {
            eprintln!("[forui] 自启自愈：无法获取可执行文件路径: {err}");
            return;
        }
    };
    let expected = task_action(&exe);
    if !task_exists() {
        // 任务不存在：只有旧注册表自启项还在时才迁移，用户没开自启就什么都不做。
        if legacy_run_value_exists() {
            eprintln!("[forui] 自启自愈：发现旧注册表自启项，迁移为任务计划任务");
            if let Err(err) = apply(true) {
                eprintln!("[forui] 自启自愈失败: {err}");
            }
        }
        return;
    }
    match task_action_registered() {
        Some(current) if current.eq_ignore_ascii_case(&expected) => {
            // 已一致：不重写任务。
        }
        current => {
            eprintln!(
                "[forui] 自启自愈：任务动作与当前程序不一致（{:?}），更新为 {expected}",
                current
            );
            if let Err(err) = apply(true) {
                eprintln!("[forui] 自启自愈失败: {err}");
            }
        }
    }
}

#[cfg(not(windows))]
pub fn heal_if_needed() {}

/// 一次性迁移：删除旧版本用 `productName` 写的自启值（与 `ForuiDesktop` 并存时
/// 会导致设置页关掉自启后仍然自启）。值不存在或与当前值名相同时不做任何事。
#[cfg(windows)]
pub fn migrate_legacy(legacy_value_name: &str) {
    if legacy_value_name.is_empty() || legacy_value_name == VALUE_NAME {
        return;
    }
    let exists = std::process::Command::new("reg")
        .args(["query", RUN_KEY, "/v", legacy_value_name])
        .output()
        .map(|out| out.status.success())
        .unwrap_or(false);
    if !exists {
        return;
    }
    match std::process::Command::new("reg")
        .args(["delete", RUN_KEY, "/v", legacy_value_name, "/f"])
        .output()
    {
        Ok(out) if out.status.success() => {
            eprintln!("[forui] 开机自启迁移：已删除旧值 {legacy_value_name}");
        }
        Ok(out) => eprintln!(
            "[forui] 开机自启迁移：删除旧值 {legacy_value_name} 失败（退出码 {:?}）",
            out.status.code()
        ),
        Err(err) => eprintln!("[forui] 开机自启迁移：调用 reg.exe 失败: {err}"),
    }
}

#[cfg(not(windows))]
pub fn migrate_legacy(_legacy_value_name: &str) {}

#[cfg(test)]
mod tests {
    use super::*;
    use std::path::PathBuf;

    #[test]
    fn task_name_is_fixed() {
        assert_eq!(TASK_NAME, "ForUI AutoStart");
        assert_eq!(VALUE_NAME, "ForuiDesktop");
    }

    #[test]
    fn task_action_quotes_exe_and_adds_autostart_flag() {
        let exe = PathBuf::from(r"C:\Users\me\App Files\forui_tauri.exe");
        assert_eq!(
            task_action(&exe),
            r#""C:\Users\me\App Files\forui_tauri.exe" --autostart"#
        );
    }

    #[test]
    fn create_args_use_onlogon_highest_and_no_it() {
        let exe = PathBuf::from(r"C:\Apps\forui_tauri.exe");
        let args = create_args(&exe);
        assert_eq!(args[0], "/Create");
        assert!(args.windows(2).any(|pair| pair == ["/TN", TASK_NAME]));
        assert!(
            args.windows(2)
                .any(|pair| pair == ["/TR", r#""C:\Apps\forui_tauri.exe" --autostart"#])
        );
        assert!(args.windows(2).any(|pair| pair == ["/SC", "ONLOGON"]));
        assert!(args.windows(2).any(|pair| pair == ["/RL", "HIGHEST"]));
        assert_eq!(args.last().map(String::as_str), Some("/F"));
        assert!(!args.iter().any(|arg| arg.eq_ignore_ascii_case("/IT")));
        assert!(!args.iter().any(|arg| arg.eq_ignore_ascii_case("/NP")));
    }

    #[test]
    fn delete_args_target_only_the_fixed_task_name() {
        let args = delete_args();
        assert_eq!(args, vec!["/Delete", "/TN", TASK_NAME, "/F"]);
    }

    #[test]
    fn query_args_ask_for_verbose_list() {
        let args = query_args();
        assert_eq!(args[0], "/Query");
        assert!(args.windows(2).any(|pair| pair == ["/TN", TASK_NAME]));
        assert!(args.windows(2).any(|pair| pair == ["/FO", "LIST"]));
        assert_eq!(args.last().map(String::as_str), Some("/V"));
    }

    #[test]
    fn action_is_parsed_without_depending_on_label_language() {
        let english = "Folder: \\\nHostName: PC\nTask To Run:   \"C:\\Apps\\tenon.exe\" --autostart\n";
        assert_eq!(
            action_from_query_output(english).as_deref(),
            Some(r#""C:\Apps\tenon.exe" --autostart"#)
        );
        let chinese = "文件夹: \\\n要运行的任务:   \"C:\\Apps\\tenon.exe\" --autostart\n";
        assert_eq!(
            action_from_query_output(chinese).as_deref(),
            Some(r#""C:\Apps\tenon.exe" --autostart"#)
        );
        assert_eq!(action_from_query_output("no colon here\n"), None);
    }
}
