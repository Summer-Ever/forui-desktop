//! 媒体探测：优先 `ffprobe`（系统 PATH 上有），失败时退化为图片文件头解析。
//! 只依赖 std + serde_json，不引入 image / mime_guess 等新 crate。

use std::path::Path;

use crate::assetvault::util::hidden_cmd;

/// 前端 AssetType 的 Rust 侧对应物。
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum MediaKind {
    Image,
    Video,
    Audio,
    Document,
    Other,
}

/// 按扩展名分类（与前端 `types.ts` 的 TYPE_BY_EXTENSION 保持一致）。
pub fn kind_of(path: &Path) -> MediaKind {
    let ext = path
        .extension()
        .map(|ext| ext.to_string_lossy().to_lowercase())
        .unwrap_or_default();
    match ext.as_str() {
        "mp4" | "mov" | "mkv" | "avi" | "wmv" | "flv" | "webm" | "m4v" | "mpg" | "mpeg" => {
            MediaKind::Video
        }
        "png" | "jpg" | "jpeg" | "gif" | "bmp" | "webp" | "tif" | "tiff" | "svg" | "ico"
        | "heic" | "avif" => MediaKind::Image,
        "mp3" | "wav" | "flac" | "aac" | "ogg" | "m4a" | "wma" | "opus" => MediaKind::Audio,
        "pdf" | "doc" | "docx" | "xls" | "xlsx" | "ppt" | "pptx" | "txt" | "md" | "rtf"
        | "csv" | "json" | "xml" | "yaml" | "yml" | "epub" => MediaKind::Document,
        _ => MediaKind::Other,
    }
}

/// 扩展名 -> MIME。未知扩展名返回 None（与 mime_guess 的语义一致）。
pub fn mime_for(path: &Path) -> Option<String> {
    let ext = path
        .extension()
        .map(|ext| ext.to_string_lossy().to_lowercase())
        .unwrap_or_default();
    let mime = match ext.as_str() {
        // video
        "mp4" | "m4v" => "video/mp4",
        "mov" => "video/quicktime",
        "mkv" => "video/x-matroska",
        "webm" => "video/webm",
        "avi" => "video/x-msvideo",
        "wmv" => "video/x-ms-wmv",
        "flv" => "video/x-flv",
        "mpg" | "mpeg" => "video/mpeg",
        // image
        "png" => "image/png",
        "jpg" | "jpeg" => "image/jpeg",
        "gif" => "image/gif",
        "webp" => "image/webp",
        "bmp" => "image/bmp",
        "tif" | "tiff" => "image/tiff",
        "svg" => "image/svg+xml",
        "ico" => "image/x-icon",
        "heic" => "image/heic",
        "avif" => "image/avif",
        // audio
        "mp3" => "audio/mpeg",
        "wav" => "audio/wav",
        "flac" => "audio/flac",
        "aac" => "audio/aac",
        "ogg" => "audio/ogg",
        "m4a" => "audio/mp4",
        "wma" => "audio/x-ms-wma",
        "opus" => "audio/opus",
        // document
        "pdf" => "application/pdf",
        "doc" => "application/msword",
        "docx" => "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
        "xls" => "application/vnd.ms-excel",
        "xlsx" => "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        "ppt" => "application/vnd.ms-powerpoint",
        "pptx" => "application/vnd.openxmlformats-officedocument.presentationml.presentation",
        "txt" => "text/plain",
        "md" => "text/markdown",
        "rtf" => "application/rtf",
        "csv" => "text/csv",
        "json" => "application/json",
        "xml" => "application/xml",
        "yaml" | "yml" => "application/yaml",
        "epub" => "application/epub+zip",
        _ => return None,
    };
    Some(mime.to_string())
}

/// 探测结果（都可能是 None：没有 ffprobe、容器里没有该字段、图片尺寸未知）。
#[derive(Debug, Default, Clone, Copy)]
pub struct MediaProbe {
    pub width: Option<u32>,
    pub height: Option<u32>,
    pub duration_ms: Option<u64>,
}

/// 有 ffprobe 用 ffprobe，否则尝试图片文件头；再不行返回空探测。
pub fn probe_media(path: &Path) -> MediaProbe {
    if let Some(probe) = probe_ffprobe(path) {
        return probe;
    }
    if let Some((width, height)) = image_dimensions(path) {
        return MediaProbe {
            width: Some(width),
            height: Some(height),
            duration_ms: None,
        };
    }
    MediaProbe::default()
}

fn probe_ffprobe(path: &Path) -> Option<MediaProbe> {
    let output = hidden_cmd("ffprobe")
        .args([
            "-v",
            "error",
            "-show_entries",
            "format=duration:stream=width,height,duration",
            "-of",
            "json",
        ])
        .arg(path)
        .output()
        .ok()?;
    if !output.status.success() {
        return None;
    }
    let json: serde_json::Value = serde_json::from_slice(&output.stdout).ok()?;
    let mut probe = MediaProbe::default();
    if let Some(streams) = json.get("streams").and_then(|value| value.as_array()) {
        for stream in streams {
            let width = stream
                .get("width")
                .and_then(|value| value.as_u64())
                .map(|value| value as u32);
            let height = stream
                .get("height")
                .and_then(|value| value.as_u64())
                .map(|value| value as u32);
            if width.is_some() || height.is_some() {
                probe.width = width;
                probe.height = height;
                break;
            }
        }
        for stream in streams {
            if probe.duration_ms.is_none() {
                probe.duration_ms = duration_of(stream);
            }
        }
    }
    if probe.duration_ms.is_none() {
        probe.duration_ms = json.get("format").and_then(duration_of);
    }
    Some(probe)
}

