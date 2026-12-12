//! 与 `src/apps/assetvault/tauri-bridge.ts` 里的 TS interface 逐字段对应的结构体。

use serde::Serialize;

/// `ScannedEntry`：扫描结果里的一行（目录本身不算）。
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ScannedEntry {
    pub path: String,
    pub name: String,
    /// 字节；目录恒为 0（本命令不返回目录）。
    pub size: u64,
    /// epoch ms。
    pub modified_at: i64,
    pub is_directory: bool,
}

/// `FileMetadata`：单文件元数据（宽度/高度/时长在无探测能力时为 null）。
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct FileMetadata {
    pub path: String,
    pub name: String,
    pub size: u64,
    pub modified_at: i64,
    pub created_at: i64,
    pub width: Option<u32>,
    pub height: Option<u32>,
    pub duration_ms: Option<u64>,
    pub mime: Option<String>,
}

/// `ThumbnailMeta`：生成后的缩略图描述。
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ThumbnailMeta {
    pub asset_id: String,
    /// 设计稿里的相对路径（`thumbs/<assetId>.webp`），实际落盘目录见 `thumb.rs`。
    pub path: String,
    pub width: u32,
    pub height: u32,
    pub generated_at: i64,
}

/// `WatchEvent`：`assetvault://watch` 的事件 payload。
///
/// 前端按 `kind` 做 discriminated union：
/// `{"kind":"added","path":...}`、
/// `{"kind":"modified","path":...,"size":...,"modifiedAt":...}`、
/// `{"kind":"removed","path":...}`。
#[derive(Debug, Clone, Serialize)]
#[serde(tag = "kind", rename_all = "camelCase")]
pub enum WatchEvent {
    Added {
        path: String,
    },
    Modified {
        path: String,
        size: u64,
        #[serde(rename = "modifiedAt")]
        modified_at: i64,
    },
    Removed {
        path: String,
    },
}
