//! Phase 2：重复项检查与索引清理（spec 3.1）。
//!
//! 判定分两步：先按字节大小分桶，桶内再对「头部 / 中部 / 尾部各 64KB」采样做
//! FNV-1a 128bit 哈希；大小 + 采样完全相同才视为重复。没有引入新 crate。
//!
//! 命令契约（前端 `tauri-bridge.ts`）：
//! - `assetvault_find_duplicates(root) -> Vec<DuplicateGroup>`
//! - `assetvault_delete_duplicates(root, keep, delete) -> DeleteDuplicatesReport`
//!
//! `delete_duplicates` **只改库索引，不动磁盘文件**：就地引用的文件不属于库，
//! 复制进 `<root>/imports/` 的副本也保留，避免误删；要回收空间由用户自行处理。

use std::collections::{BTreeMap, HashMap, HashSet};
use std::fs::File;
use std::io::{Read, Seek, SeekFrom};
use std::path::Path;

use serde::Serialize;

use crate::assetvault::store;

/// 每个采样块 64KB（spec 明确要求头/中/尾各 64KB）。
const SAMPLE_CHUNK: u64 = 64 * 1024;
const FNV_OFFSET: u128 = 0x6c62_272e_07bb_0142_62b8_2175_6295_c58d;
const FNV_PRIME: u128 = 0x0000_0000_0100_0000_0000_0000_0000_013b;

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DuplicateFile {
    pub asset_id: String,
    pub path: String,
    pub size: u64,
    /// epoch ms。
    pub modified_at: i64,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DuplicateGroup {
    /// FNV-1a 128bit 的 32 位十六进制串。
    pub key: String,
    /// 组内单个文件的字节数。
    pub size: u64,
    /// 只保留一份后可回收的字节数（= size × (数量 - 1)）。
    pub reclaimable: u64,
    /// 修改时间新的在前。
    pub files: Vec<DuplicateFile>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DeleteDuplicatesReport {
    /// 实际从索引移除的资产数。
    pub removed: u32,
    /// 保留的资产 id 数（由前端传入的 keep 去重后计数）。
    pub kept: u32,
    /// 清理后的库 JSON，前端据此直接 adopt，避免读盘竞态。
    pub library_json: String,
}

/// 供测试与 `find_duplicates` 共用的最小资产视图。
#[derive(Debug, Clone)]
struct AssetRef {
    asset_id: String,
    path: String,
    size: u64,
    modified_at: i64,
}

/// 计算采样哈希：大小先入哈希，再依次吸收头/中/尾三块。
fn sample_hash(path: &Path, size: u64) -> std::io::Result<u128> {
    let mut file = File::open(path)?;
    let mut hash = FNV_OFFSET;
    absorb(&mut hash, &size.to_le_bytes());
    let last_start = size.saturating_sub(SAMPLE_CHUNK);
    let starts = [0u64, last_start / 2, last_start];
    let mut buffer = vec![0u8; SAMPLE_CHUNK as usize];
    for start in starts {
        file.seek(SeekFrom::Start(start))?;
        let mut remaining = SAMPLE_CHUNK.min(size - start);
        while remaining > 0 {
            let want = remaining.min(buffer.len() as u64) as usize;
            let read = file.read(&mut buffer[..want])?;
            if read == 0 {
                break;
            }
            absorb(&mut hash, &buffer[..read]);
            remaining -= read as u64;
        }
    }
    Ok(hash)
}

fn absorb(hash: &mut u128, bytes: &[u8]) {
    for &byte in bytes {
        *hash ^= byte as u128;
        *hash = hash.wrapping_mul(FNV_PRIME);
    }
}

/// 把资产按大小分桶，桶内再按采样哈希分组；丢文件 / 读失败的文件直接跳过。
fn collect_groups(assets: &[AssetRef]) -> Vec<DuplicateGroup> {
    let mut by_size: BTreeMap<u64, Vec<&AssetRef>> = BTreeMap::new();
    for asset in assets {
        if asset.size == 0 {
            continue;
        }
        by_size.entry(asset.size).or_default().push(asset);
    }

    let mut groups = Vec::new();
    for (size, bucket) in by_size {
        if bucket.len() < 2 {
            continue;
        }
        let mut by_hash: HashMap<u128, Vec<DuplicateFile>> = HashMap::new();
        for asset in bucket {
            let path = Path::new(&asset.path);
            if !path.is_file() {
                // spec：path 不存在的 asset 跳过，不制造假重复。
                continue;
            }
            match sample_hash(path, size) {
                Ok(hash) => {
                    by_hash.entry(hash).or_default().push(DuplicateFile {
                        asset_id: asset.asset_id.clone(),
                        path: asset.path.clone(),
                        size,
                        modified_at: asset.modified_at,
                    });
                }
                Err(_) => continue,
            }
        }
        for (hash, mut files) in by_hash {
            if files.len() < 2 {
                continue;
            }
            files.sort_by(|left, right| {
                right
                    .modified_at
                    .cmp(&left.modified_at)
                    .then_with(|| left.path.cmp(&right.path))
            });
            let reclaimable = size.saturating_mul(files.len() as u64 - 1);
            groups.push(DuplicateGroup {
                key: format!("{hash:032x}"),
                size,
                reclaimable,
                files,
            });
        }
    }
    groups.sort_by(|left, right| {
        right
            .reclaimable
            .cmp(&left.reclaimable)
            .then_with(|| right.size.cmp(&left.size))
    });
    groups
}

#[tauri::command]
pub async fn assetvault_find_duplicates(root: String) -> Result<Vec<DuplicateGroup>, String> {
    tauri::async_runtime::spawn_blocking(move || find_duplicates(&root))
        .await
        .map_err(|err| format!("find duplicates task failed: {err}"))?
}

pub(crate) fn find_duplicates(root: &str) -> Result<Vec<DuplicateGroup>, String> {
    let Some(text) = store::load(root)? else {
        return Err(format!(
            "库文件不存在（{}），请先在素材库页面完成初始化",
            store::library_file(root)?.display()
        ));
    };
    let value: serde_json::Value =
        serde_json::from_str(&text).map_err(|err| format!("库文件不是合法 JSON: {err}"))?;
    let assets = value
        .get("assets")
        .and_then(serde_json::Value::as_array)
        .ok_or_else(|| "库文件缺少 assets 数组".to_string())?;

    let mut refs = Vec::new();
    for asset in assets {
        if asset
            .get("isDeleted")
            .and_then(serde_json::Value::as_bool)
            .unwrap_or(false)
        {
            continue;
        }
        if asset
            .get("isMissing")
            .and_then(serde_json::Value::as_bool)
            .unwrap_or(false)
        {
            continue;
        }
        let (Some(asset_id), Some(path), Some(size)) = (
            asset.get("id").and_then(serde_json::Value::as_str),
            asset.get("path").and_then(serde_json::Value::as_str),
            asset.get("size").and_then(serde_json::Value::as_u64),
        ) else {
            continue;
        };
        let modified_at = asset
            .get("modifiedAt")
            .and_then(serde_json::Value::as_i64)
            .unwrap_or(0);
        refs.push(AssetRef {
            asset_id: asset_id.to_string(),
            path: path.to_string(),
            size,
            modified_at,
        });
    }
    Ok(collect_groups(&refs))
}

#[tauri::command]
pub async fn assetvault_delete_duplicates(
    root: String,
    keep: Vec<String>,
    delete: Vec<String>,
) -> Result<DeleteDuplicatesReport, String> {
    tauri::async_runtime::spawn_blocking(move || delete_duplicates(&root, &keep, &delete))
        .await
        .map_err(|err| format!("delete duplicates task failed: {err}"))?
}

pub(crate) fn delete_duplicates(
    root: &str,
    keep: &[String],
    delete: &[String],
) -> Result<DeleteDuplicatesReport, String> {
    if delete.is_empty() {
        return Err("没有勾选要清理的重复项".to_string());
    }
    let keep_set: HashSet<&str> = keep.iter().map(String::as_str).collect();
    let delete_set: HashSet<&str> = delete.iter().map(String::as_str).collect();
    if let Some(conflict) = keep_set.intersection(&delete_set).next() {
        return Err(format!("资产 {conflict} 同时出现在保留与清理列表里"));
    }

    let Some(text) = store::load(root)? else {
        return Err("库文件不存在，无法清理重复项".to_string());
    };
    let mut value: serde_json::Value =
        serde_json::from_str(&text).map_err(|err| format!("库文件不是合法 JSON: {err}"))?;

    let mut removed = 0u32;
    if let Some(assets) = value
        .get_mut("assets")
        .and_then(serde_json::Value::as_array_mut)
    {
        let before = assets.len();
        assets.retain(|asset| {
            asset
                .get("id")
                .and_then(serde_json::Value::as_str)
                .map(|id| !delete_set.contains(id))
                .unwrap_or(true)
        });
        removed = (before - assets.len()) as u32;
    }
    if removed == 0 {
        return Err("勾选的资产已不在索引里，请刷新重复项列表后重试".to_string());
    }

    if let Some(thumbs) = value
        .get_mut("thumbnails")
        .and_then(serde_json::Value::as_object_mut)
    {
        thumbs.retain(|key, _| !delete_set.contains(key.as_str()));
    }
    if let Some(projects) = value
        .get_mut("projects")
        .and_then(serde_json::Value::as_array_mut)
    {
        for project in projects {
            let clear = project
                .get("coverAssetId")
                .and_then(serde_json::Value::as_str)
                .map(|id| delete_set.contains(id))
                .unwrap_or(false);
            if clear {
                project["coverAssetId"] = serde_json::Value::Null;
            }
        }
    }

    let revision = value
        .get("revision")
        .and_then(serde_json::Value::as_i64)
        .unwrap_or(0);
    value["revision"] = serde_json::Value::from(revision + 1);

    let json = serde_json::to_string(&value).map_err(|err| format!("序列化库失败: {err}"))?;
    store::save(root, &json)?;
    Ok(DeleteDuplicatesReport {
        removed,
        kept: keep_set.len() as u32,
        library_json: json,
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::path::PathBuf;

    fn unique_dir(tag: &str) -> PathBuf {
        let nanos = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .map(|duration| duration.as_nanos())
            .unwrap_or(0);
        let dir = std::env::temp_dir().join(format!(
            "assetvault-dedupe-{tag}-{}-{nanos}",
            std::process::id()
        ));
        std::fs::create_dir_all(&dir).expect("create temp dir");
        dir
    }

    #[test]
    fn sample_hash_matches_for_identical_content_and_differs_by_content() {
        let dir = unique_dir("hash");
        let left = dir.join("left.bin");
        let right = dir.join("right.bin");
        let other = dir.join("other.bin");
        let payload = vec![0xABu8; 200 * 1024];
        std::fs::write(&left, &payload).unwrap();
        std::fs::write(&right, &payload).unwrap();
        let mut different = payload.clone();
        different[120 * 1024] = 0xCD;
        std::fs::write(&other, &different).unwrap();

        let size = payload.len() as u64;
        assert_eq!(
            sample_hash(&left, size).unwrap(),
            sample_hash(&right, size).unwrap()
        );
        assert_ne!(
            sample_hash(&left, size).unwrap(),
            sample_hash(&other, size).unwrap(),
            "content in the middle sample window must change the hash"
        );
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn collect_groups_skips_missing_files_and_single_files() {
        let dir = unique_dir("groups");
        let one = dir.join("one.txt");
        let two = dir.join("two.txt");
        let gone = dir.join("gone.txt");
        std::fs::write(&one, b"same-bytes").unwrap();
        std::fs::write(&two, b"same-bytes").unwrap();
        let refs = vec![
            AssetRef {
                asset_id: "a1".into(),
                path: one.to_string_lossy().into_owned(),
                size: 10,
                modified_at: 10,
            },
            AssetRef {
                asset_id: "a2".into(),
                path: two.to_string_lossy().into_owned(),
                size: 10,
                modified_at: 20,
            },
            AssetRef {
                asset_id: "a3".into(),
                path: gone.to_string_lossy().into_owned(),
                size: 10,
                modified_at: 30,
            },
            AssetRef {
                asset_id: "a4".into(),
                path: one.to_string_lossy().into_owned(),
                size: 99,
                modified_at: 40,
            },
        ];
        let groups = collect_groups(&refs);
        assert_eq!(groups.len(), 1, "missing file must not join the group");
        assert_eq!(groups[0].files.len(), 2);
        assert_eq!(groups[0].key.len(), 32);
        // 新的在前。
        assert_eq!(groups[0].files[0].asset_id, "a2");
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn delete_duplicates_removes_assets_thumbs_and_cover_but_keeps_file() {
        let dir = unique_dir("delete");
        let root = dir.to_string_lossy().into_owned();
        let file = dir.join("keep.bin");
        std::fs::write(&file, b"payload").unwrap();
        let file_path = file.to_string_lossy().replace('\\', "\\\\");
        let json = format!(
            r#"{{"version":1,"settings":{{}},"projects":[{{"id":"p1","coverAssetId":"dup"}}],"assets":[{{"id":"keep","path":"{file_path}","size":7}},{{"id":"dup","path":"{file_path}","size":7}}],"thumbnails":{{"keep":{{"assetId":"keep"}},"dup":{{"assetId":"dup"}}}},"revision":3}}"#
        );
        store::save(&root, &json).unwrap();

        let report = delete_duplicates(&root, &["keep".to_string()], &["dup".to_string()]).unwrap();
        assert_eq!(report.removed, 1);
        assert!(file.is_file(), "disk file must survive");

        let after: serde_json::Value = serde_json::from_str(&report.library_json).unwrap();
        assert_eq!(after["assets"].as_array().unwrap().len(), 1);
        assert!(after["thumbnails"].get("dup").is_none());
        assert!(after["projects"][0]["coverAssetId"].is_null());
        assert_eq!(after["revision"].as_i64(), Some(4));
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn delete_duplicates_rejects_overlapping_lists() {
        let error = delete_duplicates(
            "C:\\does-not-matter",
            &["a".to_string()],
            &["a".to_string()],
        )
        .expect_err("overlap");
        assert!(error.contains("同时出现"), "{error}");
    }
}
