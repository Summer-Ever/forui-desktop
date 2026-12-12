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
use crate::assetvault::util::{epoch_ms, hidden_cmd, sanitize_file_stem};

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
