//! Phase 2：整库导出 / 导入合并（spec 3.2）。
//!
//! 导出把 `<root>/assetvault-library.json` 复制到目标目录，并递归复制
//! `<root>/thumbs/**`（保留 `<2位>/<assetId>.webp` 的子目录结构，导入时缩略图
//! 才能按相对路径解析），文件名带 `<yyyyMMdd-HHmm>` 时间戳。
//!
//! 导入只接受本应用导出的库 JSON；`merge` 以 `path + size + modifiedAt` 去重，
//! 资产 id 冲突时重编号并同步缩略图键与项目封面；`replace` 先备份旧库再整体替换。
//! 两种模式都 **保留当前库的 settings（尤其 root）**，否则导入外部库会把本地库根改掉。
//!
//! 命令契约（前端 `tauri-bridge.ts`）：
//! - `assetvault_export_library(root, destDir) -> ExportReport`
//! - `assetvault_import_library(root, srcJson, mode) -> ImportReport`

use std::collections::{HashMap, HashSet};
use std::path::{Path, PathBuf};
use std::time::SystemTime;

use serde::Serialize;
use serde_json::{Value, json};

use crate::assetvault::store;
use crate::assetvault::util::{epoch_ms, timestamp_slug};

const MAX_IMPORT_BYTES: u64 = 64 * 1024 * 1024;

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ExportReport {
    /// 导出的库 JSON 绝对路径。
    pub path: String,
    /// 库 JSON 的字节数。
    pub bytes: u64,
    /// 库 JSON 里的资产数 / 项目数 / 缩略图条目数。
    pub assets: u64,
    pub projects: u64,
    pub thumbnails: u64,
    /// 实际复制过去的缩略图文件数与字节数。
    pub thumb_files: u64,
    pub thumb_bytes: u64,
    /// 复制失败 / 被跳过的缩略图数。
    pub skipped_thumbs: u64,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ImportReport {
    pub mode: String,
    /// merge：新并入的资产数；replace：被替换进来的资产数。
    pub merged: u64,
    /// merge：因 path+size+mtime 重复而跳过的资产数。
    pub skipped: u64,
    pub assets: u64,
    pub projects: u64,
    pub thumbnails: u64,
    /// 从导入文件同级 `thumbs/` 复制进当前库的缩略图文件数。
    pub thumb_files: u64,
    /// replace 模式下的旧库备份路径。
    pub backup_path: Option<String>,
    /// 写入磁盘后的完整库 JSON，前端直接 adopt。
    pub library_json: String,
}

#[derive(Debug, Default, Clone)]
struct MergeStats {
    merged: u64,
    skipped: u64,
    thumbnails: u64,
}

#[tauri::command]
pub async fn assetvault_export_library(
    root: String,
    dest_dir: String,
) -> Result<ExportReport, String> {
    tauri::async_runtime::spawn_blocking(move || export_library(&root, &dest_dir))
        .await
        .map_err(|err| format!("export library task failed: {err}"))?
}

#[tauri::command]
pub async fn assetvault_import_library(
    root: String,
    src_json: String,
    mode: String,
) -> Result<ImportReport, String> {
    tauri::async_runtime::spawn_blocking(move || import_library(&root, &src_json, &mode))
        .await
        .map_err(|err| format!("import library task failed: {err}"))?
}

pub(crate) fn export_library(root: &str, dest_dir: &str) -> Result<ExportReport, String> {
    // 库根以后端登记为准；导出目录不得是系统关键目录，也不得是库根本身或其上级。
    let root_path = crate::assetvault::ops::guard::resolve_library_root(root)?;
    let Some(text) = store::load(root)? else {
        return Err("当前库还没有落盘文件，先导入素材或等待一次自动保存".to_string());
    };
    let value: Value =
        serde_json::from_str(&text).map_err(|err| format!("库文件不是合法 JSON: {err}"))?;
    let dest_raw = dest_dir.trim();
    if dest_raw.is_empty() {
        return Err("导出目录为空".to_string());
    }
    let dest = crate::assetvault::ops::guard::guard_export_dir(dest_raw)?;
    std::fs::create_dir_all(&dest)
        .map_err(|err| format!("创建导出目录失败 ({}): {err}", dest.display()))?;

    let stamp: String = timestamp_slug(epoch_ms(SystemTime::now()))
        .chars()
        .take(13)
        .collect();
    let file_name = format!("assetvault-library-{stamp}.json");
    let target = dest.join(&file_name);
    write_file(&target, text.as_bytes())?;

    let (thumb_files, thumb_bytes, skipped_thumbs) =
        copy_tree(&root_path.join("thumbs"), &dest.join("thumbs"))?;
    let count = |key: &str| -> u64 {
        value
            .get(key)
            .and_then(Value::as_array)
            .map(|items| items.len() as u64)
            .unwrap_or(0)
    };
    let thumbnails = value
        .get("thumbnails")
        .and_then(Value::as_object)
        .map(|map| map.len() as u64)
        .unwrap_or(0);
    Ok(ExportReport {
        path: target.to_string_lossy().into_owned(),
        bytes: text.len() as u64,
        assets: count("assets"),
        projects: count("projects"),
        thumbnails,
        thumb_files,
        thumb_bytes,
        skipped_thumbs,
    })
}

pub(crate) fn import_library(root: &str, src_json: &str, mode: &str) -> Result<ImportReport, String> {
    let src_raw = src_json.trim();
    if src_raw.is_empty() {
        return Err("导入文件路径为空".to_string());
    }
    let src_path = PathBuf::from(src_raw);
    let metadata = std::fs::metadata(&src_path)
        .map_err(|err| format!("导入文件不可读 ({}): {err}", src_path.display()))?;
    if metadata.len() > MAX_IMPORT_BYTES {
        return Err(format!(
            "导入文件异常大（{} 字节），已拒绝: {}",
            metadata.len(),
            src_path.display()
        ));
    }
    let text = std::fs::read_to_string(&src_path)
        .map_err(|err| format!("读取导入文件失败 ({}): {err}", src_path.display()))?;
    let incoming: Value = serde_json::from_str(&text)
        .map_err(|err| format!("导入文件不是合法 JSON: {err}"))?;
    if !incoming
        .get("assets")
        .map(Value::is_array)
        .unwrap_or(false)
        || !incoming
            .get("projects")
            .map(Value::is_array)
            .unwrap_or(false)
    {
        return Err("这不是 AssetVault 库文件（缺少 assets / projects 数组）".to_string());
    }

    // 入库前校验：assets[].path 必须规范化、真实存在，且不在系统关键目录及其上级。
    // 校验全部通过后才允许备份/写盘，失败即整体拒绝，不做部分导入。
    if let Some(assets) = incoming.get("assets").and_then(Value::as_array) {
        for (index, asset) in assets.iter().enumerate() {
            let Some(raw) = asset.get("path").and_then(Value::as_str) else {
                continue;
            };
            crate::assetvault::ops::guard::guard_import_asset_path(raw)
                .map_err(|reason| format!("导入文件第 {} 条资产路径被拒绝: {reason}", index + 1))?;
        }
    }
    // 库根以后端登记为准。
    let root_path = crate::assetvault::ops::guard::resolve_library_root(root)?;

    let mode_norm = if mode.trim() == "replace" {
        "replace"
    } else {
        "merge"
    };
    let current_text = store::load(root)?;
    let mut current = match current_text {
        Some(raw) => serde_json::from_str::<Value>(&raw)
            .map_err(|err| format!("当前库文件不是合法 JSON，已拒绝导入: {err}"))?,
        None => empty_library(root),
    };
    ensure_shape(&mut current);

    let base_revision = current
        .get("revision")
        .and_then(Value::as_i64)
        .unwrap_or(0);
    let now = epoch_ms(SystemTime::now());

    let (result, stats, backup_path) = if mode_norm == "replace" {
        let backup = backup_current(root)?;
        let settings = current.get("settings").cloned().unwrap_or_else(|| json!({}));
        let mut replaced = incoming.clone();
        replaced["settings"] = settings;
        replaced["revision"] = Value::from(base_revision + 1);
        replaced["lastIndexedAt"] = Value::from(now);
        ensure_shape(&mut replaced);
        let merged = replaced["assets"].as_array().map(Vec::len).unwrap_or(0);
        (
            replaced,
            MergeStats {
                merged: merged as u64,
                skipped: 0,
                thumbnails: 0,
            },
            backup,
        )
    } else {
        let stats = merge_libraries(&mut current, &incoming);
        current["revision"] = Value::from(base_revision + 1);
        current["lastIndexedAt"] = Value::from(now);
        (current, stats, None)
    };

    // 导入文件同级的 thumbs/ 一并复制进当前库，导出→导入才能带上缩略图。
    let thumb_files = if let Some(parent) = src_path.parent() {
        let source = parent.join("thumbs");
        if source.is_dir() {
            copy_tree(&source, &root_path.join("thumbs"))?.0
        } else {
            0
        }
    } else {
        0
    };

    let json = serde_json::to_string(&result).map_err(|err| format!("序列化库失败: {err}"))?;
    store::save(root, &json)?;
    let count = |key: &str| -> u64 {
        result
            .get(key)
            .and_then(Value::as_array)
            .map(|items| items.len() as u64)
            .unwrap_or(0)
    };
    let thumbnails = result
        .get("thumbnails")
        .and_then(Value::as_object)
        .map(|map| map.len() as u64)
        .unwrap_or(0);
    Ok(ImportReport {
        mode: mode_norm.to_string(),
        merged: stats.merged,
        skipped: stats.skipped,
        assets: count("assets"),
        projects: count("projects"),
        thumbnails,
        thumb_files,
        backup_path,
        library_json: json,
    })
}

/// 合并：先并资产（按 path+size+mtime 去重，id 冲突重编号），再并项目（按 id）
/// 与缩略图（键随资产 id 重映射）。`current` 的 settings 原样保留。
fn merge_libraries(current: &mut Value, incoming: &Value) -> MergeStats {
    let mut stats = MergeStats::default();
    let mut used_ids: HashSet<String> = HashSet::new();
    let mut seen_keys: HashSet<String> = HashSet::new();
    let mut id_map: HashMap<String, String> = HashMap::new();

    if let Some(assets) = current.get("assets").and_then(Value::as_array) {
        for asset in assets {
            if let Some(id) = asset.get("id").and_then(Value::as_str) {
                used_ids.insert(id.to_string());
            }
            if let Some(key) = asset_key(asset) {
                seen_keys.insert(key);
            }
        }
    }

    let mut merged_assets: Vec<Value> = Vec::new();
    if let Some(incoming_assets) = incoming.get("assets").and_then(Value::as_array) {
        for asset in incoming_assets {
            let Some(key) = asset_key(asset) else {
                continue;
            };
            if seen_keys.contains(&key) {
                stats.skipped += 1;
                continue;
            }
            let mut asset = asset.clone();
            let old_id = asset
                .get("id")
                .and_then(Value::as_str)
                .unwrap_or("av-import")
                .to_string();
            let new_id = unique_id(&old_id, &mut used_ids);
            if new_id != old_id {
                asset["id"] = Value::String(new_id.clone());
                id_map.insert(old_id, new_id);
            }
            seen_keys.insert(key);
            merged_assets.push(asset);
            stats.merged += 1;
        }
    }
    if let Some(assets) = current.get_mut("assets").and_then(Value::as_array_mut) {
        assets.extend(merged_assets);
    }

    let mut project_ids: HashSet<String> = HashSet::new();
    if let Some(projects) = current.get("projects").and_then(Value::as_array) {
        for project in projects {
            if let Some(id) = project.get("id").and_then(Value::as_str) {
                project_ids.insert(id.to_string());
            }
        }
    }
    let mut added_projects: Vec<Value> = Vec::new();
    if let Some(incoming_projects) = incoming.get("projects").and_then(Value::as_array) {
        for project in incoming_projects {
            let Some(id) = project.get("id").and_then(Value::as_str) else {
                continue;
            };
            if project_ids.contains(id) {
                continue;
            }
            let mut project = project.clone();
            if let Some(cover) = project.get("coverAssetId").and_then(Value::as_str) {
                if let Some(new_id) = id_map.get(cover) {
                    project["coverAssetId"] = Value::String(new_id.clone());
                }
            }
            project_ids.insert(id.to_string());
            added_projects.push(project);
        }
    }
    if let Some(projects) = current.get_mut("projects").and_then(Value::as_array_mut) {
        projects.extend(added_projects);
    }

    if let Some(existing_thumbs) = current
        .get_mut("thumbnails")
        .and_then(Value::as_object_mut)
    {
        if let Some(incoming_thumbs) = incoming.get("thumbnails").and_then(Value::as_object) {
            for (key, value) in incoming_thumbs {
                let new_key = id_map.get(key).cloned().unwrap_or_else(|| key.clone());
                if existing_thumbs.contains_key(&new_key) {
                    continue;
                }
                let mut thumb = value.clone();
                if thumb.is_object() {
                    thumb["assetId"] = Value::String(new_key.clone());
                }
                existing_thumbs.insert(new_key, thumb);
                stats.thumbnails += 1;
            }
        }
    }
    stats
}

/// 去重键：Windows 路径大小写不敏感，分隔符统一成 `\`。
fn asset_key(asset: &Value) -> Option<String> {
    let path = asset.get("path").and_then(Value::as_str)?;
    let size = asset.get("size").and_then(Value::as_u64).unwrap_or(0);
    let modified = asset
        .get("modifiedAt")
        .and_then(Value::as_i64)
        .unwrap_or(0);
    let normalized = path.replace('/', "\\").to_lowercase();
    Some(format!("{normalized}|{size}|{modified}"))
}

fn unique_id(base: &str, used: &mut HashSet<String>) -> String {
    if !used.contains(base) {
        used.insert(base.to_string());
        return base.to_string();
    }
    let mut index = 2u32;
    loop {
        let candidate = format!("{base}-imp{index}");
        if !used.contains(&candidate) {
            used.insert(candidate.clone());
            return candidate;
        }
        index += 1;
    }
}

fn ensure_shape(value: &mut Value) {
    if !value.is_object() {
        *value = json!({});
    }
    value["version"] = Value::from(1);
    for key in ["assets", "projects"] {
        if !value.get(key).map(Value::is_array).unwrap_or(false) {
            value[key] = Value::Array(Vec::new());
        }
    }
    if !value.get("thumbnails").map(Value::is_object).unwrap_or(false) {
        value["thumbnails"] = json!({});
    }
    if value.get("revision").and_then(Value::as_i64).is_none() {
        value["revision"] = Value::from(0);
    }
}

fn empty_library(root: &str) -> Value {
    json!({
        "version": 1,
        "settings": {
            "root": root,
            "ignoreRules": [".git", "node_modules", "*.tmp"],
            "thumbnailSize": 512,
            "watchFolders": true,
            "importMode": "reference",
            "lastView": null,
            "trashOptions": null
        },
        "projects": [],
        "assets": [],
        "thumbnails": {},
        "lastIndexedAt": null,
        "revision": 0
    })
}

fn backup_current(root: &str) -> Result<Option<String>, String> {
    let library = store::library_file(root)?;
    if !library.is_file() {
        return Ok(None);
    }
    let stamp = timestamp_slug(epoch_ms(SystemTime::now()));
    let backup = library.with_file_name(format!("assetvault-library.bak-{stamp}.json"));
    std::fs::copy(&library, &backup).map_err(|err| {
        format!(
            "备份旧库失败 ({} -> {}): {err}",
            library.display(),
            backup.display()
        )
    })?;
    Ok(Some(backup.to_string_lossy().into_owned()))
}

fn write_file(path: &Path, bytes: &[u8]) -> Result<(), String> {
    let mut file = std::fs::File::create(path)
        .map_err(|err| format!("创建导出文件失败 ({}): {err}", path.display()))?;
    use std::io::Write;
    file.write_all(bytes)
        .and_then(|_| file.sync_all())
        .map_err(|err| format!("写入导出文件失败 ({}): {err}", path.display()))
}

/// 递归复制目录树，保留相对子目录；同名文件不覆盖（缩略图按 assetId 命名，同名即同图）。
fn copy_tree(source: &Path, target: &Path) -> Result<(u64, u64, u64), String> {
    let mut files = 0u64;
    let mut bytes = 0u64;
    let mut skipped = 0u64;
    if !source.is_dir() {
        return Ok((0, 0, 0));
    }
    std::fs::create_dir_all(target)
        .map_err(|err| format!("创建目标缩略图目录失败 ({}): {err}", target.display()))?;
    let mut stack = vec![(source.to_path_buf(), target.to_path_buf())];
    while let Some((from_dir, to_dir)) = stack.pop() {
        let entries = match std::fs::read_dir(&from_dir) {
            Ok(entries) => entries,
            Err(_) => {
                skipped += 1;
                continue;
            }
        };
        for entry in entries.flatten() {
            let path = entry.path();
            let file_type = match entry.file_type() {
                Ok(file_type) => file_type,
                Err(_) => {
                    skipped += 1;
                    continue;
                }
            };
            if file_type.is_dir() {
                let next = to_dir.join(entry.file_name());
                std::fs::create_dir_all(&next).ok();
                stack.push((path, next));
                continue;
            }
            if !file_type.is_file() {
                continue;
            }
            let destination = to_dir.join(entry.file_name());
            if destination.exists() {
                skipped += 1;
                continue;
            }
            match std::fs::copy(&path, &destination) {
                Ok(size) => {
                    files += 1;
                    bytes += size;
                }
                Err(_) => skipped += 1,
            }
        }
    }
    Ok((files, bytes, skipped))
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
            "assetvault-library-{tag}-{}-{nanos}",
            std::process::id()
        ));
        std::fs::create_dir_all(&dir).expect("create temp dir");
        dir
    }

    /// 库根必须先按护栏规则登记；只做内存登记，避免测试写用户的登记文件。
    fn library_root(tag: &str) -> PathBuf {
        let dir = unique_dir(tag);
        crate::assetvault::ops::guard::register_root_for_test(&dir);
        dir
    }

    /// 导入校验要求 assets[].path 真实存在：测试必须先落地文件。
    fn real_asset(dir: &Path, name: &str) -> String {
        let path = dir.join(name);
        std::fs::write(&path, b"asset-bytes").expect("write asset file");
        path.to_string_lossy().into_owned()
    }

    #[test]
    fn merge_dedupes_by_path_size_mtime_and_renumbers_ids() {
        let mut current = json!({
            "version": 1,
            "settings": {"root": "D:\\lib"},
            "projects": [{"id": "p1", "name": "现有"}],
            "assets": [{"id": "a1", "path": "C:\\x.bin", "size": 10, "modifiedAt": 100}],
            "thumbnails": {"a1": {"assetId": "a1", "path": "thumbs/1.webp"}},
            "revision": 5
        });
        let incoming = json!({
            "version": 1,
            "settings": {"root": "C:\\other"},
            "projects": [{"id": "p1", "name": "重复项目"}, {"id": "p2", "name": "新项目", "coverAssetId": "a1"}],
            "assets": [
                {"id": "a1", "path": "c:/X.BIN", "size": 10, "modifiedAt": 100},
                {"id": "a1", "path": "C:\\y.bin", "size": 10, "modifiedAt": 200}
            ],
            "thumbnails": {"a1": {"assetId": "a1", "path": "thumbs/2.webp"}},
            "revision": 1
        });
        ensure_shape(&mut current);
        let stats = merge_libraries(&mut current, &incoming);

        assert_eq!(stats.skipped, 1, "same path+size+mtime is a duplicate");
        assert_eq!(stats.merged, 1);
        assert_eq!(stats.thumbnails, 1);
        assert_eq!(current["assets"].as_array().unwrap().len(), 2);
        assert_eq!(current["assets"][1]["id"].as_str(), Some("a1-imp2"));
        assert_eq!(current["projects"].as_array().unwrap().len(), 2);
        assert_eq!(current["projects"][1]["coverAssetId"].as_str(), Some("a1-imp2"));
        assert_eq!(current["settings"]["root"].as_str(), Some("D:\\lib"));
        assert!(current["thumbnails"].get("a1-imp2").is_some());
    }

    #[test]
    fn export_then_import_merge_roundtrip_copies_thumbs_and_keeps_root() {
        let root = library_root("src");
        let dest = unique_dir("export");
        let root_str = root.to_string_lossy().into_owned();
        let dest_str = dest.to_string_lossy().into_owned();
        std::fs::create_dir_all(root.join("thumbs").join("av")).unwrap();
        std::fs::write(root.join("thumbs").join("av").join("a1.webp"), b"webp-bytes").unwrap();
        let asset_path = real_asset(&root, "x.bin");
        let library = json!({
            "version": 1,
            "settings": {"root": root_str, "ignoreRules": []},
            "projects": [],
            "assets": [{"id": "a1", "path": asset_path, "size": 10, "modifiedAt": 1}],
            "thumbnails": {"a1": {"assetId": "a1", "path": "thumbs/av/a1.webp"}},
            "revision": 2
        });
        store::save(&root_str, &serde_json::to_string(&library).unwrap()).unwrap();

        let report = export_library(&root_str, &dest_str).expect("export");
        assert!(Path::new(&report.path).is_file());
        let file_name = Path::new(&report.path).file_name().unwrap().to_string_lossy();
        assert!(
            file_name.starts_with("assetvault-library-") && file_name.ends_with(".json"),
            "{file_name}"
        );
        assert_eq!(report.thumb_files, 1);
        assert_eq!(report.thumb_bytes, 10);
        assert!(dest.join("thumbs").join("av").join("a1.webp").is_file());

        let other = library_root("dest");
        let other_str = other.to_string_lossy().into_owned();
        let imported = import_library(&other_str, &report.path, "merge").expect("import");
        assert_eq!(imported.mode, "merge");
        assert_eq!(imported.merged, 1);
        assert_eq!(imported.assets, 1);
        assert_eq!(imported.thumb_files, 1);
        assert!(other.join("thumbs").join("av").join("a1.webp").is_file());
        let after: Value = serde_json::from_str(&imported.library_json).unwrap();
        assert_eq!(after["settings"]["root"].as_str(), Some(other_str.as_str()));
        assert_eq!(after["revision"].as_i64(), Some(1));

        let _ = std::fs::remove_dir_all(&root);
        let _ = std::fs::remove_dir_all(&dest);
        let _ = std::fs::remove_dir_all(&other);
    }

    #[test]
    fn import_replace_backs_up_previous_library() {
        let root = library_root("replace");
        let src = unique_dir("replace-src");
        let root_str = root.to_string_lossy().into_owned();
        store::save(
            &root_str,
            &json!({"version":1,"settings":{"root":root_str},"projects":[],"assets":[{"id":"old"}],"thumbnails":{},"revision":1}).to_string(),
        )
        .unwrap();
        let incoming_path = src.join("library.json");
        let asset_path = real_asset(&src, "n.bin");
        std::fs::write(
            &incoming_path,
            json!({"version":1,"settings":{"root":"E:\\x"},"projects":[],"assets":[{"id":"new","path":asset_path,"size":1,"modifiedAt":1}],"thumbnails":{}}).to_string(),
        )
        .unwrap();

        let report = import_library(&root_str, incoming_path.to_str().unwrap(), "replace")
            .expect("replace import");
        let backup = report.backup_path.expect("backup path");
        assert!(Path::new(&backup).is_file(), "backup file must exist");
        assert_eq!(report.assets, 1);
        assert_eq!(report.merged, 1);
        let after: Value = serde_json::from_str(&report.library_json).unwrap();
        assert_eq!(after["assets"][0]["id"].as_str(), Some("new"));
        assert_eq!(after["settings"]["root"].as_str(), Some(root_str.as_str()));

        let _ = std::fs::remove_dir_all(&root);
        let _ = std::fs::remove_dir_all(&src);
    }

    #[test]
    fn import_rejects_non_library_json() {
        let root = library_root("bad");
        let src = unique_dir("bad-src");
        let bad = src.join("bad.json");
        std::fs::write(&bad, "{\"hello\":1}").unwrap();
        let error = import_library(root.to_str().unwrap(), bad.to_str().unwrap(), "merge")
            .expect_err("not a library");
        assert!(error.contains("不是 AssetVault 库文件"), "{error}");
        let _ = std::fs::remove_dir_all(&root);
        let _ = std::fs::remove_dir_all(&src);
    }

    /// 护栏语义：不存在的资产路径必须被整体拒绝，且不得写盘。
    #[test]
    fn import_rejects_asset_path_that_does_not_exist() {
        let root = library_root("guard-missing");
        let src = unique_dir("guard-missing-src");
        let incoming = src.join("library.json");
        let ghost = src.join("ghost.bin");
        std::fs::write(
            &incoming,
            json!({"version":1,"settings":{"root":root.to_string_lossy()},"projects":[],
                "assets":[{"id":"a1","path":ghost.to_string_lossy(),"size":1,"modifiedAt":1}],
                "thumbnails":{}}).to_string(),
        )
        .unwrap();

        let error = import_library(root.to_str().unwrap(), incoming.to_str().unwrap(), "merge")
            .expect_err("missing asset path must be rejected");
        assert!(error.contains("导入资产路径不存在"), "{error}");
        assert!(
            !root.join("assetvault-library.json").exists(),
            "被拒绝的导入不得写盘"
        );
        let _ = std::fs::remove_dir_all(&root);
        let _ = std::fs::remove_dir_all(&src);
    }
}
