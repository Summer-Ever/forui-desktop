//! 缩略图（对应源 `thumbnail_service.dart`）。
//!
//! 用系统 PATH 上的 `ffmpeg` 把图片缩放 / 视频取首帧，输出 webp；不引入 image crate。
//! 落盘目录：`<app_config_dir>/assetvault/thumbs/<assetId>.webp`。
//! 返回给前端的 `path` 采用设计稿里的相对形式 `thumbs/<assetId>.webp`；
//! 若前端需要绝对路径/库根相对路径，需要在命令里补 libraryRoot 参数（见交付报告）。

use std::path::{Path, PathBuf};
use std::time::SystemTime;

use tauri::{AppHandle, Manager};

use crate::assetvault::probe::{probe_media, webp_dimensions};
use crate::assetvault::types::ThumbnailMeta;
use crate::assetvault::util::{base64_encode, epoch_ms, hidden_cmd, sanitize_file_stem};

const DEFAULT_MAX_EDGE: u32 = 512;
const MIN_MAX_EDGE: u32 = 32;
const MAX_MAX_EDGE: u32 = 4096;

#[tauri::command]
pub async fn assetvault_generate_thumbnail(
    app: AppHandle,
    asset_id: String,
    path: String,
    kind: String,
    max_edge: u32,
) -> Result<Option<ThumbnailMeta>, String> {
    tauri::async_runtime::spawn_blocking(move || generate(&app, &asset_id, &path, &kind, max_edge))
        .await
        .map_err(|err| format!("thumbnail task failed: {err}"))?
}

fn generate(
    app: &AppHandle,
    asset_id: &str,
    path: &str,
    kind: &str,
    max_edge: u32,
) -> Result<Option<ThumbnailMeta>, String> {
    let kind_lower = kind.to_ascii_lowercase();
    // audio/document/other 由前端用类型图标占位（bridge 注释明确返回 null）。
    if kind_lower != "image" && kind_lower != "video" {
        return Ok(None);
    }

    let source = PathBuf::from(path);
    let source_meta = std::fs::metadata(&source)
        .map_err(|err| format!("读取源文件失败 {path}: {err}"))?;
    if !source_meta.is_file() {
        return Err(format!("不是文件: {path}"));
    }

    let stem = sanitize_file_stem(asset_id)
        .ok_or_else(|| format!("assetId 非法: {asset_id:?}"))?;
    let thumbs_dir = app
        .path()
        .app_config_dir()
        .map_err(|err| format!("app_config_dir 不可用: {err}"))?
        .join("assetvault")
        .join("thumbs");
    std::fs::create_dir_all(&thumbs_dir)
        .map_err(|err| format!("创建缩略图目录失败 ({}): {err}", thumbs_dir.display()))?;
    let output = thumbs_dir.join(format!("{stem}.webp"));

    let max_edge = match max_edge {
        0 => DEFAULT_MAX_EDGE,
        value => value.clamp(MIN_MAX_EDGE, MAX_MAX_EDGE),
    };
    if !thumbnail_is_fresh(&output, &source_meta) {
        render(&source, &output, &kind_lower, max_edge)?;
    }
    let (width, height) = thumbnail_dimensions(&output)?;
    Ok(Some(ThumbnailMeta {
        asset_id: asset_id.to_string(),
        path: format!("thumbs/{stem}.webp"),
        width,
        height,
        generated_at: epoch_ms(SystemTime::now()),
    }))
}

/// 源文件没变且输出非空时复用，避免每次打开都跑 ffmpeg。
fn thumbnail_is_fresh(output: &Path, source_meta: &std::fs::Metadata) -> bool {
    let Ok(output_meta) = std::fs::metadata(output) else {
        return false;
    };
    if output_meta.len() == 0 {
        return false;
    }
    match (output_meta.modified(), source_meta.modified()) {
        (Ok(output_time), Ok(source_time)) => output_time >= source_time,
        _ => false,
    }
}

fn render(source: &Path, output: &Path, kind: &str, max_edge: u32) -> Result<(), String> {
    let probe = probe_media(source);
    let dimensions = match (probe.width, probe.height) {
        (Some(width), Some(height)) if width > 0 && height > 0 => Some((width, height)),
        _ => None,
    };
    // 视频取首秒帧；视频短于 1 秒时第二遍从 0 秒取。
    let attempts: &[&str] = if kind == "video" { &["1", "0"] } else { &["0"] };
    let mut last_error = String::new();
    for (index, seek) in attempts.iter().enumerate() {
        let mut cmd = hidden_cmd("ffmpeg");
        cmd.arg("-y").arg("-v").arg("error");
        if kind == "video" {
            cmd.arg("-ss").arg(*seek);
        }
        cmd.arg("-i").arg(source).arg("-frames:v").arg("1");
        match dimensions {
            Some((width, height)) => {
                let scale = (max_edge as f64 / width.max(height) as f64).min(1.0);
                let target_width = ((width as f64 * scale).round() as u32).max(1);
                let target_height = ((height as f64 * scale).round() as u32).max(1);
                cmd.arg("-vf")
                    .arg(format!("scale={target_width}:{target_height}"));
            }
            None => {
                cmd.arg("-vf").arg(format!(
                    "scale={max_edge}:{max_edge}:force_original_aspect_ratio=decrease"
                ));
            }
        }
        cmd.arg(output);
        let result = cmd.output().map_err(|err| {
            format!("启动 ffmpeg 失败: {err}（缩略图需要 ffmpeg 在 PATH 上）")
        })?;
        if result.status.success() && output_size(output) > 0 {
            return Ok(());
        }
        last_error = String::from_utf8_lossy(&result.stderr).trim().to_string();
        if index + 1 < attempts.len() {
            continue;
        }
    }
    Err(format!("ffmpeg 生成缩略图失败: {last_error}"))
}

