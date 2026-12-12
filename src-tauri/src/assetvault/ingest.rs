//! 真实导入：把用户给的路径（文件 / 目录，目录递归展开）登记成库资产。
//!
//! 与 `library-store.ts` 旧的假登记相对，这里每一步都碰磁盘：
//! - 递归展开目录（复用 `scan::walk_files`，同样的忽略规则与深度上限）；
//! - 逐文件 `std::fs::metadata` 取 size/mtime/ctime（不编造数字）；
//! - `probe::probe_media` 取真实宽高/时长，`probe::mime_for` 取 mime；
//! - 图片/视频用 ffmpeg 生成 WebP 缩略图，落在 **库根** `<root>/thumbs/<2位>/<assetId>.webp`；
//! - `copy=true` 时把文件复制到 `<root>/imports/<yyyyMM>/<原名>`（重名加 ` (2)`）；
//! - 每 50 条 emit 一次 `assetvault://import-progress`，小批量（<=20）逐条 emit。
//!
//! 命令签名：`assetvault_import_paths(root, paths, projectId, copy, ignore) -> ImportSummary`
//! （`projectId` 由前端写入索引，Rust 侧只接收以保证命令契约稳定。）

use std::collections::HashSet;
use std::hash::{Hash, Hasher};
use std::path::{Path, PathBuf};
use std::time::Instant;

use serde::Serialize;
use tauri::{AppHandle, Emitter};

use crate::assetvault::probe::{kind_of, mime_for, probe_media, MediaKind};
use crate::assetvault::scan::walk_files;
use crate::assetvault::thumb::render_to;
use crate::assetvault::types::ScannedEntry;
use crate::assetvault::util::{epoch_ms, file_name_of, is_ignored, sanitize_file_stem};

pub const IMPORT_PROGRESS_EVENT: &str = "assetvault://import-progress";

/// 进度事件 payload（前端 `ImportProgress`）。
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ImportProgressPayload {
    pub done: u64,
    pub total: u64,
    pub current: Option<String>,
    pub imported: u64,
    pub failed: u64,
}

