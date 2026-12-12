//! AssetVault 桌面能力 —— Phase 1：纯文件系统命令。
//!
//! 前端契约（不要凭猜）：`src/apps/assetvault/tauri-bridge.ts` + `types.ts`。
//! 每个 `assetvault_*` 命令都对应 bridge 里的一个函数，参数名由 Tauri 自动把
//! JS 的 camelCase 映射成 Rust 的 snake_case；返回值统一 `Result<T, String>`，
//! 结构体字段 `#[serde(rename_all = "camelCase")]`。
//!
//! 命令清单：
//! - `assetvault_pick_directory() -> Option<String>`
//! - `assetvault_pick_files() -> Vec<String>`
//! - `assetvault_scan_directory(root, recursive, ignore) -> Vec<ScannedEntry>`
//! - `assetvault_read_file_metadata(path) -> FileMetadata`
//! - `assetvault_generate_thumbnail(assetId, path, kind, maxEdge) -> Option<ThumbnailMeta>`
//! - `assetvault_watch_library(roots, ignore) -> u64`（事件 `assetvault://watch`）
//! - `assetvault_unwatch_library(watchId) -> ()`
//! - `assetvault_open_path(path) -> ()`
//! - `assetvault_reveal_path(path) -> ()`
//! - `assetvault_load_library(root) -> Option<String>`
//! - `assetvault_save_library(root, json) -> ()`（临时文件 + rename 原子写）
//! - `assetvault_import_paths(root, paths, projectId, copy, ignore) -> ImportSummary`
//!   （进度事件 `assetvault://import-progress`，每 50 条一次）
//! - `assetvault_thumb_data_url(path) -> Option<String>`（`data:image/webp;base64,...`）
//! - `assetvault_trash_paths(root, paths) -> TrashReport`（真移动到 `<root>/trash/`）
//! - `assetvault_delete_paths(paths) -> DeleteReport`（真删除）
//!
//! 依赖策略：本机没有 `tauri-plugin-dialog`（Cargo.toml 与 Cargo.lock 都没有），
//! 按 lead 要求不擅自加依赖 —— 目录/文件选择器用 PowerShell + WinForms 兜底实现
//! （见 `pick.rs`，可随时替换成官方 dialog 插件）。
//! 媒体探测与缩略图复用系统 PATH 上的 `ffmpeg`/`ffprobe`（用户机器已通过 winget 安装）；
//! 缺失时元数据退化为文件头解析（PNG/JPEG/GIF/BMP），缩略图返回不可用而不是 panic。

pub mod dedupe;
pub mod ingest;
pub mod library;
pub mod meta;
pub mod ops;
pub mod pick;
pub mod probe;
pub mod scan;
pub mod store;
pub mod thumb;
pub mod types;
pub mod util;
pub mod watch;
