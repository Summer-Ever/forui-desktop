//! 目录/文件选择器（对应源 `file_picker.dart`）。
//!
//! 项目当前没有 `tauri-plugin-dialog` 依赖，本阶段不允许擅自新增依赖，
//! 所以用系统自带的 PowerShell + WinForms 对话框兜底：
//! - 脚本只用 ASCII，避免 Windows PowerShell 5.1 按 ANSI 读脚本（中文会乱码）；
//! - 选择结果不走 stdout（编码不稳），而是由环境变量 `FORUI_PICK_OUT` 指定的文件回传，
//!   以 UTF-8 无 BOM 写出；
//! - 用户取消 → `None` / 空 `Vec`，不是错误；
//! - 进程带 `CREATE_NO_WINDOW`，不闪控制台窗口。

use std::time::{SystemTime, UNIX_EPOCH};

const PICK_SCRIPT: &str = r#"$ErrorActionPreference = 'Stop'
$out = [System.Environment]::GetEnvironmentVariable('FORUI_PICK_OUT')
try {
  Add-Type -AssemblyName System.Windows.Forms
  if ($env:FORUI_PICK_MODE -eq 'dir') {
    $dialog = New-Object System.Windows.Forms.FolderBrowserDialog
    $dialog.Description = 'Choose a folder'
    $dialog.ShowNewFolderButton = $true
    if ($dialog.ShowDialog() -ne [System.Windows.Forms.DialogResult]::OK) { return }
    $picked = @($dialog.SelectedPath)
  } else {
    $dialog = New-Object System.Windows.Forms.OpenFileDialog
    $dialog.Multiselect = ($env:FORUI_PICK_MODE -eq 'files')
    $dialog.CheckFileExists = $true
    $dialog.Title = 'Choose files'
    if ($dialog.ShowDialog() -ne [System.Windows.Forms.DialogResult]::OK) { return }
    $picked = @($dialog.FileNames)
  }
  $joined = $picked -join "`n"
  [System.IO.File]::WriteAllText($out, $joined, [System.Text.UTF8Encoding]::new($false))
} catch {
  [System.IO.File]::WriteAllText($out, "ERROR:" + $_.Exception.Message, [System.Text.UTF8Encoding]::new($false))
}"#;

/// `assetvault_pick_directory() -> Option<String>`。
#[tauri::command]
pub async fn assetvault_pick_directory() -> Result<Option<String>, String> {
    tauri::async_runtime::spawn_blocking(|| {
        run_picker("dir").map(|picked| {
            picked.and_then(|mut paths| {
                if paths.is_empty() {
                    None
                } else {
                    Some(paths.remove(0))
                }
            })
        })
    })
    .await
    .map_err(|err| format!("pick task failed: {err}"))?
}

/// `assetvault_pick_files() -> Vec<String>`；取消返回空数组。
#[tauri::command]
pub async fn assetvault_pick_files() -> Result<Vec<String>, String> {
    tauri::async_runtime::spawn_blocking(|| run_picker("files").map(|picked| picked.unwrap_or_default()))
        .await
        .map_err(|err| format!("pick task failed: {err}"))?
}

/// 跑一次选择器。`mode` 只能是 `dir` 或 `files`。
fn run_picker(mode: &str) -> Result<Option<Vec<String>>, String> {
    let temp = std::env::temp_dir();
    let unique = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|duration| duration.as_nanos())
        .unwrap_or(0);
    let script_path = temp.join(format!("forui-pick-{}-{unique}.ps1", std::process::id()));
    let out_path = temp.join(format!("forui-pick-out-{}-{unique}.txt", std::process::id()));

    if let Err(err) = std::fs::write(&script_path, PICK_SCRIPT) {
        return Err(format!("写选择器脚本失败 {}: {err}", script_path.display()));
    }

    let status = crate::assetvault::util::hidden_cmd("powershell")
        .args([
            "-NoProfile",
            "-NonInteractive",
            "-STA",
            "-ExecutionPolicy",
            "Bypass",
            "-File",
        ])
        .arg(&script_path)
        .env("FORUI_PICK_MODE", mode)
        .env("FORUI_PICK_OUT", &out_path)
        .status();
    let _ = std::fs::remove_file(&script_path);

    let status = match status {
        Ok(status) => status,
        Err(err) => return Err(format!("启动选择器失败: {err}")),
    };
    let text = std::fs::read_to_string(&out_path).unwrap_or_default();
    let _ = std::fs::remove_file(&out_path);

    if text.starts_with("ERROR:") {
        return Err(format!("选择器出错: {}", text["ERROR:".len()..].trim()));
    }
    if !status.success() && text.is_empty() {
        return Err(format!("选择器异常退出（code={:?}）", status.code()));
    }
    let joined = text.trim_end_matches(['\r', '\n']);
    if joined.is_empty() {
        return Ok(None);
    }
    let paths: Vec<String> = joined
        .split('\n')
        .map(|line| line.trim_end_matches('\r').to_string())
        .filter(|line| !line.is_empty())
        .collect();
    if paths.is_empty() {
        Ok(None)
    } else {
        Ok(Some(paths))
    }
}