fn output_size(path: &Path) -> u64 {
    std::fs::metadata(path).map(|meta| meta.len()).unwrap_or(0)
}

/// 供导入流程复用：把缩略图渲染到任意目标路径（库根 `<root>/thumbs/...`），
/// 父目录自动创建；这是 `libraryRoot` 落点的实现入口（`generate` 仍写 app_config_dir）。
pub fn render_to(source: &Path, output: &Path, kind: &str, max_edge: u32) -> Result<(), String> {
    if let Some(parent) = output.parent() {
        std::fs::create_dir_all(parent)
            .map_err(|err| format!("创建缩略图目录失败 ({}): {err}", parent.display()))?;
    }
    let max_edge = match max_edge {
        0 => DEFAULT_MAX_EDGE,
        value => value.clamp(MIN_MAX_EDGE, MAX_MAX_EDGE),
    };
    render(source, output, kind, max_edge)
}

/// `assetvault_thumb_data_url`：把落盘的缩略图读成 `data:image/webp;base64,...`。
///
/// 方案 A：前端 `<img>` 直接吃 data URL，不需要 `assetProtocol` / `convertFileSrc`，
/// 也绕开 WebView2 对 `file://` 的限制。文件不存在/为空时返回 null（前端回落类型图标）。
#[tauri::command]
pub async fn assetvault_thumb_data_url(path: String) -> Result<Option<String>, String> {
    tauri::async_runtime::spawn_blocking(move || thumb_data_url(&path))
        .await
        .map_err(|err| format!("thumb task failed: {err}"))?
}

fn thumb_data_url(path: &str) -> Result<Option<String>, String> {
    /// 超过 32MB 的“缩略图”一定是选错了文件，宁可不显示也不把内存撑爆。
    const MAX_BYTES: u64 = 32 * 1024 * 1024;
    let target = PathBuf::from(path);
    if !target.is_file() {
        return Ok(None);
    }
    let size = std::fs::metadata(&target)
        .map_err(|err| format!("读取缩略图失败 {path}: {err}"))?
        .len();
    if size == 0 || size > MAX_BYTES {
        return Ok(None);
    }
    let bytes = std::fs::read(&target).map_err(|err| format!("读取缩略图失败 {path}: {err}"))?;
    let mime = match target
        .extension()
        .map(|ext| ext.to_string_lossy().to_lowercase())
        .unwrap_or_default()
        .as_str()
    {
        "png" => "image/png",
        "jpg" | "jpeg" => "image/jpeg",
        "gif" => "image/gif",
        _ => "image/webp",
    };
    Ok(Some(format!(
        "data:{mime};base64,{}",
        base64_encode(&bytes)
    )))
}

/// `assetvault_media_data_url`：预览 Lightbox 用——把源文件读成 data URL。
///
/// 不启用 `assetProtocol`（避免为整个磁盘开 scope），代价是文件要过一次 IPC；
/// 因此超过 `max_bytes`（默认 48MB）时返回 null，前端提示改用系统播放器。
#[tauri::command]
pub async fn assetvault_media_data_url(
    path: String,
    max_bytes: u64,
) -> Result<Option<String>, String> {
    tauri::async_runtime::spawn_blocking(move || media_data_url(&path, max_bytes))
        .await
        .map_err(|err| format!("media task failed: {err}"))?
}

fn media_data_url(path: &str, max_bytes: u64) -> Result<Option<String>, String> {
    const DEFAULT_MAX_BYTES: u64 = 48 * 1024 * 1024;
    let limit = if max_bytes == 0 {
        DEFAULT_MAX_BYTES
    } else {
        max_bytes
    };
    let target = PathBuf::from(path);
    if !target.is_file() {
        return Ok(None);
    }
    let size = std::fs::metadata(&target)
        .map_err(|err| format!("读取文件失败 {path}: {err}"))?
        .len();
    if size == 0 || size > limit {
        return Ok(None);
    }
    let bytes = std::fs::read(&target).map_err(|err| format!("读取文件失败 {path}: {err}"))?;
    Ok(Some(format!(
        "data:{};base64,{}",
        media_mime(&target),
        base64_encode(&bytes)
    )))
}

fn media_mime(path: &Path) -> &'static str {
    let ext = path
        .extension()
        .map(|ext| ext.to_string_lossy().to_lowercase())
        .unwrap_or_default();
    match ext.as_str() {
        "png" => "image/png",
        "jpg" | "jpeg" => "image/jpeg",
        "webp" => "image/webp",
        "gif" => "image/gif",
        "bmp" => "image/bmp",
        "svg" => "image/svg+xml",
        "avif" => "image/avif",
        "mp4" | "m4v" => "video/mp4",
        "mov" => "video/quicktime",
        "webm" => "video/webm",
        "mkv" => "video/x-matroska",
        "mp3" => "audio/mpeg",
        "wav" => "audio/wav",
        "m4a" => "audio/mp4",
        "ogg" => "audio/ogg",
        "flac" => "audio/flac",
        "aac" => "audio/aac",
        _ => "application/octet-stream",
    }
}

/// 读缩略图尺寸：优先 ffprobe，其次 webp 文件头（VP8X/VP8）。
fn thumbnail_dimensions(path: &Path) -> Result<(u32, u32), String> {
    let probe = probe_media(path);
    if let (Some(width), Some(height)) = (probe.width, probe.height) {
        return Ok((width, height));
    }
    if let Ok(bytes) = std::fs::read(path) {
        if let Some((width, height)) = webp_dimensions(&bytes) {
            return Ok((width, height));
        }
    }
    Err(format!(
        "无法确定缩略图尺寸: {}",
        path.to_string_lossy()
    ))
}