/// 单个成功导入的文件（前端据此建 `Asset`）。
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ImportedFile {
    /// 稳定资产 ID（`av-<16 hex>`，由路径+大小+mtime 派生）。
    pub asset_id: String,
    /// 登记进索引的路径：reference 模式等于源文件，copy 模式等于 `<root>/imports/...`。
    pub path: String,
    /// 用户拖进来的原始路径（copy 模式下与 `path` 不同）。
    pub source_path: String,
    pub name: String,
    pub size: u64,
    pub modified_at: i64,
    pub created_at: i64,
    pub width: Option<u32>,
    pub height: Option<u32>,
    pub duration_ms: Option<u64>,
    pub mime: Option<String>,
    /// 绝对路径；图片/视频生成失败时为 null（前端回落类型图标）。
    pub thumb_path: Option<String>,
    pub thumb_width: Option<u32>,
    pub thumb_height: Option<u32>,
    pub copied: bool,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ImportFailure {
    pub path: String,
    pub error: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ImportSummary {
    pub items: Vec<ImportedFile>,
    pub failed: Vec<ImportFailure>,
    pub total_bytes: u64,
    pub thumbnails: u32,
    pub copied: u32,
    pub ignored: u64,
    pub took_ms: u64,
}

#[tauri::command]
pub async fn assetvault_import_paths(
    app: AppHandle,
    root: String,
    paths: Vec<String>,
    project_id: Option<String>,
    copy: bool,
    ignore: Vec<String>,
) -> Result<ImportSummary, String> {
    // 归属项目是索引概念（前端持久化里），Rust 只负责文件与元数据。
    let _ = project_id;
    tauri::async_runtime::spawn_blocking(move || import(&app, &root, &paths, copy, &ignore))
        .await
        .map_err(|err| format!("import task failed: {err}"))?
}

fn import(
    app: &AppHandle,
    root: &str,
    paths: &[String],
    copy: bool,
    ignore: &[String],
) -> Result<ImportSummary, String> {
    let trimmed = root.trim();
    if trimmed.is_empty() {
        return Err("库根为空，无法导入".to_string());
    }
    let root_path = PathBuf::from(trimmed);
    std::fs::create_dir_all(&root_path)
        .map_err(|err| format!("创建库根失败 ({}): {err}", root_path.display()))?;

    let started = Instant::now();
    let mut failures: Vec<ImportFailure> = Vec::new();
    let mut files: Vec<PathBuf> = Vec::new();
    let mut seen: HashSet<String> = HashSet::new();
    let mut ignored = 0u64;

    for raw in paths {
        let input = PathBuf::from(raw);
        let metadata = match std::fs::metadata(&input) {
            Ok(metadata) => metadata,
            Err(err) => {
                failures.push(ImportFailure {
                    path: raw.clone(),
                    error: format!("路径不可访问: {err}"),
                });
                continue;
            }
        };
        if metadata.is_dir() {
            // 目录递归展开：与「选择目录导入」同语义（忽略规则、符号链接不跟随）。
            let mut entries: Vec<ScannedEntry> = Vec::new();
            walk_files(&input, true, ignore, 0, &mut entries);
            for entry in entries {
                push_unique(&mut files, &mut seen, PathBuf::from(&entry.path));
            }
            continue;
        }
        if metadata.is_file() {
            if is_ignored(&file_name_of(&input), ignore) {
                ignored += 1;
                continue;
            }
            push_unique(&mut files, &mut seen, input);
            continue;
        }
        failures.push(ImportFailure {
            path: raw.clone(),
            error: "既不是普通文件也不是目录".to_string(),
        });
    }

    let total = files.len() as u64;
    let mut items: Vec<ImportedFile> = Vec::with_capacity(files.len());
    let mut total_bytes = 0u64;
    let mut thumbnails = 0u32;
    let mut copied = 0u32;
    let mut done = 0u64;

    for file in files {
        done += 1;
        match ingest_one(&root_path, &file, copy) {
            Ok(imported) => {
                total_bytes += imported.size;
                if imported.thumb_path.is_some() {
                    thumbnails += 1;
                }
                if imported.copied {
                    copied += 1;
                }
                items.push(imported);
            }
            Err(error) => failures.push(ImportFailure {
                path: file.to_string_lossy().into_owned(),
                error,
            }),
        }
        // 大批量每 50 条报一次，小批量逐条报（否则进度条看起来是静止的）。
        if done % 50 == 0 || done == total || total <= 20 {
            emit_progress(app, done, total, &file, items.len(), failures.len());
        }
    }

    emit_progress(app, done, total, Path::new(""), items.len(), failures.len());

    Ok(ImportSummary {
        items,
        failed: failures,
        total_bytes,
        thumbnails,
        copied,
        ignored,
        took_ms: started.elapsed().as_millis() as u64,
    })
}

fn push_unique(files: &mut Vec<PathBuf>, seen: &mut HashSet<String>, path: PathBuf) {
    let key = path.to_string_lossy().to_lowercase();
    if seen.insert(key) {
        files.push(path);
    }
}

fn ingest_one(root: &Path, source: &Path, copy: bool) -> Result<ImportedFile, String> {
    let metadata = std::fs::metadata(source)
        .map_err(|err| format!("读取文件信息失败 ({}): {err}", source.display()))?;
    if !metadata.is_file() {
        return Err("不是普通文件".to_string());
    }
    let size = metadata.len();
    let modified_at = metadata.modified().map(epoch_ms).unwrap_or(0);
    let created_at = metadata.created().map(epoch_ms).unwrap_or(0);
    let name = file_name_of(source);

    let (target, copied) = if copy {
        let directory = root.join("imports").join(yyyy_mm_from_ms(epoch_ms_now()));
        std::fs::create_dir_all(&directory)
            .map_err(|err| format!("创建导入目录失败 ({}): {err}", directory.display()))?;
        let destination = unique_destination(&directory, &name);
        std::fs::copy(source, &destination).map_err(|err| {
            format!(
                "复制文件失败 ({} -> {}): {err}",
                source.display(),
                destination.display()
            )
        })?;
        (destination, true)
    } else {
        (source.to_path_buf(), false)
    };

    let asset_id = asset_id_for(&target, size, modified_at);
    let stem = sanitize_file_stem(&asset_id).unwrap_or_else(|| asset_id.clone());
    let thumb = build_thumbnail(root, &target, &stem);
    let probe = probe_media(&target);

    Ok(ImportedFile {
        asset_id,
        path: target.to_string_lossy().into_owned(),
        source_path: source.to_string_lossy().into_owned(),
        name,
        size,
        modified_at,
        created_at,
        width: probe.width,
        height: probe.height,
        duration_ms: probe.duration_ms,
        mime: mime_for(&target),
        thumb_path: thumb
            .as_ref()
            .map(|(path, _, _)| path.to_string_lossy().into_owned()),
        thumb_width: thumb.as_ref().and_then(|(_, width, _)| *width),
        thumb_height: thumb.as_ref().and_then(|(_, _, height)| *height),
        copied,
    })
}

/// 缩略图落在库根（不是 app_config_dir）：随库走，换机器/换根目录也不丢。
/// 返回 `(路径, 宽, 高)`；宽高从生成的 webp 头里读，读不到就是 None。
pub(crate) fn build_thumbnail(
    root: &Path,
    target: &Path,
    stem: &str,
) -> Option<(PathBuf, Option<u32>, Option<u32>)> {
    let kind = match kind_of(target) {
        MediaKind::Image => "image",
        MediaKind::Video => "video",
        _ => return None,
    };
    let prefix: String = stem
        .chars()
        .filter(|ch| ch.is_ascii_hexdigit())
        .take(2)
        .collect();
    let prefix = if prefix.len() == 2 {
        prefix
    } else {
        "00".to_string()
    };
    let output = root
        .join("thumbs")
        .join(prefix)
        .join(format!("{stem}.webp"));
    match render_to(target, &output, kind, 512) {
        Ok(()) => {
            let dimensions = std::fs::read(&output)
                .ok()
                .and_then(|bytes| crate::assetvault::probe::webp_dimensions(&bytes));
            Some((
                output,
                dimensions.map(|(width, _)| width),
                dimensions.map(|(_, height)| height),
            ))
        }
        Err(error) => {
            // 缩略图只是展示优化：失败不阻断导入，前端回落类型图标。
            log::warn!("缩略图生成失败 {}: {}", target.display(), error);
            None
        }
    }
}

/// 由「注册路径 + 大小 + mtime」派生的稳定 ID：同一文件重复导入不会换 ID。
fn asset_id_for(path: &Path, size: u64, modified_at: i64) -> String {
    let mut hasher = std::collections::hash_map::DefaultHasher::new();
    path.to_string_lossy().to_lowercase().hash(&mut hasher);
    size.hash(&mut hasher);
    modified_at.hash(&mut hasher);
    format!("av-{:016x}", hasher.finish())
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

fn emit_progress(
    app: &AppHandle,
    done: u64,
    total: u64,
    current: &Path,
    imported: usize,
    failed: usize,
) {
    let payload = ImportProgressPayload {
        done,
        total,
        current: if current.as_os_str().is_empty() {
            None
        } else {
            Some(current.to_string_lossy().into_owned())
        },
        imported: imported as u64,
        failed: failed as u64,
    };
    if let Err(error) = app.emit(IMPORT_PROGRESS_EVENT, payload) {
        log::warn!("导入进度事件发送失败: {error}");
    }
}

fn epoch_ms_now() -> i64 {
    epoch_ms(std::time::SystemTime::now())
}

/// epoch ms -> `yyyy-MM`（UTC，按月分目录用；不引入 chrono）。
fn yyyy_mm_from_ms(ms: i64) -> String {
    let days = div_floor(ms, 86_400_000);
    let (year, month, _) = civil_from_days(days);
    format!("{year:04}-{month:02}")
}

fn div_floor(value: i64, divisor: i64) -> i64 {
    let quotient = value / divisor;
    if value % divisor != 0 && (value < 0) != (divisor < 0) {
        quotient - 1
    } else {
        quotient
    }
}

/// Howard Hinnant 的 `civil_from_days`（days since 1970-01-01）。
fn civil_from_days(days: i64) -> (i64, u32, u32) {
    let z = days + 719_468;
    let era = if z >= 0 { z } else { z - 146_096 } / 146_097;
    let doe = z - era * 146_097;
    let yoe = (doe - doe / 1_460 + doe / 36_524 - doe / 146_096) / 365;
    let year = yoe + era * 400;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let day = (doy - (153 * mp + 2) / 5 + 1) as u32;
    let month = if mp < 10 { mp + 3 } else { mp - 9 } as u32;
    (if month <= 2 { year + 1 } else { year }, month, day)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn epoch_to_year_month() {
        // 1970-01-01 00:00:00Z / 2025-12-13 / 2026-01-01T00:00:00Z
        assert_eq!(yyyy_mm_from_ms(0), "1970-01");
        assert_eq!(yyyy_mm_from_ms(1_765_584_000_000), "2025-12");
        assert_eq!(yyyy_mm_from_ms(1_767_225_600_000), "2026-01");
    }

    #[test]
    fn civil_roundtrip_known_dates() {
        assert_eq!(civil_from_days(0), (1970, 1, 1));
        assert_eq!(civil_from_days(20_000), (2024, 10, 4));
    }

    fn unique_dir(tag: &str) -> PathBuf {
        let nanos = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .map(|duration| duration.as_nanos())
            .unwrap_or(0);
        let dir = std::env::temp_dir().join(format!(
            "assetvault-test-{tag}-{}-{nanos}",
            std::process::id()
        ));
        std::fs::create_dir_all(&dir).expect("create temp dir");
        dir
    }

    fn write_png(path: &Path, width: u32, height: u32) -> bool {
        // 工程不依赖 image crate：用 PATH 上的 ffmpeg 生成测试素材。
        let output = std::process::Command::new("ffmpeg")
            .args([
                "-y",
                "-loglevel",
                "error",
                "-f",
                "lavfi",
                "-i",
                &format!("color=c=steelblue:s={width}x{height}"),
                "-frames:v",
                "1",
            ])
            .arg(path)
            .output();
        matches!(output, Ok(result) if result.status.success())
    }

    #[test]
    fn ingest_copy_creates_import_file_and_thumbnail() {
        let root = unique_dir("root-copy");
        let source_dir = unique_dir("src-copy");
        let source = source_dir.join("blue.png");
        if !write_png(&source, 64, 48) {
            eprintln!("skip: ffmpeg 不可用，无法生成测试 PNG");
            let _ = std::fs::remove_dir_all(&root);
            let _ = std::fs::remove_dir_all(&source_dir);
            return;
        }

        let imported = ingest_one(&root, &source, true).expect("ingest copy");

        assert!(imported.copied, "copy mode should report copied");
        assert!(imported.path.contains("imports"), "imports/{}", imported.path);
        assert!(Path::new(&imported.path).is_file(), "copied file exists");
        let thumb = imported.thumb_path.expect("thumbnail path");
        assert!(Path::new(&thumb).is_file(), "thumbnail exists: {thumb}");
        assert!(thumb.ends_with(".webp"), "thumbnail is webp: {thumb}");
        assert!(thumb.contains("thumbs"), "thumbnail under root/thumbs: {thumb}");
        assert_eq!(imported.width, Some(64));
        assert_eq!(imported.height, Some(48));
        assert!(imported.thumb_width.unwrap_or(0) > 0);
        assert!(imported.thumb_width.unwrap_or(0) <= 512);
        assert_eq!(imported.source_path, source.to_string_lossy());
        assert!(imported.size > 0 && imported.modified_at > 0);

        let _ = std::fs::remove_dir_all(&root);
        let _ = std::fs::remove_dir_all(&source_dir);
    }

    #[test]
    fn ingest_reference_keeps_original_path() {
        let root = unique_dir("root-ref");
        let source_dir = unique_dir("src-ref");
        let source = source_dir.join("ref.png");
        if !write_png(&source, 32, 32) {
            eprintln!("skip: ffmpeg 不可用，无法生成测试 PNG");
            let _ = std::fs::remove_dir_all(&root);
            let _ = std::fs::remove_dir_all(&source_dir);
            return;
        }

        let imported = ingest_one(&root, &source, false).expect("ingest reference");

        assert!(!imported.copied);
        assert_eq!(imported.path, source.to_string_lossy());
        assert!(imported.thumb_path.is_some(), "thumbnail still generated");
        assert!(!root.join("imports").exists(), "reference mode must not copy");

        let _ = std::fs::remove_dir_all(&root);
        let _ = std::fs::remove_dir_all(&source_dir);
    }

    #[test]
    fn missing_path_becomes_failure_not_panic() {
        let root = unique_dir("root-missing");
        let missing = root.join("nope.png");
        let error = ingest_one(&root, &missing, false).expect_err("should fail");
        assert!(error.contains("读取文件信息失败"), "{error}");
        let _ = std::fs::remove_dir_all(&root);
    }
}
