//! 缩略图（对应源 `thumbnail_service.dart`）。
//!
//! 用系统 PATH 上的 `ffmpeg` 把图片缩放 / 视频取首帧，输出 webp；不引入 image crate。
//! 落盘目录：`<app_config_dir>/assetvault/thumbs/<assetId>.webp`。
//! 返回给前端的 `path` 采用设计稿里的相对形式 `thumbs/<assetId>.webp`；
//! 若前端需要绝对路径/库根相对路径，需要在命令里补 libraryRoot 参数（见交付报告）。

use std::path::{Path, PathBuf};
use std::time::SystemTime;

use serde::Serialize;
use tauri::{AppHandle, Manager};

use crate::assetvault::probe::{kind_of, probe_media, webp_dimensions, MediaKind};
use crate::assetvault::store;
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

/* ------------------------------------------------------------------ */
/* Phase 3：全库缩略图重建                                             */
/* ------------------------------------------------------------------ */

/// `assetvault_rebuild_thumbnails` 的返回结构（serde camelCase）。
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ThumbRebuildReport {
    pub scanned: usize,
    pub rebuilt: usize,
    pub skipped: usize,
    pub failed: usize,
    pub details: Vec<String>,
}

/// 遍历库内所有未删除资产，为「`thumbPath` 为空 / 指向的文件不存在」且源文件存在的
/// 条目重建缩略图。
///
/// 生成逻辑与导入完全一致（`ingest::build_thumbnail`，落 `<root>/thumbs/<前缀>/<id>.webp`），
/// 重建后把新的 `thumbPath` 与 `thumbnails` 记录写回 `<root>/assetvault-library.json`，
/// 前端 refetch 索引即可看到缩略图。视频/未知类型、源文件缺失、已有可用缩略图的计入 skipped。
#[tauri::command]
pub async fn assetvault_rebuild_thumbnails(root: String) -> Result<ThumbRebuildReport, String> {
    tauri::async_runtime::spawn_blocking(move || rebuild_thumbnails(&root))
        .await
        .map_err(|err| format!("rebuild thumbnails task failed: {err}"))?
}

