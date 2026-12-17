//! cloudflared 输出日志：追加写入与尾部按行读取。

use std::fs::{self, File, OpenOptions};
use std::io::{BufWriter, Read, Seek, SeekFrom, Write};
use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::sync::{Mutex, OnceLock};
use std::time::SystemTime;

use super::store;
use super::types::{LogLevel, LogStream, RuntimeLogLine};

const DEFAULT_MAX_LINES: usize = 2000;
/// 设置项 `log_buffer_lines` 的允许上限（与 `store::clamp_settings` 的 100–5000 一致）。
pub const MAX_READ_LINES: usize = 5000;
const MAX_READ_BYTES: u64 = 1024 * 1024; // 1 MiB
/// 日志文件大小上限：超过后只保留尾部若干字节的完整行。
pub const LOG_MAX_BYTES: u64 = 8 * 1024 * 1024;
/// 触发裁剪后保留的尾部字节数（按行边界截断）。
pub const LOG_KEEP_BYTES: u64 = 2 * 1024 * 1024;

type WriterSlot = Option<(PathBuf, BufWriter<File>)>;

fn writer_slot() -> &'static Mutex<WriterSlot> {
    static SLOT: OnceLock<Mutex<WriterSlot>> = OnceLock::new();
    SLOT.get_or_init(|| Mutex::new(None))
}

fn drop_cached_writer() {
    if let Ok(mut slot) = writer_slot().lock() {
        *slot = None;
    }
}

pub fn append_line(path: &Path, stream: StreamKind, line: &str) -> Result<(), String> {
    if let Some(parent) = path.parent() {
        fs::create_dir_all(parent)
            .map_err(|err| format!("创建日志目录失败 {}: {err}", parent.display()))?;
    }
    let iso = store::iso_now();
    // 只留 HH:MM:SS.mmm，日期放在行首的 ISO 里太噪。
    let clock = iso.get(11..).unwrap_or(&iso).trim_end_matches('Z');
    let mut slot = writer_slot()
        .lock()
        .map_err(|_| "日志写入锁已中毒（内部错误）".to_string())?;
    // 复用已打开的句柄（BufWriter），不再每行 open+append+close。
    let reuse = slot
        .as_ref()
        .is_some_and(|(cached, _)| cached.as_path() == path);
    if !reuse {
        let file = OpenOptions::new()
            .create(true)
            .append(true)
            .open(path)
            .map_err(|err| format!("打开日志失败 {}: {err}", path.display()))?;
        *slot = Some((path.to_path_buf(), BufWriter::new(file)));
    }
    let (_, writer) = slot.as_mut().expect("writer slot just filled");
    writeln!(writer, "[{clock}] [{}] {}", stream.as_str(), line)
        .and_then(|_| writer.flush())
        .map_err(|err| format!("写入日志失败 {}: {err}", path.display()))?;
    drop(slot);
    cap_size(path)
}

/// 超过 [`LOG_MAX_BYTES`] 时裁到「最后约 [`LOG_KEEP_BYTES`] 的完整行」。
///
/// 只在超限时读尾部并原子重写一次；裁剪前必须丢掉缓存句柄（rename 后旧 fd 指向旧文件）。
fn cap_size(path: &Path) -> Result<(), String> {
    let Ok(meta) = fs::metadata(path) else {
        return Ok(());
    };
    let len = meta.len();
    if len <= LOG_MAX_BYTES {
        return Ok(());
    }
    drop_cached_writer();
    let start = len.saturating_sub(LOG_KEEP_BYTES);
    let mut file =
        File::open(path).map_err(|err| format!("打开日志失败 {}: {err}", path.display()))?;
    file.seek(SeekFrom::Start(start))
        .map_err(|err| format!("定位日志失败 {}: {err}", path.display()))?;
    let mut buffer = Vec::with_capacity(LOG_KEEP_BYTES as usize + 1);
    file.read_to_end(&mut buffer)
        .map_err(|err| format!("读取日志失败 {}: {err}", path.display()))?;
    drop(file);
    if start > 0 {
        match buffer.iter().position(|byte| *byte == b'\n') {
            Some(pos) => {
                buffer.drain(..=pos);
            }
            None => buffer.clear(),
        }
    }
    let mut body = String::from_utf8_lossy(&buffer).to_string();
    if !body.is_empty() && !body.ends_with('\n') {
        body.push('\n');
    }
    let temp = path.with_extension("log.tmp");
    fs::write(&temp, body).map_err(|err| format!("写入日志失败 {}: {err}", temp.display()))?;
    fs::rename(&temp, path).map_err(|err| {
        format!(
            "替换失败 {} -> {}: {err}",
            temp.display(),
            path.display()
        )
    })
}

