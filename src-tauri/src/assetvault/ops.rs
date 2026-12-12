//! 文件操作（对应源 `file_ops.dart`）：系统默认程序打开 / 资源管理器定位 /
//! 移入库内回收站 / 彻底删除。
//!
//! 回收站语义（spec D）：把文件 **真的** 移动到 `<root>/trash/<批次时间戳>/`，
//! 记录 from→to，前端据此改索引里登记的路径；彻底删除则直接删文件，
//! 删除前有一道保守的护栏（见 `guard_delete_target`）。

use std::path::{Path, PathBuf};

use serde::Serialize;

use crate::assetvault::util::{self, hidden_cmd};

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

/// 一次成功移动（前端 `PathMove`）。
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PathMove {
    pub from: String,
    pub to: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PathFailure {
    pub path: String,
    pub error: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TrashReport {
    pub moved: Vec<PathMove>,
    pub failed: Vec<PathFailure>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DeleteReport {
    pub deleted: u64,
    pub failed: Vec<PathFailure>,
}

/// `assetvault_trash_paths`：把文件移进库根回收站（不删数据，可还原）。
#[tauri::command]
pub async fn assetvault_trash_paths(root: String, paths: Vec<String>) -> Result<TrashReport, String> {
    tauri::async_runtime::spawn_blocking(move || trash_paths(&root, &paths))
        .await
        .map_err(|err| format!("trash task failed: {err}"))?
}

fn trash_paths(root: &str, paths: &[String]) -> Result<TrashReport, String> {
    let trimmed = root.trim();
    if trimmed.is_empty() {
        return Err("库根为空，无法移动文件".to_string());
    }
    let batch = PathBuf::from(trimmed)
        .join("trash")
        .join(util::timestamp_slug(util::epoch_ms(std::time::SystemTime::now())));
    std::fs::create_dir_all(&batch)
        .map_err(|err| format!("创建回收站目录失败 ({}): {err}", batch.display()))?;

    let mut report = TrashReport {
        moved: Vec::new(),
        failed: Vec::new(),
    };
    for raw in paths {
        let source = PathBuf::from(raw);
        if !source.exists() {
            report.failed.push(PathFailure {
                path: raw.clone(),
                error: "文件不存在".to_string(),
            });
            continue;
        }
        let destination = unique_destination(&batch, &util::file_name_of(&source));
        match move_path(&source, &destination) {
            Ok(()) => report.moved.push(PathMove {
                from: raw.clone(),
                to: destination.to_string_lossy().into_owned(),
            }),
            Err(error) => report.failed.push(PathFailure {
                path: raw.clone(),
                error: format!("移动失败: {error}"),
            }),
        }
    }
    Ok(report)
}

/// 同盘 rename；跨盘（EXDEV）退化为复制后删除。
fn move_path(source: &Path, destination: &Path) -> std::io::Result<()> {
    match std::fs::rename(source, destination) {
        Ok(()) => Ok(()),
        Err(first) if source.is_file() => {
            std::fs::copy(source, destination)?;
            std::fs::remove_file(source).map_err(|second| {
                std::io::Error::new(
                    second.kind(),
                    format!("复制成功但删除源文件失败（首次 rename 错误 {first}）: {second}"),
                )
            })
        }
        Err(error) => Err(error),
    }
}

fn unique_destination(directory: &Path, name: &str) -> PathBuf {
    let candidate = directory.join(name);
    if !candidate.exists() {
        return candidate;
    }
    let path = Path::new(name);
    let stem = path
        .file_stem()
        .map(|stem| stem.to_string_lossy().into_owned())
        .unwrap_or_else(|| name.to_string());
    let extension = path
        .extension()
        .map(|ext| format!(".{}", ext.to_string_lossy()))
        .unwrap_or_default();
    for index in 2..10_000u32 {
        let next = directory.join(format!("{stem} ({index}){extension}"));
        if !next.exists() {
            return next;
        }
    }
    candidate
}

/// `assetvault_delete_paths`：彻底删除（不可撤销）。
#[tauri::command]
pub async fn assetvault_delete_paths(paths: Vec<String>) -> Result<DeleteReport, String> {
    tauri::async_runtime::spawn_blocking(move || delete_paths(&paths))
        .await
        .map_err(|err| format!("delete task failed: {err}"))?
}

fn delete_paths(paths: &[String]) -> Result<DeleteReport, String> {
    let mut report = DeleteReport {
        deleted: 0,
        failed: Vec::new(),
    };
    for raw in paths {
        if let Err(reason) = guard_delete_target(raw) {
            report.failed.push(PathFailure {
                path: raw.clone(),
                error: reason,
            });
            continue;
        }
        let target = PathBuf::from(raw);
        let result = if target.is_dir() {
            std::fs::remove_dir_all(&target)
        } else {
            std::fs::remove_file(&target)
        };
        match result {
            Ok(()) => report.deleted += 1,
            Err(error) => report.failed.push(PathFailure {
                path: raw.clone(),
                error: format!("删除失败: {error}"),
            }),
        }
    }
    Ok(report)
}

/// 删文件不可撤销：拒绝空路径、相对路径、盘符根、系统目录。
fn guard_delete_target(raw: &str) -> Result<(), String> {
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return Err("路径为空".to_string());
    }
    let target = PathBuf::from(trimmed);
    if !target.is_absolute() {
        return Err("只接受绝对路径".to_string());
    }
    if !target.exists() {
        return Err("文件不存在".to_string());
    }
    let normalized = std::fs::canonicalize(&target).unwrap_or_else(|_| target.clone());
    if normalized.components().count() < 3 {
        return Err("拒绝删除盘符根或顶层目录".to_string());
    }
    let lower = normalized.to_string_lossy().to_lowercase();
    for guarded in [
        "\\windows",
        "\\windows\\system32",
        "\\program files",
        "\\program files (x86)",
        "\\programdata",
        "\\users",
        "\\users\\public",
    ] {
        if lower.ends_with(guarded) {
            return Err(format!("拒绝删除系统目录: {lower}"));
        }
    }
    Ok(())
}

/// `assetvault_move_path`：把文件移到指定目标（回收站还原时用）。
/// 目标已存在时自动加 ` (2)` 后缀；返回最终落点路径。
#[tauri::command]
pub async fn assetvault_move_path(from: String, to: String) -> Result<String, String> {
    tauri::async_runtime::spawn_blocking(move || move_to(&from, &to))
        .await
        .map_err(|err| format!("move task failed: {err}"))?
}

fn move_to(from: &str, to: &str) -> Result<String, String> {
    let source = PathBuf::from(from);
    if !source.exists() {
        return Err(format!("源文件不存在: {from}"));
    }
    let target = PathBuf::from(to);
    let directory = target
        .parent()
        .ok_or_else(|| format!("目标路径没有父目录: {to}"))?
        .to_path_buf();
    std::fs::create_dir_all(&directory)
        .map_err(|err| format!("创建目标目录失败 ({}): {err}", directory.display()))?;
    let name = target
        .file_name()
        .map(|name| name.to_string_lossy().into_owned())
        .unwrap_or_else(|| util::file_name_of(&source));
    let destination = unique_destination(&directory, &name);
    move_path(&source, &destination)
        .map_err(|err| format!("移动失败 ({} -> {}): {err}", source.display(), destination.display()))?;
    Ok(destination.to_string_lossy().into_owned())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn unique_dir(tag: &str) -> PathBuf {
        let nanos = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .map(|duration| duration.as_nanos())
            .unwrap_or(0);
        let dir = std::env::temp_dir().join(format!(
            "assetvault-ops-{tag}-{}-{nanos}",
            std::process::id()
        ));
        std::fs::create_dir_all(&dir).expect("create temp dir");
        dir
    }

    #[test]
    fn trash_moves_file_into_library_trash_batch() {
        let root = unique_dir("trash-root");
        let source_dir = unique_dir("trash-src");
        let file = source_dir.join("poster.png");
        std::fs::write(&file, b"png-bytes").unwrap();

        let report = trash_paths(root.to_str().unwrap(), &[file.to_string_lossy().into_owned()])
            .expect("trash");

        assert_eq!(report.failed.len(), 0, "{:?}", report.failed);
        assert_eq!(report.moved.len(), 1);
        let destination = &report.moved[0].to;
        assert!(destination.contains("trash"), "{destination}");
        assert_eq!(report.moved[0].from, file.to_string_lossy());
        assert!(!file.exists(), "original moved away");
        assert!(Path::new(destination).is_file(), "moved file exists");

        let _ = std::fs::remove_dir_all(&root);
        let _ = std::fs::remove_dir_all(&source_dir);
    }

    #[test]
    fn delete_paths_removes_files_and_reports_failures() {
        let dir = unique_dir("delete");
        let file = dir.join("gone.txt");
        std::fs::write(&file, b"x").unwrap();

        let report = delete_paths(&[file.to_string_lossy().into_owned()]).expect("delete");
        assert_eq!(report.deleted, 1);
        assert_eq!(report.failed.len(), 0);
        assert!(!file.exists());

        // 相对路径被护栏拒绝，且不会误删当前目录里的同名文件。
        let relative = dir.join("guard.txt");
        std::fs::write(&relative, b"keep").unwrap();
        let guarded = delete_paths(&["guard.txt".to_string()]).expect("guard");
        assert_eq!(guarded.deleted, 0);
        assert_eq!(guarded.failed.len(), 1);
        assert!(relative.exists());

        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn move_to_creates_parent_and_keeps_content() {
        let dir = unique_dir("move");
        let from = dir.join("a.bin");
        std::fs::write(&from, b"payload").unwrap();
        let to = dir.join("nested").join("deeper").join("a.bin");

        let destination =
            move_to(&from.to_string_lossy(), &to.to_string_lossy()).expect("move");
        assert!(!from.exists());
        assert_eq!(std::fs::read(&destination).unwrap(), b"payload");

        let _ = std::fs::remove_dir_all(&dir);
    }
}
