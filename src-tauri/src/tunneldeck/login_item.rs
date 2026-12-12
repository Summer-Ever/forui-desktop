//! `launch_at_login`：把「开机启动」写成 HKCU 的 Run 项。
//!
//! 不引入 `winreg` 依赖（Cargo.toml 目前没有，规格也要求优先复用系统能力），
//! 直接调用 `reg.exe add/delete` 子进程。值数据固定为 `"<exe>" --tray`，
//! 带引号以兼容含空格的安装路径；`--tray` 让开机启动直接隐藏到托盘。

use std::path::Path;

/// 当前用户的开机启动项根键（不要写成 HKLM，那需要管理员权限）。
pub const RUN_KEY: &str = r"HKCU\Software\Microsoft\Windows\CurrentVersion\Run";
/// 注册表值名。固定为 `ForuiDesktop`，方便卸载与排障。
pub const VALUE_NAME: &str = "ForuiDesktop";
/// 关闭时 `reg delete` 找不到值不必报错（退出码 1 = 值不存在）。
const REG_NOT_FOUND_EXIT: i32 = 1;

/// 开机启动项的数据：`"<exe 路径>" --tray`。
pub fn run_value_data(exe: &Path) -> String {
    format!("\"{}\" --tray", exe.display())
}

/// `reg.exe add ...` 的参数（不含程序名），单测直接校验拼写。
pub fn add_args(exe: &Path) -> Vec<String> {
    let data = run_value_data(exe);
    vec![
        "add".to_string(),
        RUN_KEY.to_string(),
        "/v".to_string(),
        VALUE_NAME.to_string(),
        "/t".to_string(),
        "REG_SZ".to_string(),
        "/d".to_string(),
        data,
        "/f".to_string(),
    ]
}

/// `reg.exe delete ...` 的参数（不含程序名）。
pub fn delete_args() -> Vec<String> {
    vec![
        "delete".to_string(),
        RUN_KEY.to_string(),
        "/v".to_string(),
        VALUE_NAME.to_string(),
        "/f".to_string(),
    ]
}

/// 开启/关闭开机启动。非 Windows 平台返回 unsupported 错误。
#[cfg(windows)]
pub fn apply(enabled: bool) -> Result<(), String> {
    use std::os::windows::process::CommandExt;
    use std::process::Command;

    let exe = std::env::current_exe()
        .map_err(|err| format!("无法获取可执行文件路径，无法写入开机启动项: {err}"))?;
    let args = if enabled {
        add_args(&exe)
    } else {
        delete_args()
    };
    let output = Command::new("reg.exe")
        .args(&args)
        .creation_flags(super::store::CREATE_NO_WINDOW)
        .output()
        .map_err(|err| format!("调用 reg.exe 失败: {err}"))?;
    if output.status.success() {
        eprintln!(
            "[forui] 开机启动已{}（{} = {}）",
            if enabled { "写入" } else { "移除" },
            VALUE_NAME,
            if enabled {
                run_value_data(&exe)
            } else {
                RUN_KEY.to_string()
            }
        );
        return Ok(());
    }
    let code = output.status.code().unwrap_or(-1);
    let stderr = String::from_utf8_lossy(&output.stderr).trim().to_string();
    if !enabled && code == REG_NOT_FOUND_EXIT {
        // 关闭一个本来就不存在的值，视为成功（幂等）。
        return Ok(());
    }
    Err(format!(
        "reg.exe {} 失败（退出码 {code}）: {}",
        if enabled { "add" } else { "delete" },
        if stderr.is_empty() {
            String::from_utf8_lossy(&output.stdout).trim().to_string()
        } else {
            stderr
        }
    ))
}

#[cfg(not(windows))]
pub fn apply(_enabled: bool) -> Result<(), String> {
    Err("开机启动仅支持 Windows（当前平台不支持）".to_string())
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::path::PathBuf;

    #[test]
    fn run_key_is_current_user_run() {
        assert_eq!(
            RUN_KEY,
            r"HKCU\Software\Microsoft\Windows\CurrentVersion\Run"
        );
        assert_eq!(VALUE_NAME, "ForuiDesktop");
    }

    #[test]
    fn value_data_quotes_exe_and_adds_tray_flag() {
        let exe = PathBuf::from(r"C:\Users\me\App Files\forui_tauri.exe");
        assert_eq!(
            run_value_data(&exe),
            r#""C:\Users\me\App Files\forui_tauri.exe" --tray"#
        );
    }

    #[test]
    fn add_args_carry_key_value_and_reg_sz() {
        let exe = PathBuf::from(r"C:\Apps\forui_tauri.exe");
        let args = add_args(&exe);
        assert_eq!(args[0], "add");
        assert_eq!(args[1], RUN_KEY);
        assert!(args.windows(2).any(|pair| pair == ["/v", VALUE_NAME]));
        assert!(args.windows(2).any(|pair| pair == ["/t", "REG_SZ"]));
        assert!(args.windows(2).any(|pair| pair == ["/d", r#""C:\Apps\forui_tauri.exe" --tray"#]));
        assert_eq!(args.last().map(String::as_str), Some("/f"));
    }

    #[test]
    fn delete_args_target_same_key_and_value() {
        let args = delete_args();
        assert_eq!(args[0], "delete");
        assert_eq!(args[1], RUN_KEY);
        assert!(args.windows(2).any(|pair| pair == ["/v", VALUE_NAME]));
        assert_eq!(args.last().map(String::as_str), Some("/f"));
    }
}