pub fn clear(path: &Path) -> Result<(), String> {
    if let Some(parent) = path.parent() {
        fs::create_dir_all(parent)
            .map_err(|err| format!("创建日志目录失败 {}: {err}", parent.display()))?;
    }
    drop_cached_writer();
    File::create(path)
        .map(|_| ())
        .map_err(|err| format!("清空日志失败 {}: {err}", path.display()))
}

pub fn read_tail(path: &Path, limit: Option<usize>) -> Result<Vec<RuntimeLogLine>, String> {
    let max_lines = limit.unwrap_or(DEFAULT_MAX_LINES).clamp(1, MAX_READ_LINES);
    let meta = match fs::metadata(path) {
        Ok(meta) => meta,
        Err(err) if err.kind() == std::io::ErrorKind::NotFound => return Ok(Vec::new()),
        Err(err) => return Err(format!("读取日志信息失败 {}: {err}", path.display())),
    };
    if meta.len() == 0 {
        return Ok(Vec::new());
    }
    let file_len = meta.len();
    let read_len = file_len.min(MAX_READ_BYTES);
    let mut file =
        File::open(path).map_err(|err| format!("打开日志失败 {}: {err}", path.display()))?;
    file.seek(SeekFrom::Start(file_len - read_len))
        .map_err(|err| format!("定位日志失败 {}: {err}", path.display()))?;
    let mut buffer = Vec::with_capacity(read_len as usize + 1);
    file.read_to_end(&mut buffer)
        .map_err(|err| format!("读取日志失败 {}: {err}", path.display()))?;
    // 从文件中段开始时，第一行大概率被截断：丢弃到第一个换行为止。
    let mut start_in_file = file_len - read_len;
    if read_len < file_len && !buffer.is_empty() {
        let cut = buffer
            .iter()
            .position(|byte| *byte == b'\n')
            .map(|pos| pos + 1)
            .unwrap_or(buffer.len());
        buffer.drain(..cut);
        start_in_file += cut as u64;
    }
    let text = String::from_utf8_lossy(&buffer);
    let mut all: Vec<RuntimeLogLine> = Vec::new();
    let mut cursor = 0usize;
    for raw in text.split_inclusive('\n') {
        let line = raw.trim_end_matches(['\n', '\r']);
        if line.is_empty() {
            cursor += raw.len();
            continue;
        }
        let id = format!("log_{}", start_in_file + cursor as u64);
        all.push(parse_line(line, id));
        cursor += raw.len();
    }
    let start = all.len().saturating_sub(max_lines);
    all.drain(..start);
    Ok(all)
}

/// 读取日志尾部若干字节的原始文本（不按行解析），用于找 cloudflared 的启动信息。
///
/// 从文件中间读起时，第一行可能是被截断的残片（端口、Connector ID 都会解析错），
/// 所以要先丢到第一个换行。
pub fn read_tail_text(path: &Path, max_bytes: u64) -> Option<String> {
    let meta = fs::metadata(path).ok()?;
    let len = meta.len();
    if len == 0 {
        return Some(String::new());
    }
    let read_len = len.min(max_bytes);
    let mut file = File::open(path).ok()?;
    file.seek(SeekFrom::Start(len - read_len)).ok()?;
    let mut buffer = Vec::with_capacity(read_len as usize + 1);
    file.read_to_end(&mut buffer).ok()?;
    let mut text = String::from_utf8_lossy(&buffer).into_owned();
    if read_len < len {
        match text.find('\n') {
            Some(index) => {
                text.drain(..=index);
            }
            None => text.clear(),
        }
    }
    Some(text)
}

/// 从日志文本里找 cloudflared 实际监听的 metrics 端口（取最后一条）。
///
/// 默认端口被占用时 cloudflared 会换一个端口并把实际地址写进日志，所以以日志
/// 为准，不假定永远是 20241。
pub fn find_metrics_port(text: &str) -> Option<u16> {
    let mut found = None;
    for line in text.lines() {
        let Some(rest) = line.split("Starting metrics server on ").nth(1) else {
            continue;
        };
        let addr = rest.split_whitespace().next().unwrap_or("");
        let addr = addr.split('/').next().unwrap_or(addr);
        if let Some(port) = addr
            .rsplit(':')
            .next()
            .and_then(|port| port.parse::<u16>().ok())
        {
            // 非特权端口：被截断的残片（例如只剩 "20"）几乎都落在 1024 以下。
            if port >= 1024 {
                found = Some(port);
            }
        }
    }
    found
}

