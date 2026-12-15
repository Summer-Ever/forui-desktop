//! 库索引文件：`<root>/assetvault-library.json` 的原子读写。
//!
//! Phase 1 把整库通过 JSON 状态文件落盘（不做 SQLite：见 spec 的依赖边界）。
//! 写路径固定为「同目录临时文件 → fsync → rename 覆盖」，进程被杀也不会留下
//! 半截 JSON；rename 前先校验 payload 是合法 JSON，宁可不写也不写坏。
//!
//! 命令契约（前端 `tauri-bridge.ts` 同名函数）：
//! - `assetvault_load_library(root) -> Option<String>`：文件不存在返回 null（首次使用）
//! - `assetvault_save_library(root, json) -> Result<()>`：失败返回可展示的中文错误

use std::io::Write;
use std::path::{Path, PathBuf};

const LIBRARY_FILE: &str = "assetvault-library.json";
const MAX_LIBRARY_BYTES: u64 = 64 * 1024 * 1024;

/// Phase 2 的导入/导出/去重也走同一份库文件，所以路径与读写对 crate 内公开。
pub(crate) fn library_file(root: &str) -> Result<PathBuf, String> {
    library_path(root)
}

fn library_path(root: &str) -> Result<PathBuf, String> {
    let trimmed = root.trim();
    if trimmed.is_empty() {
        return Err("库根为空，无法定位 assetvault-library.json".to_string());
    }
    // 库根以后端登记为准：已登记直接放行，未登记按「首次设置」规则校验并登记。
    let root_path = crate::assetvault::ops::guard::resolve_library_root(trimmed)?;
    Ok(root_path.join(LIBRARY_FILE))
}

/// `assetvault_load_library`：读整份库 JSON；`None` 表示这个库还没有写过盘。
#[tauri::command]
pub async fn assetvault_load_library(root: String) -> Result<Option<String>, String> {
    tauri::async_runtime::spawn_blocking(move || load(&root))
        .await
        .map_err(|err| format!("load task failed: {err}"))?
}

pub(crate) fn load(root: &str) -> Result<Option<String>, String> {
    let path = library_path(root)?;
    let metadata = match std::fs::metadata(&path) {
        Ok(metadata) => metadata,
        Err(err) if err.kind() == std::io::ErrorKind::NotFound => return Ok(None),
        Err(err) => return Err(format!("读取库文件失败 {}: {err}", path.display())),
    };
    if metadata.len() > MAX_LIBRARY_BYTES {
        return Err(format!(
            "库文件异常大（{} 字节），已拒绝加载: {}",
            metadata.len(),
            path.display()
        ));
    }
    let text = std::fs::read_to_string(&path)
        .map_err(|err| format!("读取库文件失败 {}: {err}", path.display()))?;
    if text.trim().is_empty() {
        // 上一次崩溃留下的空文件：当作“从未保存过”，让前端走首次初始化。
        return Ok(None);
    }
    Ok(Some(text))
}

/// `assetvault_save_library`：原子写整份库 JSON（临时文件 + rename）。
#[tauri::command]
pub async fn assetvault_save_library(root: String, json: String) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || save(&root, &json))
        .await
        .map_err(|err| format!("save task failed: {err}"))?
}

pub(crate) fn save(root: &str, json: &str) -> Result<(), String> {
    serde_json::from_str::<serde_json::Value>(json)
        .map_err(|err| format!("库索引不是合法 JSON，已拒绝写盘: {err}"))?;
    let path = library_path(root)?;
    if let Some(parent) = path.parent() {
        std::fs::create_dir_all(parent)
            .map_err(|err| format!("创建库目录失败 ({}): {err}", parent.display()))?;
    }
    let temp = temporary_path(&path);
    write_atomic(&temp, &path, json.as_bytes())
        .map_err(|err| format!("写入库文件失败 ({}): {err}", path.display()))
}

fn temporary_path(path: &Path) -> PathBuf {
    let stem = path
        .file_stem()
        .map(|stem| stem.to_string_lossy().into_owned())
        .unwrap_or_else(|| "assetvault-library".to_string());
    path.with_file_name(format!("{stem}.tmp"))
}

fn write_atomic(temp: &Path, target: &Path, bytes: &[u8]) -> std::io::Result<()> {
    {
        let mut file = std::fs::File::create(temp)?;
        file.write_all(bytes)?;
        file.sync_all()?;
    }
    // Windows 的 rename 会覆盖已存在的同名文件（MoveFileEx + REPLACE_EXISTING）；
    // 万一被占用，先删旧文件再试一次，仍失败就把真实错误抛给前端。
    match std::fs::rename(temp, target) {
        Ok(()) => Ok(()),
        Err(first) => {
            if target.exists() {
                std::fs::remove_file(target)?;
                std::fs::rename(temp, target).map_err(|second| {
                    std::io::Error::new(
                        second.kind(),
                        format!("rename 失败（首次 {first}，重试 {second}）"),
                    )
                })
            } else {
                Err(first)
            }
        }
    }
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
            "assetvault-store-{tag}-{}-{nanos}",
            std::process::id()
        ));
        std::fs::create_dir_all(&dir).expect("create temp dir");
        dir
    }

    #[test]
    fn load_returns_none_when_missing() {
        let root = unique_dir("missing");
        assert_eq!(load(root.to_str().unwrap()).unwrap(), None);
        let _ = std::fs::remove_dir_all(&root);
    }

    #[test]
    fn save_then_load_roundtrip_and_atomic_tmp_removed() {
        let root = unique_dir("roundtrip");
        let root_str = root.to_str().unwrap();
        let payload = r#"{"schema":2,"assets":[{"id":"a1"}],"projects":[]}"#;

        save(root_str, payload).expect("save");
        assert_eq!(load(root_str).unwrap().as_deref(), Some(payload));
        assert!(root.join("assetvault-library.json").is_file());

        let leftovers: Vec<_> = std::fs::read_dir(&root)
            .unwrap()
            .filter_map(Result::ok)
            .map(|entry| entry.file_name().to_string_lossy().into_owned())
            .filter(|name| name.ends_with(".tmp"))
            .collect();
        assert!(leftovers.is_empty(), "no temp files left: {leftovers:?}");

        // 二次保存必须覆盖旧内容，而不是追加/半写。
        let payload2 = r#"{"schema":2,"assets":[],"projects":[]}"#;
        save(root_str, payload2).expect("overwrite");
        assert_eq!(load(root_str).unwrap().as_deref(), Some(payload2));
        let _ = std::fs::remove_dir_all(&root);
    }

    #[test]
    fn save_rejects_invalid_json_and_empty_root() {
        let root = unique_dir("invalid");
        let root_str = root.to_str().unwrap();
        let error = save(root_str, "{not json").expect_err("invalid json");
        assert!(error.contains("JSON"), "{error}");
        assert!(!root.join("assetvault-library.json").exists());

        let empty = save("   ", "{}").expect_err("empty root");
        assert!(empty.contains("库根为空"), "{empty}");
        let _ = std::fs::remove_dir_all(&root);
    }

    #[test]
    fn load_rejects_oversized_file() {
        let root = unique_dir("oversized");
        let root_str = root.to_str().unwrap();
        let path = library_path(root_str).unwrap();
        std::fs::write(&path, vec![b'x'; (MAX_LIBRARY_BYTES + 1) as usize]).unwrap();
        let error = load(root_str).expect_err("oversized");
        assert!(error.contains("异常大"), "{error}");
        let _ = std::fs::remove_dir_all(&root);
    }
}