fn rebuild_thumbnails(root: &str) -> Result<ThumbRebuildReport, String> {
    let mut report = ThumbRebuildReport {
        scanned: 0,
        rebuilt: 0,
        skipped: 0,
        failed: 0,
        details: Vec::new(),
    };
    let trimmed = root.trim();
    if trimmed.is_empty() {
        return Err("库根为空，无法重建缩略图".to_string());
    }
    let root_path = PathBuf::from(trimmed);
    let Some(text) = store::load(trimmed)? else {
        report
            .details
            .push("库文件不存在，没有可重建的资产".to_string());
        return Ok(report);
    };
    let mut doc: serde_json::Value = serde_json::from_str(&text)
        .map_err(|err| format!("库索引不是合法 JSON，已拒绝重建: {err}"))?;

    // 重建成功的条目先在子作用域里收集，循环结束后再写回 thumbnails 映射（借用检查）。
    let mut rebuilt: Vec<(String, String, u32, u32)> = Vec::new();
    {
        let Some(items) = doc.get_mut("assets").and_then(|value| value.as_array_mut()) else {
            report
                .details
                .push("库文件里没有 assets 数组，未做任何修改".to_string());
            return Ok(report);
        };
        for item in items.iter_mut() {
            if item
                .get("isDeleted")
                .and_then(|value| value.as_bool())
                .unwrap_or(false)
            {
                continue;
            }
            report.scanned += 1;
            let id = item
                .get("id")
                .and_then(|value| value.as_str())
                .unwrap_or("")
                .to_string();
            let file_path = item
                .get("path")
                .and_then(|value| value.as_str())
                .unwrap_or("")
                .to_string();
            let name = item
                .get("originalName")
                .and_then(|value| value.as_str())
                .unwrap_or(file_path.as_str())
                .to_string();
            let thumb = item
                .get("thumbPath")
                .and_then(|value| value.as_str())
                .unwrap_or("")
                .to_string();
            // 已有可用缩略图：保持原样。
            if !thumb.trim().is_empty() && Path::new(&thumb).is_file() {
                report.skipped += 1;
                continue;
            }
            if id.is_empty() || file_path.is_empty() {
                report.skipped += 1;
                report
                    .details
                    .push(format!("跳过（缺少 id / path）：{name}"));
                continue;
            }
            let source = Path::new(&file_path);
            if !source.is_file() {
                report.skipped += 1;
                report
                    .details
                    .push(format!("跳过（源文件不存在）：{file_path}"));
                continue;
            }
            let declared = item
                .get("type")
                .and_then(|value| value.as_str())
                .unwrap_or("")
                .to_string();
            let supported = match declared.as_str() {
                "image" | "video" => true,
                _ => matches!(kind_of(source), MediaKind::Image | MediaKind::Video),
            };
            if !supported {
                report.skipped += 1;
                report.details.push(format!(
                    "跳过（类型 {} 不生成缩略图）：{name}",
                    if declared.is_empty() {
                        "unknown"
                    } else {
                        declared.as_str()
                    }
                ));
                continue;
            }
            let stem = sanitize_file_stem(&id).unwrap_or_else(|| id.clone());
            match crate::assetvault::ingest::build_thumbnail(&root_path, source, &stem) {
                Some((output, width, height)) => {
                    let output_path = output.to_string_lossy().into_owned();
                    item["thumbPath"] = serde_json::Value::String(output_path.clone());
                    rebuilt.push((
                        id.clone(),
                        output_path.clone(),
                        width.unwrap_or(0),
                        height.unwrap_or(0),
                    ));
                    report.rebuilt += 1;
                    report
                        .details
                        .push(format!("重建成功：{name} -> {output_path}"));
                }
                None => {
                    report.failed += 1;
                    report
                        .details
                        .push(format!("重建失败（ffmpeg 不可用或源文件损坏）：{name}"));
                }
            }
        }
    }

    if !rebuilt.is_empty() {
        if let Some(map) = doc
            .get_mut("thumbnails")
            .and_then(|value| value.as_object_mut())
        {
            let generated_at = epoch_ms(SystemTime::now());
            for (id, path, width, height) in &rebuilt {
                map.insert(
                    id.clone(),
                    serde_json::json!({
                        "assetId": id,
                        "path": path,
                        "width": width,
                        "height": height,
                        "generatedAt": generated_at,
                    }),
                );
            }
        }
        if let Some(object) = doc.as_object_mut() {
            let revision = object
                .get("revision")
                .and_then(|value| value.as_u64())
                .unwrap_or(0);
            object.insert(
                "revision".to_string(),
                serde_json::json!(revision + 1),
            );
            object.insert(
                "lastIndexedAt".to_string(),
                serde_json::json!(epoch_ms(SystemTime::now())),
            );
        }
        let payload = serde_json::to_string(&doc)
            .map_err(|err| format!("序列化库索引失败: {err}"))?;
        store::save(trimmed, &payload)?;
    }

    if report.details.len() > 40 {
        report.details.truncate(40);
        report.details.push("……（更多明细已省略）".to_string());
    }
    Ok(report)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn unique_dir(tag: &str) -> PathBuf {
        let nanos = SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .map(|duration| duration.as_nanos())
            .unwrap_or(0);
        let dir = std::env::temp_dir().join(format!(
            "assetvault-thumb-test-{tag}-{}-{nanos}",
            std::process::id()
        ));
        std::fs::create_dir_all(&dir).expect("create temp dir");
        dir
    }

    /// 工程不依赖 image crate：用 PATH 上的 ffmpeg 生成测试 PNG。
    fn write_png(path: &Path, width: u32, height: u32) -> bool {
        let output = std::process::Command::new("ffmpeg")
            .args([
                "-y",
                "-loglevel",
                "error",
                "-f",
                "lavfi",
                "-i",
                &format!("color=c=seagreen:s={width}x{height}"),
                "-frames:v",
                "1",
            ])
            .arg(path)
            .output();
        matches!(output, Ok(result) if result.status.success())
    }

    fn asset_json(id: &str, path: &Path, kind: &str, thumb: Option<&str>) -> serde_json::Value {
        serde_json::json!({
            "id": id,
            "projectId": null,
            "path": path.to_string_lossy(),
            "originalName": path.file_name().map(|name| name.to_string_lossy().into_owned()).unwrap_or_default(),
            "alias": null,
            "note": null,
            "tags": [],
            "type": kind,
            "role": "material",
            "size": 1,
            "modifiedAt": 0,
            "addedAt": 0,
            "width": null,
            "height": null,
            "durationMs": null,
            "thumbPath": thumb,
            "isMissing": false,
            "isDeleted": false,
            "deletedAt": null
        })
    }

    fn write_library(root: &Path, assets: Vec<serde_json::Value>) {
        let library = serde_json::json!({
            "version": 1,
            "settings": {
                "root": root.to_string_lossy(),
                "ignoreRules": [],
                "thumbnailSize": 512,
                "watchFolders": false,
                "importMode": "reference",
                "lastView": null,
                "trashOptions": null
            },
            "projects": [],
            "assets": assets,
            "thumbnails": {},
            "lastIndexedAt": null,
            "revision": 3
        });
        std::fs::write(
            root.join("assetvault-library.json"),
            library.to_string(),
        )
        .expect("write library json");
    }

    fn read_library(root: &Path) -> serde_json::Value {
        let text = std::fs::read_to_string(root.join("assetvault-library.json"))
            .expect("read library json");
        serde_json::from_str(&text).expect("parse library json")
    }

    #[test]
    fn rebuild_fills_missing_thumbnail_and_writes_back() {
        let root = unique_dir("rebuild-root");
        let source_dir = unique_dir("rebuild-src");
        let image = source_dir.join("cover.png");
        if !write_png(&image, 80, 60) {
            eprintln!("skip: ffmpeg 不可用，无法生成测试 PNG");
            let _ = std::fs::remove_dir_all(&root);
            let _ = std::fs::remove_dir_all(&source_dir);
            return;
        }
        write_library(&root, vec![asset_json("av-rebuild1", &image, "image", None)]);

        let report = rebuild_thumbnails(&root.to_string_lossy()).expect("rebuild");

        assert_eq!(report.scanned, 1);
        assert_eq!(report.rebuilt, 1);
        assert_eq!(report.skipped, 0);
        assert_eq!(report.failed, 0);
        let library = read_library(&root);
        let thumb = library["assets"][0]["thumbPath"]
            .as_str()
            .expect("thumbPath written back");
        assert!(Path::new(thumb).is_file(), "thumbnail exists: {thumb}");
        assert_eq!(
            library["thumbnails"]["av-rebuild1"]["path"].as_str(),
            Some(thumb)
        );
        assert_eq!(library["revision"].as_u64(), Some(4));

        let _ = std::fs::remove_dir_all(&root);
        let _ = std::fs::remove_dir_all(&source_dir);
    }

    #[test]
    fn rebuild_skips_missing_source_unknown_type_and_trashed() {
        let root = unique_dir("rebuild-skip");
        let source_dir = unique_dir("rebuild-skip-src");
        let exe = source_dir.join("setup.exe");
        std::fs::write(&exe, b"not a media file").expect("write exe");
        let missing = source_dir.join("gone.png");
        let mut trashed = asset_json("av-trashed", &exe, "image", None);
        trashed["isDeleted"] = serde_json::Value::Bool(true);
        write_library(
            &root,
            vec![
                asset_json("av-missing", &missing, "image", None),
                asset_json("av-exe", &exe, "other", None),
                trashed,
            ],
        );

        let report = rebuild_thumbnails(&root.to_string_lossy()).expect("rebuild");

        assert_eq!(report.scanned, 2, "已删除资产不计入 scanned");
        assert_eq!(report.rebuilt, 0);
        assert_eq!(report.skipped, 2);
        assert_eq!(report.failed, 0);
        // 没有重建成功时不改写库文件（revision 保持原值）。
        assert_eq!(read_library(&root)["revision"].as_u64(), Some(3));

        let _ = std::fs::remove_dir_all(&root);
        let _ = std::fs::remove_dir_all(&source_dir);
    }
}