/// 从日志文本里找 `Generated Connector ID: <uuid>`（取最后一条）。
pub fn find_connector_id(text: &str) -> Option<String> {
    let mut found = None;
    for line in text.lines() {
        let Some(rest) = line.split("Generated Connector ID:").nth(1) else {
            continue;
        };
        let id = rest.trim().split_whitespace().next().unwrap_or("");
        // 只接受完整 UUID，避免把被截断的半个 ID 当成有效值。
        if id.len() == 36 && id.matches('-').count() == 4 {
            found = Some(id.to_string());
        }
    }
    found
}


/// 从日志行里统计 cloudflared 已注册连接数（慢路径；快照走 64KB 尾部扫描）。
/// 一次日志尾部解析的结果：metrics 端口与 Connector ID。
#[derive(Debug, Clone, PartialEq, Eq, Default)]
pub struct TailFacts {
    pub metrics_port: Option<u16>,
    pub connector_id: Option<String>,
}

/// 日志尾部解析缓存：日志文件没变（长度与修改时间都没变）就不重读。
///
/// 健康巡检每 5 秒跑一次，而隧道稳定运行时日志几乎不再增长；按「长度 + 修改时间」
/// 缓存解析结果，稳态下完全不碰磁盘，只有进程重启导致日志变化时才重新读取。
static TAIL_CACHE: OnceLock<Mutex<HashMap<PathBuf, (u64, Option<SystemTime>, TailFacts)>>> =
    OnceLock::new();

fn tail_cache() -> &'static Mutex<HashMap<PathBuf, (u64, Option<SystemTime>, TailFacts)>> {
    TAIL_CACHE.get_or_init(|| Mutex::new(HashMap::new()))
}

/// 读日志尾部并解析端口与 Connector ID；文件未变化时直接用缓存。
pub fn tail_facts(path: &Path, max_bytes: u64) -> TailFacts {
    let Ok(meta) = fs::metadata(path) else {
        return TailFacts::default();
    };
    let len = meta.len();
    let modified = meta.modified().ok();
    if let Ok(cache) = tail_cache().lock() {
        if let Some((cached_len, cached_modified, facts)) = cache.get(path) {
            if *cached_len == len && *cached_modified == modified {
                return facts.clone();
            }
        }
    }
    let text = read_tail_text(path, max_bytes).unwrap_or_default();
    let facts = TailFacts {
        metrics_port: find_metrics_port(&text),
        connector_id: find_connector_id(&text),
    };
    if let Ok(mut cache) = tail_cache().lock() {
        cache.insert(path.to_path_buf(), (len, modified, facts.clone()));
    }
    facts
}

/// 清掉某条隧道日志的解析缓存（隧道删除时用）。
pub fn forget_tail_facts(path: &Path) {
    if let Ok(mut cache) = tail_cache().lock() {
        cache.remove(path);
    }
}

#[allow(dead_code)]
pub fn count_remote_connections(lines: &[RuntimeLogLine]) -> usize {
    lines
        .iter()
        .filter(|line| line.message.contains("Registered tunnel connection"))
        .count()
}

#[derive(Clone, Copy)]
pub enum StreamKind {
    Stdout,
    Stderr,
}

impl StreamKind {
    pub fn as_str(self) -> &'static str {
        match self {
            StreamKind::Stdout => "stdout",
            StreamKind::Stderr => "stderr",
        }
    }
}

fn parse_line(raw: &str, id: String) -> RuntimeLogLine {
    let mut rest = raw.trim_end();
    let mut at = store::iso_now();
    if let Some(stripped) = rest.strip_prefix('[') {
        if let Some(end) = stripped.find(']') {
            let clock = &stripped[..end];
            if !clock.is_empty() {
                at = qualify_clock(clock);
            }
            rest = stripped[end + 1..].trim_start();
        }
    }
    let stream = if let Some(stripped) = rest.strip_prefix("[stderr]") {
        rest = stripped.trim_start();
        LogStream::Stderr
    } else if let Some(stripped) = rest.strip_prefix("[stdout]") {
        rest = stripped.trim_start();
        LogStream::Stdout
    } else {
        LogStream::Stdout
    };
    let mut level = LogLevel::Info;
    let mut message = rest;
    if let Some(stripped) = message.strip_prefix("ERR ") {
        level = LogLevel::Error;
        message = stripped;
    } else if let Some(stripped) = message.strip_prefix("WRN ") {
        level = LogLevel::Warn;
        message = stripped;
    } else if let Some(stripped) = message.strip_prefix("INF ") {
        message = stripped;
    } else if message.starts_with("FTL ") {
        level = LogLevel::Error;
    }
    RuntimeLogLine {
        id,
        at,
        level,
        stream,
        message: message.to_string(),
    }
}

fn qualify_clock(clock: &str) -> String {
    let now = store::iso_now();
    let date = now.get(..10).unwrap_or("1970-01-01");
    format!("{date}T{}Z", clock)
}

