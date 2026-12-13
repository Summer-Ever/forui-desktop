//! 安装位置：把程序装在哪块盘告诉前端，默认素材库才和程序待在同一块盘。
//!
//! 历史行为是写死 `D:\AssetVault\Library`（见 `src/apps/assetvault/library-store.ts`
//! 的 `LEGACY_DEFAULT_LIBRARY_ROOT`）。用户把应用装到别的盘时素材库却落在 D:，
//! 因此新增本模块：前端通过 `install_location` 命令拿到安装目录，再无已存库根时
//! 默认 `<安装盘>:\AssetVault\Library`。已有用户已保存的库根不受影响（判定在前端）。

use std::path::{Path, PathBuf};

/// 旧版本写死的默认库根；前端用它识别“从未自定义过”，Rust 侧只在测试里校验。
#[allow(dead_code)]
pub const LEGACY_DEFAULT_LIBRARY_ROOT: &str = "D:\\AssetVault\\Library";

/// 安装信息快照，字段为 Windows 原生路径字符串（反斜杠）。
#[derive(Debug, Clone, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct InstallLocation {
  /// 当前可执行文件完整路径。
  pub exe: String,
  /// 可执行文件所在目录（安装目录；开发时是 target/release）。
  pub install_dir: String,
  /// 新库默认根：`<安装盘>:\AssetVault\Library`。
  pub default_library_root: String,
}

/// 从路径里取盘符（`e:\...` / `E:/...` → `Some('E')`）。UNC 路径与相对路径返回 `None`。
fn drive_letter(path: &Path) -> Option<char> {
  let text = path.to_string_lossy();
  let bytes = text.as_bytes();
  if bytes.len() >= 2 && bytes[1] == b':' && bytes[0].is_ascii_alphabetic() {
    return Some((bytes[0] as char).to_ascii_uppercase());
  }
  None
}

/// `<安装盘>:\AssetVault\Library`；没有盘符（UNC / 相对路径）时退回
/// `<安装目录>\AssetVault\Library`，至少保证可写、可定位。
pub fn default_library_root_for(install_dir: &Path) -> String {
  match drive_letter(install_dir) {
    Some(letter) => format!("{letter}:\\AssetVault\\Library"),
    None => install_dir.join("AssetVault").join("Library").display().to_string(),
  }
}

/// 可执行文件的父目录；没有父目录（`None` 或空路径）时原样返回（避免 panic 与空安装目录）。
pub fn install_dir_from_exe(exe: &Path) -> PathBuf {
  match exe.parent() {
    Some(parent) if !parent.as_os_str().is_empty() => parent.to_path_buf(),
    _ => exe.to_path_buf(),
  }
}

/// 前端启动时取一次：安装盘决定新库默认根（AssetVault 设置页也会显示）。
#[tauri::command]
pub fn install_location() -> Result<InstallLocation, String> {
  let exe = std::env::current_exe().map_err(|err| format!("无法定位安装目录：{err}"))?;
  let install_dir = install_dir_from_exe(&exe);
  Ok(InstallLocation {
    exe: exe.display().to_string(),
    install_dir: install_dir.display().to_string(),
    default_library_root: default_library_root_for(&install_dir),
  })
}

#[cfg(test)]
mod tests {
  use super::*;

  #[test]
  fn default_root_follows_install_drive() {
    assert_eq!(
      default_library_root_for(Path::new("C:\\Program Files\\Forui\\forui_tauri.exe").parent().unwrap()),
      "C:\\AssetVault\\Library"
    );
    assert_eq!(
      default_library_root_for(Path::new("E:\\WORK\\forui_tauri\\src-tauri\\target\\release")),
      "E:\\AssetVault\\Library"
    );
    // 小写盘符统一成大写，避免同一路径两种写法。
    assert_eq!(
      default_library_root_for(Path::new("d:\\Tools\\forui")),
      "D:\\AssetVault\\Library"
    );
  }

  #[test]
  fn default_root_handles_network_and_relative_dirs() {
    assert_eq!(
      default_library_root_for(Path::new("\\\\nas\\share\\forui")),
      "\\\\nas\\share\\forui\\AssetVault\\Library"
    );
    assert_eq!(
      default_library_root_for(Path::new("forui\\release")),
      "forui\\release\\AssetVault\\Library"
    );
  }

  #[test]
  fn install_dir_is_exe_parent() {
    assert_eq!(
      install_dir_from_exe(Path::new("C:\\Apps\\forui_tauri.exe")),
      PathBuf::from("C:\\Apps")
    );
    // 没有父目录时不能 panic。
    assert_eq!(install_dir_from_exe(Path::new("forui_tauri.exe")), PathBuf::from("forui_tauri.exe"));
  }

  #[test]
  fn default_root_matches_legacy_constant_on_d_drive() {
    assert_eq!(
      default_library_root_for(Path::new("D:\\Forui")),
      LEGACY_DEFAULT_LIBRARY_ROOT
    );
  }
}
