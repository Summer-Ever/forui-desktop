//! 目录扫描（对应源 `file_scanner.dart`）。
//!
//! 规则（来自前端注释，不自行发挥）：
//! - 结果只含文件，目录本身不进结果；
//! - 符号链接不跟随；
//! - 忽略规则大小写不敏感，精确名或通配（`*.tmp`）；
//! - 递归深度上限 32。

use std::path::{Path, PathBuf};

use crate::assetvault::types::ScannedEntry;
use crate::assetvault::util::{epoch_ms, file_name_of, is_ignored};

const MAX_DEPTH: usize = 32;

/// `assetvault_scan_directory` 的真实实现：根目录非法时返回 Err，子目录读取失败跳过。
#[tauri::command]
pub async fn assetvault_scan_directory(
    root: String,
    recursive: bool,
    ignore: Vec<String>,
) -> Result<Vec<ScannedEntry>, String> {
    tauri::async_runtime::spawn_blocking(move || scan(&root, recursive, &ignore))
        .await
        .map_err(|err| format!("scan task failed: {err}"))?
}

fn scan(root: &str, recursive: bool, ignore: &[String]) -> Result<Vec<ScannedEntry>, String> {
    let root_path = PathBuf::from(root);
    let metadata = std::fs::metadata(&root_path)
        .map_err(|err| format!("无法访问根目录 {root}: {err}"))?;
    if !metadata.is_dir() {
        return Err(format!("不是目录: {root}"));
    }
    let mut entries = Vec::new();
    walk_files(&root_path, recursive, ignore, 0, &mut entries);
    entries.sort_by(|left, right| left.path.cmp(&right.path));
    Ok(entries)
}

/// 宽容扫描：读取失败的条目直接跳过（监听线程也复用它建快照）。
pub fn walk_files(
    dir: &Path,
    recursive: bool,
    ignore: &[String],
    depth: usize,
    out: &mut Vec<ScannedEntry>,
) {
    if depth > MAX_DEPTH {
        return;
    }
    let reader = match std::fs::read_dir(dir) {
        Ok(reader) => reader,
        Err(_) => return,
    };
    for entry in reader.flatten() {
        let name = file_name_of(&entry.path());
        if is_ignored(&name, ignore) {
            continue;
        }
        let file_type = match entry.file_type() {
            Ok(file_type) => file_type,
            Err(_) => continue,
        };
        // 符号链接不跟随（文件链接也不登记，避免扫描越界）。
        if file_type.is_symlink() {
            continue;
        }
        let path = entry.path();
        if file_type.is_dir() {
            if recursive {
                walk_files(&path, recursive, ignore, depth + 1, out);
            }
            continue;
        }
        let metadata = match entry.metadata() {
            Ok(metadata) => metadata,
            Err(_) => continue,
        };
        out.push(ScannedEntry {
            path: path.to_string_lossy().into_owned(),
            name,
            size: metadata.len(),
            modified_at: metadata.modified().map(epoch_ms).unwrap_or(0),
            is_directory: false,
        });
    }
}
