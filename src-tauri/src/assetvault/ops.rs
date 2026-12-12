//! 文件操作（对应源 `file_ops.dart`）：系统默认程序打开 / 资源管理器定位。

use std::path::PathBuf;

use crate::assetvault::util::hidden_cmd;

/// `assetvault_open_path`：目录用资源管理器打开，文件用系统关联程序打开。
#[tauri::command]
pub fn assetvault_open_path(path: String) -> Result<(), String> {
    let target = PathBuf::from(&path);
    if !target.exists() {
        return Err(format!("路径不存在: {path}"));
    }
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        if target.is_dir() {
            hidden_cmd("explorer")
                .arg(&target)
                .spawn()
                .map_err(|err| format!("打开目录失败 {path}: {err}"))?;
        } else {
            let mut cmd = hidden_cmd("cmd");
            cmd.args(["/C", "start", ""]);
            // 强制加引号，避免路径里的 `&`/`^` 被 cmd 当元字符拆开。
            cmd.raw_arg(format!("\"{}\"", path));
            cmd.spawn()
                .map_err(|err| format!("打开文件失败 {path}: {err}"))?;
        }
        Ok(())
    }
    #[cfg(not(windows))]
    {
        Err("assetvault_open_path 仅实现了 Windows".to_string())
    }
}

/// `assetvault_reveal_path`：在资源管理器里选中该文件。
#[tauri::command]
pub fn assetvault_reveal_path(path: String) -> Result<(), String> {
    let target = PathBuf::from(&path);
    if !target.exists() {
        return Err(format!("路径不存在: {path}"));
    }
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        let mut cmd = hidden_cmd("explorer");
        if target.is_dir() {
            cmd.arg(&target);
        } else {
            // explorer 的 /select, 参数需要与路径同处一个引号段。
            cmd.raw_arg(format!("/select,\"{}\"", path));
        }
        cmd.spawn()
            .map_err(|err| format!("定位文件失败 {path}: {err}"))?;
        Ok(())
    }
    #[cfg(not(windows))]
    {
        Err("assetvault_reveal_path 仅实现了 Windows".to_string())
    }
}