/// ffprobe 的 duration 可能是字符串（"12.345000"）或 "N/A"。
fn duration_of(value: &serde_json::Value) -> Option<u64> {
    let raw = value.get("duration")?;
    let secs = raw
        .as_f64()
        .or_else(|| raw.as_str().and_then(|text| text.parse::<f64>().ok()))?;
    if !secs.is_finite() || secs <= 0.0 {
        return None;
    }
    Some((secs * 1000.0).round() as u64)
}

/// 图片文件头解析：PNG / JPEG（SOF0-3/5-7/9-11/13-15）/ GIF / BMP / WebP(VP8X|VP8)。
fn image_dimensions(path: &Path) -> Option<(u32, u32)> {
    let metadata = std::fs::metadata(path).ok()?;
    if metadata.len() > 64 * 1024 * 1024 {
        return None; // 超大文件不整读；交给 ffprobe 的路径。
    }
    let bytes = std::fs::read(path).ok()?;
    png_dimensions(&bytes)
        .or_else(|| jpeg_dimensions(&bytes))
        .or_else(|| gif_dimensions(&bytes))
        .or_else(|| bmp_dimensions(&bytes))
        .or_else(|| webp_dimensions(&bytes))
}

fn png_dimensions(bytes: &[u8]) -> Option<(u32, u32)> {
    const SIGNATURE: &[u8; 8] = b"\x89PNG\r\n\x1a\n";
    if bytes.len() < 24 || &bytes[0..8] != SIGNATURE {
        return None;
    }
    let width = u32::from_be_bytes(bytes[16..20].try_into().ok()?);
    let height = u32::from_be_bytes(bytes[20..24].try_into().ok()?);
    Some((width, height))
}

fn gif_dimensions(bytes: &[u8]) -> Option<(u32, u32)> {
    if bytes.len() < 10 || &bytes[0..3] != b"GIF" {
        return None;
    }
    let width = u16::from_le_bytes([bytes[6], bytes[7]]) as u32;
    let height = u16::from_le_bytes([bytes[8], bytes[9]]) as u32;
    Some((width, height))
}

fn bmp_dimensions(bytes: &[u8]) -> Option<(u32, u32)> {
    if bytes.len() < 26 || &bytes[0..2] != b"BM" {
        return None;
    }
    let width = i32::from_le_bytes(bytes[18..22].try_into().ok()?);
    let height = i32::from_le_bytes(bytes[22..26].try_into().ok()?).abs();
    if width <= 0 || height <= 0 {
        return None;
    }
    Some((width as u32, height as u32))
}

fn jpeg_dimensions(bytes: &[u8]) -> Option<(u32, u32)> {
    if bytes.len() < 4 || bytes[0] != 0xFF || bytes[1] != 0xD8 {
        return None;
    }
    let mut index = 2usize;
    while index + 9 < bytes.len() {
        if bytes[index] != 0xFF {
            index += 1;
            continue;
        }
        let marker = bytes[index + 1];
        // 无长度的标记
        if marker == 0x01 || (0xD0..=0xD9).contains(&marker) {
            index += 2;
            continue;
        }
        let length = u16::from_be_bytes([bytes[index + 2], bytes[index + 3]]) as usize;
        let is_sof = (0xC0..=0xCF).contains(&marker)
            && !matches!(marker, 0xC4 | 0xC8 | 0xCC);
        if is_sof {
            if index + 9 >= bytes.len() {
                return None;
            }
            let height = u16::from_be_bytes([bytes[index + 5], bytes[index + 6]]) as u32;
            let width = u16::from_be_bytes([bytes[index + 7], bytes[index + 8]]) as u32;
            return Some((width, height));
        }
        if length < 2 {
            return None;
        }
        index += 2 + length;
    }
    None
}

/// WebP 尺寸：VP8X（canvas 24-bit）或 VP8（14-bit frame header）。
/// 生成缩略图后 ffprobe 不可用时的最后兜底。
pub fn webp_dimensions(bytes: &[u8]) -> Option<(u32, u32)> {
    if bytes.len() < 30 || &bytes[0..4] != b"RIFF" || &bytes[8..12] != b"WEBP" {
        return None;
    }
    match &bytes[12..16] {
        b"VP8X" => {
            let width = 1u32
                + (bytes[24] as u32 | (bytes[25] as u32) << 8 | (bytes[26] as u32) << 16);
            let height = 1u32
                + (bytes[27] as u32 | (bytes[28] as u32) << 8 | (bytes[29] as u32) << 16);
            Some((width, height))
        }
        b"VP8 " => {
            let width = (u16::from_le_bytes([bytes[26], bytes[27]]) & 0x3FFF) as u32;
            let height = (u16::from_le_bytes([bytes[28], bytes[29]]) & 0x3FFF) as u32;
            Some((width, height))
        }
        _ => None,
    }
}
