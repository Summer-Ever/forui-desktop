//! 单文件元数据（对应源 `media_probe.dart`）。
//!
//! 宽度/高度/时长优先用 `ffprobe`；图片在 ffprobe 缺失时退化为文件头解析。
//! 文件不存在必须返回 Err —— 前端据此把资产标记为「丢失」。

use std::path::Path;

use crate::assetvault::probe::{kind_of, mime_for, probe_media, MediaKind};
use crate::assetvault::types::FileMetadata;
use crate::assetvault::util::{epoch_ms, file_name_of};

#[tauri::command]
pub async fn assetvault_read_file_metadata(path: String) -> Result<FileMetadata, String> {
    tauri::async_runtime::spawn_blocking(move || read_metadata(&path))
        .await
        .map_err(|err| format!("metadata task failed: {err}"))?
}

fn read_metadata(path: &str) -> Result<FileMetadata, String> {
    let file_path = Path::new(path);
    let metadata =
        std::fs::metadata(file_path).map_err(|err| format!("读取文件失败 {path}: {err}"))?;
    if !metadata.is_file() {
        return Err(format!("不是文件: {path}"));
    }
    let probe = match kind_of(file_path) {
        MediaKind::Image | MediaKind::Video | MediaKind::Audio => probe_media(file_path),
        MediaKind::Document | MediaKind::Other => Default::default(),
    };
    Ok(FileMetadata {
        path: path.to_string(),
        name: file_name_of(file_path),
        size: metadata.len(),
        modified_at: metadata.modified().map(epoch_ms).unwrap_or(0),
        created_at: metadata.created().map(epoch_ms).unwrap_or(0),
        width: probe.width,
        height: probe.height,
        duration_ms: probe.duration_ms,
        mime: mime_for(file_path),
    })
}
