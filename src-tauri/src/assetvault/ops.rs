//! 文件操作（对应源 `file_ops.dart`）：系统默认程序打开 / 资源管理器定位 /
//! 移入库内回收站 / 彻底删除。
//!
//! 回收站语义（spec D）：把文件 **真的** 移动到 `<root>/trash/<批次时间戳>/`，
//! 记录 from→to，前端据此改索引里登记的路径；彻底删除则直接删文件，
//! 删除前有一道保守的护栏（见 `guard_delete_target`）。

use std::path::{Path, PathBuf};

use serde::Serialize;

use crate::assetvault::util::{self, hidden_cmd};

/// 统一的路径护栏：移动 / 删除 / 回收站 / 库根 / 导出目录 / 导入资产路径
/// 全部复用这里的规范化与白名单判定，三类文件操作不各写一份。
pub(crate) mod guard {
    use std::ffi::OsString;
    use std::path::{Component, Path, PathBuf};
    use std::sync::{Mutex, OnceLock};

    const APP_DIR_NAME: &str = "com.forui.tauri";
    const ROOTS_FILE: &str = "assetvault-roots.json";

    fn registry() -> &'static Mutex<Vec<PathBuf>> {
        static REGISTRY: OnceLock<Mutex<Vec<PathBuf>>> = OnceLock::new();
        REGISTRY.get_or_init(|| Mutex::new(load_persisted_roots()))
    }

    fn app_data_dir() -> Option<PathBuf> {
        std::env::var("LOCALAPPDATA")
            .ok()
            .map(|base| PathBuf::from(base).join(APP_DIR_NAME))
    }

    fn roots_file() -> Option<PathBuf> {
        app_data_dir().map(|dir| dir.join(ROOTS_FILE))
    }

    fn load_persisted_roots() -> Vec<PathBuf> {
        let Some(file) = roots_file() else {
            return Vec::new();
        };
        let Ok(text) = std::fs::read_to_string(&file) else {
            return Vec::new();
        };
        let Ok(serde_json::Value::Array(items)) = serde_json::from_str::<serde_json::Value>(&text)
        else {
            return Vec::new();
        };
        items
            .iter()
            .filter_map(|item| item.as_str())
            .filter_map(|raw| normalize(Path::new(raw)).ok())
            .collect()
    }

    fn persist_roots(roots: &[PathBuf]) {
        let Some(file) = roots_file() else {
            return;
        };
        if let Some(parent) = file.parent() {
            if std::fs::create_dir_all(parent).is_err() {
                return;
            }
        }
        let list: Vec<String> = roots
            .iter()
            .map(|root| root.to_string_lossy().into_owned())
            .collect();
        if let Ok(text) = serde_json::to_string(&list) {
            let _ = std::fs::write(&file, text);
        }
    }

    /// 规范化：解析 `..`、junction/symlink（`canonicalize`）；目标不存在时对其
    /// 最近的存在祖先 `canonicalize` 后再拼回剩余段。拒绝相对路径与含 `..` 的尾巴。
    pub(crate) fn normalize(raw: &Path) -> Result<PathBuf, String> {
        let trimmed = raw.as_os_str().to_string_lossy().trim().to_string();
        if trimmed.is_empty() {
            return Err("路径为空".to_string());
        }
        let path = PathBuf::from(trimmed);
        if !path.is_absolute() {
            return Err(format!("只接受绝对路径: {}", path.display()));
        }
        if let Ok(resolved) = std::fs::canonicalize(&path) {
            return Ok(resolved);
        }
        let mut rest: Vec<OsString> = Vec::new();
        let mut cursor: &Path = &path;
        loop {
            let Some(name) = cursor.file_name() else {
                return Err(format!("无法规范化路径: {}", path.display()));
            };
            rest.push(name.to_os_string());
            let Some(parent) = cursor.parent() else {
                return Err(format!("路径不存在且无法定位上级目录: {}", path.display()));
            };
            cursor = parent;
            if let Ok(base) = std::fs::canonicalize(cursor) {
                let mut out = base;
                for name in rest.iter().rev() {
                    out.push(name);
                }
                return Ok(out);
            }
        }
    }

    fn canonical_or_raw(path: PathBuf) -> PathBuf {
        std::fs::canonicalize(&path).unwrap_or(path)
    }

    /// 系统关键目录：(目录, 是否连同其内部一并拒绝)。
    /// 用户配置根只拒绝本身与其上级——素材库通常就建在用户目录下。
    fn system_dirs() -> Vec<(PathBuf, bool)> {
        let env = |key: &str| std::env::var(key).ok().map(PathBuf::from);
        let mut dirs: Vec<(PathBuf, bool)> = Vec::new();
        dirs.push((
            canonical_or_raw(
                env("SystemRoot")
                    .or_else(|| env("WINDIR"))
                    .unwrap_or_else(|| PathBuf::from(r"C:\Windows")),
            ),
            true,
        ));
        dirs.push((
            canonical_or_raw(
                env("ProgramFiles").unwrap_or_else(|| PathBuf::from(r"C:\Program Files")),
            ),
            true,
        ));
        dirs.push((
            canonical_or_raw(
                env("ProgramFiles(x86)")
                    .unwrap_or_else(|| PathBuf::from(r"C:\Program Files (x86)")),
            ),
            true,
        ));
        dirs.push((
            canonical_or_raw(
                env("ProgramData").unwrap_or_else(|| PathBuf::from(r"C:\ProgramData")),
            ),
            true,
        ));
        if let Some(profile) = env("USERPROFILE") {
            dirs.push((canonical_or_raw(profile), false));
        }
        dirs
    }

    /// 命中系统关键目录 / 其上级 / 回收站时返回中文原因。
    pub(crate) fn critical_reason(path: &Path) -> Option<String> {
        let mut has_normal = false;
        for component in path.components() {
            match component {
                Component::Normal(name) => {
                    has_normal = true;
                    if name.to_string_lossy().eq_ignore_ascii_case("$Recycle.Bin") {
                        return Some(format!("拒绝操作系统回收站: {}", path.display()));
                    }
                }
                Component::Prefix(_) | Component::RootDir => {}
                Component::ParentDir | Component::CurDir => {
                    return Some(format!("路径含有未解析的相对段: {}", path.display()));
                }
            }
        }
        if !has_normal {
            return Some(format!("拒绝操作盘符根: {}", path.display()));
        }
        for (dir, block_inside) in system_dirs() {
            if path == dir {
                return Some(format!("拒绝操作系统关键目录: {}", path.display()));
            }
            if dir.starts_with(path) {
                return Some(format!("拒绝操作系统关键目录的上级目录: {}", path.display()));
            }
            if block_inside && path.starts_with(&dir) {
                return Some(format!("拒绝操作系统关键目录内的路径: {}", path.display()));
            }
        }
        None
    }

    /// 后端持有的库根（已配置的多库根）+ 应用自身数据目录。
    pub(crate) fn allowed_roots() -> Vec<PathBuf> {
        let mut roots = registry()
            .lock()
            .map(|guard| guard.clone())
            .unwrap_or_default();
        if let Some(dir) = app_data_dir() {
            if let Ok(resolved) = std::fs::canonicalize(&dir) {
                if !roots.contains(&resolved) {
                    roots.push(resolved);
                }
            }
        }
        roots
    }

    fn owner_root(path: &Path) -> Option<PathBuf> {
        allowed_roots()
            .into_iter()
            .find(|root| path.starts_with(root) && path != root.as_path())
    }

    fn is_ancestor_of_allowed(path: &Path) -> bool {
        allowed_roots().iter().any(|root| root.starts_with(path))
    }

    /// 库根：已登记的根直接放行；未登记的按「首次设置」规则放行并登记
    /// （必须可规范化、不在系统关键目录内、不是盘符根）。
    pub(crate) fn resolve_library_root(raw: &str) -> Result<PathBuf, String> {
        let normalized = normalize(Path::new(raw.trim()))?;
        if let Some(reason) = critical_reason(&normalized) {
            return Err(reason);
        }
        {
            let mut roots = registry().lock().map_err(|_| "库根登记失败".to_string())?;
            if let Some(existing) = roots.iter().find(|root| **root == normalized) {
                return Ok(existing.clone());
            }
            roots.push(normalized.clone());
            persist_roots(&roots);
        }
        Ok(normalized)
    }

    fn guard_against_roots(raw: &str, op: &str, must_exist: bool) -> Result<PathBuf, String> {
        let normalized = normalize(Path::new(raw.trim()))?;
        if must_exist && !normalized.exists() {
            return Err(format!("路径不存在: {}", normalized.display()));
        }
        if let Some(reason) = critical_reason(&normalized) {
            return Err(reason);
        }
        if is_ancestor_of_allowed(&normalized) {
            return Err(format!("拒绝{op}库根的上级目录: {}", normalized.display()));
        }
        if owner_root(&normalized).is_none() {
            return Err(format!(
                "拒绝{op}库根之外的路径（只允许当前素材库与应用数据目录内）: {}",
                normalized.display()
            ));
        }
        Ok(normalized)
    }

    /// 源端护栏（删除 / 回收站 / 移动的 from）：必须存在且严格位于允许根之内。
    pub(crate) fn guard_source(raw: &str, op: &str) -> Result<PathBuf, String> {
        guard_against_roots(raw, op, true)
    }

    /// 目标端护栏（移动的 to）：允许尚不存在，但规范化后必须严格位于允许根之内。
    pub(crate) fn guard_destination(raw: &str, op: &str) -> Result<PathBuf, String> {
        guard_against_roots(raw, op, false)
    }

    /// 导出目录：不得是系统关键目录、不得是库根本身或其上级。
    pub(crate) fn guard_export_dir(raw: &str) -> Result<PathBuf, String> {
        let normalized = normalize(Path::new(raw.trim()))?;
        if let Some(reason) = critical_reason(&normalized) {
            return Err(reason);
        }
        if allowed_roots().iter().any(|root| *root == normalized) {
            return Err(format!("导出目录不能是库根本身: {}", normalized.display()));
        }
        if is_ancestor_of_allowed(&normalized) {
            return Err(format!("导出目录不能是库根的上级目录: {}", normalized.display()));
        }
        Ok(normalized)
    }

    /// 导入库里的资产路径：必须存在、规范化后不得落在系统关键目录或其上级。
    pub(crate) fn guard_import_asset_path(raw: &str) -> Result<PathBuf, String> {
        let normalized = normalize(Path::new(raw.trim()))?;
        if !normalized.exists() {
            return Err(format!("导入资产路径不存在: {}", normalized.display()));
        }
        if let Some(reason) = critical_reason(&normalized) {
            return Err(reason);
        }
        Ok(normalized)
    }

    /// 测试用：只在内存里登记库根，不写用户的登记文件。
    #[cfg(test)]
    pub(crate) fn register_root_for_test(path: &Path) {
        if let Ok(normalized) = normalize(path) {
            if let Ok(mut roots) = registry().lock() {
                if !roots.contains(&normalized) {
                    roots.push(normalized);
                }
            }
        }
    }
}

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
    // 先完成全部校验再落盘：任何一条不通过都不创建回收站目录、不移动任何文件。
    let root_path = guard::resolve_library_root(trimmed)?;
    let mut sources: Vec<(String, PathBuf)> = Vec::with_capacity(paths.len());
    for raw in paths {
        let source = guard::guard_source(raw, "移入回收站")?;
        sources.push((raw.clone(), source));
    }
    let batch = root_path
        .join("trash")
        .join(util::timestamp_slug(util::epoch_ms(std::time::SystemTime::now())));
    std::fs::create_dir_all(&batch)
        .map_err(|err| format!("创建回收站目录失败 ({}): {err}", batch.display()))?;

    let mut report = TrashReport {
        moved: Vec::new(),
        failed: Vec::new(),
    };
    for (raw, source) in sources {
        let destination = unique_destination(&batch, &util::file_name_of(&source));
        match move_path(&source, &destination) {
            Ok(()) => report.moved.push(PathMove {
                from: raw,
                to: destination.to_string_lossy().into_owned(),
            }),
            Err(error) => report.failed.push(PathFailure {
                path: raw,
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
    // 先完成全部校验：任何一条不通过就整体拒绝，不做部分删除。
    let mut targets: Vec<(String, PathBuf)> = Vec::with_capacity(paths.len());
    for raw in paths {
        let target = guard::guard_source(raw, "删除")?;
        targets.push((raw.clone(), target));
    }
    let mut report = DeleteReport {
        deleted: 0,
        failed: Vec::new(),
    };
    for (raw, target) in targets {
        let result = if target.is_dir() {
            std::fs::remove_dir_all(&target)
        } else {
            std::fs::remove_file(&target)
        };
        match result {
            Ok(()) => report.deleted += 1,
            Err(error) => report.failed.push(PathFailure {
                path: raw,
                error: format!("删除失败: {error}"),
            }),
        }
    }
    Ok(report)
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
    // 源与目标两端都先过护栏，全部通过后才创建目录 / 落文件。
    let source = guard::guard_source(from, "移动")?;
    let target = guard::guard_destination(to, "移动到")?;
    let directory = target
        .parent()
        .ok_or_else(|| format!("目标路径没有父目录: {to}"))?
        .to_path_buf();
    if !directory.exists() {
        std::fs::create_dir_all(&directory)
            .map_err(|err| format!("创建目标目录失败 ({}): {err}", directory.display()))?;
    }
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
        let source_dir = root.join("assets");
        std::fs::create_dir_all(&source_dir).unwrap();
        guard::register_root_for_test(&root);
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
    }

    #[test]
    fn trash_rejects_paths_outside_the_library_without_touching_them() {
        let root = unique_dir("trash-guard-root");
        let outside = unique_dir("trash-guard-outside");
        guard::register_root_for_test(&root);
        let file = outside.join("secret.txt");
        std::fs::write(&file, b"keep").unwrap();

        let error = trash_paths(root.to_str().unwrap(), &[file.to_string_lossy().into_owned()])
            .expect_err("outside library must be rejected");
        assert!(error.contains("拒绝"), "{error}");
        assert!(file.exists(), "outside file untouched");
        assert!(!root.join("trash").exists(), "no trash dir created");

        let _ = std::fs::remove_dir_all(&root);
        let _ = std::fs::remove_dir_all(&outside);
    }

    #[test]
    fn delete_paths_removes_files_and_rejects_anything_outside_the_library() {
        let dir = unique_dir("delete");
        guard::register_root_for_test(&dir);
        let file = dir.join("gone.txt");
        std::fs::write(&file, b"x").unwrap();

        let report = delete_paths(&[file.to_string_lossy().into_owned()]).expect("delete");
        assert_eq!(report.deleted, 1);
        assert_eq!(report.failed.len(), 0);
        assert!(!file.exists());

        // 相对路径被护栏拒绝，且不会误删当前目录里的同名文件。
        let relative = dir.join("guard.txt");
        std::fs::write(&relative, b"keep").unwrap();
        let error = delete_paths(&["guard.txt".to_string()]).expect_err("guard");
        assert!(error.contains("绝对路径"), "{error}");
        assert!(relative.exists());

        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn move_to_creates_parent_and_keeps_content() {
        let dir = unique_dir("move");
        guard::register_root_for_test(&dir);
        let from = dir.join("a.bin");
        std::fs::write(&from, b"payload").unwrap();
        let to = dir.join("nested").join("deeper").join("a.bin");

        let destination =
            move_to(&from.to_string_lossy(), &to.to_string_lossy()).expect("move");
        assert!(!from.exists());
        assert_eq!(std::fs::read(&destination).unwrap(), b"payload");

        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn move_to_rejects_destination_outside_the_library() {
        let dir = unique_dir("move-guard");
        let outside = unique_dir("move-guard-outside");
        guard::register_root_for_test(&dir);
        let from = dir.join("a.bin");
        std::fs::write(&from, b"payload").unwrap();
        let to = outside.join("nested").join("a.bin");

        let error = move_to(&from.to_string_lossy(), &to.to_string_lossy()).expect_err("guard");
        assert!(error.contains("拒绝"), "{error}");
        assert!(from.exists(), "source untouched");
        assert!(!outside.join("nested").exists(), "no directory created outside");

        let _ = std::fs::remove_dir_all(&dir);
        let _ = std::fs::remove_dir_all(&outside);
    }
}