#[cfg(test)]
mod tests {

    #[test]
    fn finds_metrics_port_from_log_text() {
        let text = "[15:18:53.130] [stderr] 2026-12-15T15:18:53Z INF Starting metrics server on 127.0.0.1:20241/metrics\n";
        assert_eq!(find_metrics_port(text), Some(20241));
        // 端口被占用时 cloudflared 会换端口：以最后一条为准。
        let text = "Starting metrics server on 127.0.0.1:20241/metrics\nStarting metrics server on 127.0.0.1:20243/metrics\n";
        assert_eq!(find_metrics_port(text), Some(20243));
        assert_eq!(find_metrics_port("no metrics line here"), None);
    }

    #[test]
    fn finds_connector_id_from_log_text() {
        let text = "2026-12-17T07:46:47Z INF Generated Connector ID: ded00709-2549-4932-b795-b086ae9fd4c0\n";
        assert_eq!(
            find_connector_id(text).as_deref(),
            Some("ded00709-2549-4932-b795-b086ae9fd4c0")
        );
        assert_eq!(find_connector_id("nothing"), None);
    }

    #[test]
    fn read_tail_text_returns_last_bytes() {
        let path = temp_path("tail-text");
        {
            let mut file = File::create(&path).unwrap();
            writeln!(file, "first").unwrap();
            writeln!(file, "second").unwrap();
        }
        let text = read_tail_text(&path, 1024).expect("tail text");
        assert!(text.contains("second"));
        let _ = fs::remove_file(&path);
        assert_eq!(read_tail_text(&path, 1024), None);
    }
    use super::*;
    use crate::tunneldeck::types::LogLevel;
    use std::io::Write;

    fn temp_path(name: &str) -> std::path::PathBuf {
        std::env::temp_dir().join(format!("forui-log-{name}-{}.log", std::process::id()))
    }

    #[test]
    fn read_tail_returns_last_lines() {
        let path = temp_path("tail");
        let mut file = File::create(&path).unwrap();
        for index in 0..6 {
            writeln!(
                file,
                "[00:00:{:02}.000] [stdout] INF line {index}",
                index
            )
            .unwrap();
        }
        drop(file);
        let lines = read_tail(&path, Some(2)).unwrap();
        assert_eq!(lines.len(), 2);
        assert!(lines[1].message.ends_with("line 5"));
        assert_eq!(lines[1].level, LogLevel::Info);
        assert!(lines[0].id < lines[1].id);
        let _ = fs::remove_file(&path);
    }

    #[test]
    fn read_tail_skips_truncated_first_line_over_1mib() {
        let path = temp_path("big");
        let pad = "x".repeat(600);
        let mut file = File::create(&path).unwrap();
        for index in 0..2000 {
            writeln!(file, "[01:02:03.004] [stderr] ERR {pad}-{index}").unwrap();
        }
        drop(file);
        let lines = read_tail(&path, Some(5)).unwrap();
        assert_eq!(lines.len(), 5);
        assert!(lines[4].message.ends_with("-1999"));
        assert!(lines.iter().all(|line| line.message.starts_with("xx")));
        assert!(lines.iter().all(|line| line.level == LogLevel::Error));
        let _ = fs::remove_file(&path);
    }

    #[test]
    fn tail_facts_reuses_cache_until_log_changes() {
        let path = temp_path("facts");
        let mut file = File::create(&path).unwrap();
        writeln!(
            file,
            "INF Starting metrics server on 127.0.0.1:20241/metrics"
        )
        .unwrap();
        writeln!(
            file,
            "INF Generated Connector ID: ded00709-2549-4932-b795-b086ae9fd4c0"
        )
        .unwrap();
        drop(file);
        let first = tail_facts(&path, 64 * 1024);
        assert_eq!(first.metrics_port, Some(20241));
        assert_eq!(
            first.connector_id.as_deref(),
            Some("ded00709-2549-4932-b795-b086ae9fd4c0")
        );
        // 文件没变：直接命中缓存，结果不变。
        assert_eq!(tail_facts(&path, 64 * 1024), first);
        // 日志增长（进程重启）后必须重新解析，不能继续用旧值。
        let mut file = OpenOptions::new().append(true).open(&path).unwrap();
        writeln!(
            file,
            "INF Generated Connector ID: 798df9a7-1111-2222-3333-444455556666"
        )
        .unwrap();
        drop(file);
        let second = tail_facts(&path, 64 * 1024);
        assert_eq!(
            second.connector_id.as_deref(),
            Some("798df9a7-1111-2222-3333-444455556666")
        );
        forget_tail_facts(&path);
        let _ = fs::remove_file(&path);
    }
}
