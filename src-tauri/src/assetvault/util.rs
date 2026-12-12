//! 命令共用小工具：隐藏控制台的子进程、时间换算、忽略规则通配、文件名清洗。

use std::path::Path;
use std::process::Command;
use std::time::SystemTime;

/// 启动子进程并隐藏控制台窗口。
///
/// release 构建是 `windows_subsystem = "windows"`，直接 `Command::new("ffprobe")`
/// 会闪一下黑框；`CREATE_NO_WINDOW` 只影响控制台窗口，不影响 GUI（对话框/资源管理器）。
#[cfg(windows)]
pub fn hidden_cmd(program: &str) -> Command {
    use std::os::windows::process::CommandExt;
    const CREATE_NO_WINDOW: u32 = 0x0800_0000;
    let mut cmd = Command::new(program);
    cmd.creation_flags(CREATE_NO_WINDOW);
    cmd
}

#[cfg(not(windows))]
pub fn hidden_cmd(program: &str) -> Command {
    Command::new(program)
}

/// `SystemTime` -> epoch 毫秒。早于 1970 或系统时间异常时返回 0。
pub fn epoch_ms(time: SystemTime) -> i64 {
    time.duration_since(SystemTime::UNIX_EPOCH)
        .map(|duration| duration.as_millis() as i64)
        .unwrap_or(0)
}

/// 通配符匹配（`*` 任意串、`?` 单字符），大小写由调用方先转小写。
fn glob_match(pattern: &str, text: &str) -> bool {
    let pattern: Vec<char> = pattern.chars().collect();
    let text: Vec<char> = text.chars().collect();
    let (mut pi, mut ti) = (0usize, 0usize);
    let (mut star, mut mark) = (usize::MAX, 0usize);
    while ti < text.len() {
        if pi < pattern.len() && (pattern[pi] == '?' || pattern[pi] == text[ti]) {
            pi += 1;
            ti += 1;
        } else if pi < pattern.len() && pattern[pi] == '*' {
            star = pi;
            mark = ti;
            pi += 1;
        } else if star != usize::MAX {
            pi = star + 1;
            mark += 1;
            ti = mark;
        } else {
            return false;
        }
    }
    while pi < pattern.len() && pattern[pi] == '*' {
        pi += 1;
    }
    pi == pattern.len()
}

/// 忽略规则：目录名/文件名的精确匹配或通配（`*.tmp`、`node_modules`），大小写不敏感。
pub fn is_ignored(name: &str, ignore: &[String]) -> bool {
    if ignore.is_empty() {
        return false;
    }
    let lower = name.to_lowercase();
    ignore.iter().any(|raw| {
        let pattern = raw.trim().to_lowercase();
        if pattern.is_empty() {
            return false;
        }
        // 允许规则里带路径分隔符时只取最后一段（如 `dir/*.tmp` 也当 `*.tmp`）。
        let pattern = pattern
            .rsplit(['/', '\\'])
            .next()
            .unwrap_or(pattern.as_str());
        pattern == lower || glob_match(pattern, &lower)
    })
}

/// 取文件名（lossy），拿不到时回退到整条路径。
pub fn file_name_of(path: &Path) -> String {
    path.file_name()
        .map(|name| name.to_string_lossy().into_owned())
        .unwrap_or_else(|| path.to_string_lossy().into_owned())
}

/// epoch ms -> `20261213-025500`（UTC），用作回收站批次目录名。
pub fn timestamp_slug(ms: i64) -> String {
    let days = div_floor(ms, 86_400_000);
    let millis_of_day = ms - days * 86_400_000;
    let (year, month, day) = civil_from_days(days);
    let secs = millis_of_day / 1000;
    format!(
        "{year:04}{month:02}{day:02}-{:02}{:02}{:02}",
        secs / 3600,
        (secs % 3600) / 60,
        secs % 60
    )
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

/// 标准 Base64（带 `=` 填充）。
///
/// 缩略图 data URL 走这里：Tauri 2 的 WebView2 若未开 `assetProtocol`，
/// `<img src="file://...">` 会被拦；把几十 KB 的 webp 直接内联成 data URL 最稳。
pub fn base64_encode(bytes: &[u8]) -> String {
    const TABLE: &[u8; 64] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
    let mut out = String::with_capacity((bytes.len() + 2) / 3 * 4);
    for chunk in bytes.chunks(3) {
        let b0 = chunk[0] as u32;
        let b1 = chunk.get(1).copied().unwrap_or(0) as u32;
        let b2 = chunk.get(2).copied().unwrap_or(0) as u32;
        let triple = (b0 << 16) | (b1 << 8) | b2;
        out.push(TABLE[((triple >> 18) & 0x3f) as usize] as char);
        out.push(TABLE[((triple >> 12) & 0x3f) as usize] as char);
        out.push(if chunk.len() > 1 {
            TABLE[((triple >> 6) & 0x3f) as usize] as char
        } else {
            '='
        });
        out.push(if chunk.len() > 2 {
            TABLE[(triple & 0x3f) as usize] as char
        } else {
            '='
        });
    }
    out
}

/// 缩略图文件名清洗：assetId 可能来自前端，绝不允许 `..` 或路径分隔符逃出目录。
pub fn sanitize_file_stem(raw: &str) -> Option<String> {
    let cleaned: String = raw
        .chars()
        .map(|ch| {
            if ch.is_alphanumeric() || matches!(ch, '-' | '_' | '.') {
                ch
            } else {
                '_'
            }
        })
        .collect();
    let trimmed = cleaned.trim_matches('.').to_string();
    if trimmed.is_empty() || trimmed == "_" && raw.trim().is_empty() {
        None
    } else {
        Some(trimmed)
    }
}
