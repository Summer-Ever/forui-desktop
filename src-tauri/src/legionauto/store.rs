//! LegionAuto 持久化：设置 / 规则 / 暂停状态 + 事件流 + 日志流。
//!
//! 目录：`%APPDATA%\com.forui.tauri\legionauto\`
//! - `settings.json`、`rules.json`、`state.json`：整文件原子写（tmp + rename）
//! - `events.jsonl`、`logs.jsonl`：逐行追加，超过上限时裁掉最旧的（JSONL
//!   便于崩溃后仍能读到最后几条，也避免每次写都重写整份历史）
//!
//! 所有公开函数都不加锁嵌套：需要读写的调用方自己拿 `state()` 的锁，
//! 只有 `load()` 会在内部加锁（因此不要在持锁时调用 `load()`）。

use std::collections::{HashSet, VecDeque};
use std::fs;
use std::io::{BufRead, BufReader, Read, Seek, SeekFrom, Write};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{LazyLock, Mutex};

use serde::de::DeserializeOwned;
use serde::Serialize;

use super::types::*;
use super::win;

/// 事件文件保留上限：超出后保留最新这些条。
pub const EVENTS_CAP: usize = 4000;
/// 日志文件保留上限。
pub const LOGS_CAP: usize = 4000;

/// 随应用发布的默认规则。固定 ID 让升级时只补缺失项，不覆盖用户修改。
const DEFAULT_RULES_JSON: &str = include_str!("../../defaults/legionauto-rules.json");
/// 每版默认规则只导入一次；用户之后删除规则不会被下次启动重新加回。
const DEFAULT_RULES_VERSION: u32 = 1;

#[derive(serde::Serialize, serde::Deserialize, Default)]
struct DefaultsFile {
    #[serde(default)]
    version: u32,
}
pub struct Inner {
    pub settings: LegionSettings,
    pub rules: Vec<LegionRule>,
    pub paused: bool,
    /// 上一次采样看到的模式名（`None` 表示还没采过样）。
    pub last_mode: Option<String>,
    pub last_ac: Option<bool>,
    pub last_battery: Option<u8>,
}

impl Default for Inner {
    fn default() -> Self {
        Self {
            settings: LegionSettings::default(),
            rules: Vec::new(),
            paused: false,
            last_mode: None,
            last_ac: None,
            last_battery: None,
        }
    }
}

pub static STATE: LazyLock<Mutex<Inner>> = LazyLock::new(|| Mutex::new(Inner::default()));
static LOADED: LazyLock<Mutex<bool>> = LazyLock::new(|| Mutex::new(false));
static SEQ: AtomicU64 = AtomicU64::new(1);

pub fn state() -> &'static Mutex<Inner> {
    &STATE
}

/// 取状态锁；锁被 poison 时转成可展示的错误（不 panic，避免整个应用崩掉）。
pub fn lock() -> Result<std::sync::MutexGuard<'static, Inner>, String> {
    state()
        .lock()
        .map_err(|err| format!("LegionAuto 状态锁已失效：{err}"))
}

pub fn data_dir() -> PathBuf {
    let base = std::env::var_os("APPDATA")
        .map(PathBuf::from)
        .unwrap_or_else(std::env::temp_dir);
    base.join("com.forui.tauri").join("legionauto")
}

pub fn events_path() -> PathBuf {
    data_dir().join("events.jsonl")
}

pub fn logs_path() -> PathBuf {
    data_dir().join("logs.jsonl")
}

pub fn settings_path() -> PathBuf {
    data_dir().join("settings.json")
}

pub fn rules_path() -> PathBuf {
    data_dir().join("rules.json")
}

pub fn state_path() -> PathBuf {
    data_dir().join("state.json")
}

fn defaults_path() -> PathBuf {
    data_dir().join("defaults.json")
}

fn ensure_dir() -> Result<(), String> {
    fs::create_dir_all(data_dir()).map_err(|err| format!("无法创建 LegionAuto 数据目录：{err}"))
}

/// 首次访问时把磁盘上的设置/规则/暂停状态载入内存；之后是空操作。
pub fn load() -> Result<(), String> {
    let mut loaded = LOADED.lock().map_err(|err| err.to_string())?;
    if *loaded {
        return Ok(());
    }
    let inner = load_inner()?;
    let mut st = lock()?;
    st.settings = inner.settings;
    st.rules = inner.rules;
    st.paused = inner.paused;
    *loaded = true;
    Ok(())
}

// Only machines with the provisioned session task opt in. Never revive a deleted rule.
fn import_quiet_once(rules: &mut Vec<LegionRule>, path: &Path, marker: &Path) -> Result<(), String> {
    if marker.try_exists().map_err(|e| e.to_string())? { return Ok(()); }
    let templates: Vec<LegionRule> = serde_json::from_str(DEFAULT_RULES_JSON).map_err(|e| e.to_string())?;
    let quiet = templates.into_iter().find(|r| r.actions.contains(&LegionAction::LockQuiet))
        .ok_or("缺少锁屏节能模板")?;
    if !rules.iter().any(|r| r.id == quiet.id || r.actions.contains(&LegionAction::LockQuiet)) {
        rules.push(quiet);
        write_json(path, rules)?;
    }
    write_json(marker, &true)
}

fn load_inner() -> Result<Inner, String> {
    ensure_dir()?;
    let mut inner = Inner::default();
    if let Some(settings) = read_json::<LegionSettings>(&settings_path())? {
        inner.settings = clamp_settings(settings);
    }
    if let Some(rules) = read_json::<Vec<LegionRule>>(&rules_path())? {
        inner.rules = rules;
    }
    apply_default_rules_at(&mut inner.rules, &rules_path(), &defaults_path())?;
    if Path::new(r"C:\Program Files\TenonQuiet\rule-v1.ready").is_file() {
        import_quiet_once(&mut inner.rules, &rules_path(), &data_dir().join("quiet-import-v1.json"))?;
    }
    if let Some(state) = read_json::<StateFile>(&state_path())? {
        inner.paused = state.paused;
    }
    Ok(inner)
}

/// 只在 `defaults.json` 根本不存在（首次运行）时，按固定 ID 补齐缺失的默认规则。
///
/// 已有同 ID 规则完全保留，因此用户修改过的名称、开关和动作不会被覆盖。
/// 标记文件一旦存在就视为「已导入」：后续启动（包括默认规则版本号变化）都不再补齐，
/// 用户主动删除的默认规则不会复活。旧版本号或空版本号只把标记修复为当前版本。
fn apply_default_rules_at(
    rules: &mut Vec<LegionRule>,
    rules_path: &Path,
    marker_path: &Path,
) -> Result<(), String> {
    apply_default_rules_with_version(rules, rules_path, marker_path, DEFAULT_RULES_VERSION)
}

fn apply_default_rules_with_version(
    rules: &mut Vec<LegionRule>,
    rules_path: &Path,
    marker_path: &Path,
    current_version: u32,
) -> Result<(), String> {
    let marker = match fs::read_to_string(marker_path) {
        Ok(text) => match serde_json::from_str::<DefaultsFile>(text.trim_start_matches('\u{feff}')) {
            Ok(marker) => Some(marker),
            Err(error) => {
                // 标记损坏不能按“未导入”处理：那会把用户已删除的默认规则重新补回。
                // 隔离坏文件后写回当前版本的标记，保持“只导入一次”的语义。
                quarantine_invalid(marker_path, &error)?;
                write_json(
                    marker_path,
                    &DefaultsFile {
                        version: current_version,
                    },
                )?;
                return Ok(());
            }
        },
        // 只有标记文件根本不存在（首次运行）才执行导入。
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => None,
        Err(e) => return Err(format!("无法读取 {}：{e}", marker_path.display())),
    };
    // 标记存在过就永远不再导入；即使是旧版本号，也只修复标记，不按版本重放默认种子。
    if let Some(marker) = marker {
        if marker.version < current_version {
            write_json(
                marker_path,
                &DefaultsFile {
                    version: current_version,
                },
            )?;
        }
        return Ok(());
    }
    // 规则文件已存在也说明不是首次运行（例如坏标记隔离后、重写标记前进程退出）。
    // 此时只补写标记，不导入默认规则，避免复活用户已删除的种子。
    if rules_path.exists() {
        return write_json(
            marker_path,
            &DefaultsFile {
                version: current_version,
            },
        );
    }

    let defaults: Vec<LegionRule> = serde_json::from_str(DEFAULT_RULES_JSON)
        .map_err(|err| format!("内置默认规则格式错误：{err}"))?;
    let existing: HashSet<String> = rules.iter().map(|rule| rule.id.clone()).collect();
    let missing: Vec<LegionRule> = defaults
        .into_iter()
        .filter(|rule| !rule.actions.contains(&LegionAction::LockQuiet) && !existing.contains(&rule.id))
        .collect();
    if !missing.is_empty() {
        rules.extend(missing);
        write_json(rules_path, rules)?;
    }
    write_json(
        marker_path,
        &DefaultsFile {
            version: current_version,
        },
    )
}

#[derive(serde::Serialize, serde::Deserialize, Default)]
struct StateFile {
    #[serde(default)]
    paused: bool,
}

/// 把设置收敛到安全区间（前端滑杆被手改成 0 也不会把采样线程忙死）。
pub fn clamp_settings(mut settings: LegionSettings) -> LegionSettings {
    settings.poll_ms = settings.poll_ms.clamp(1_000, 60_000);
    settings.history_retention_days = settings.history_retention_days.min(3650);
    settings.log_lines = settings.log_lines.clamp(20, 500);
    settings.kbd_light_brightness = settings.kbd_light_brightness.clamp(1, 4);
    settings
}

fn quarantine_invalid(path: &Path, error: &serde_json::Error) -> Result<(), String> {
    let stamp = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|duration| duration.as_millis())
        .unwrap_or_default();
    let mut name = path
        .file_name()
        .ok_or_else(|| format!("无法识别配置文件名：{}", path.display()))?
        .to_os_string();
    name.push(format!(".corrupt-{stamp}"));
    let quarantine = path.with_file_name(name);
    fs::rename(path, &quarantine).map_err(|err| {
        format!(
            "配置格式错误且无法隔离原文件 {}：{err}（解析错误：{error}）",
            path.display()
        )
    })?;
    log::warn!(
        "LegionAuto 配置 {} 无法解析，已隔离为 {}：{error}",
        path.display(),
        quarantine.display()
    );
    Ok(())
}

fn read_json<T: DeserializeOwned>(path: &Path) -> Result<Option<T>, String> {
    match fs::read_to_string(path) {
        Ok(text) => match serde_json::from_str(text.trim_start_matches('\u{feff}')) {
            Ok(value) => Ok(Some(value)),
            Err(error) => {
                quarantine_invalid(path, &error)?;
                Ok(None)
            }
        },
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(None),
        Err(e) => Err(format!("无法读取 {}：{e}", path.display())),
    }
}

fn write_atomic(path: &Path, text: &str) -> Result<(), String> {
    if let Some(dir) = path.parent() {
        fs::create_dir_all(dir).map_err(|err| format!("无法创建目录：{err}"))?;
    }
    let tmp = path.with_extension("tmp");
    fs::write(&tmp, text).map_err(|err| format!("写入失败：{err}"))?;
    fs::rename(&tmp, path).map_err(|err| format!("替换文件失败：{err}"))
}

pub fn write_json<T: Serialize>(path: &Path, value: &T) -> Result<(), String> {
    let text = serde_json::to_string_pretty(value).map_err(|err| err.to_string())?;
    write_atomic(path, &text)
}

pub fn save_settings(st: &Inner) -> Result<(), String> {
    write_json(&settings_path(), &clamp_settings(st.settings.clone()))
}

pub fn save_rules(st: &Inner) -> Result<(), String> {
    write_json(&rules_path(), &st.rules)
}

/// 只有序列化结果与磁盘上现有内容不同时才落盘。
///
/// 策略：内容比对（而不是最小写入间隔）——命中时间戳每次都变，间隔策略仍会周期性
/// 重写；比对策略在规则内容没变时一次磁盘写都不发生，规则被改动时立刻写。
pub fn save_rules_if_changed(st: &Inner) -> Result<bool, String> {
    let path = rules_path();
    let text = serde_json::to_string_pretty(&st.rules).map_err(|err| err.to_string())?;
    if let Ok(existing) = fs::read_to_string(&path) {
        if existing == text {
            return Ok(false);
        }
    }
    write_atomic(&path, &text)?;
    Ok(true)
}

pub fn save_state(st: &Inner) -> Result<(), String> {
    write_json(
        &state_path(),
        &StateFile {
            paused: st.paused,
        },
    )
}

pub fn append_jsonl<T: Serialize>(path: &Path, value: &T) -> Result<(), String> {
    if let Some(dir) = path.parent() {
        fs::create_dir_all(dir).map_err(|err| format!("无法创建目录：{err}"))?;
    }
    let line = serde_json::to_string(value).map_err(|err| err.to_string())?;
    let mut file = fs::OpenOptions::new()
        .create(true)
        .append(true)
        .open(path)
        .map_err(|err| format!("打开 {} 失败：{err}", path.display()))?;
    writeln!(file, "{line}").map_err(|err| format!("写入失败：{err}"))?;
    file.flush().map_err(|err| format!("写入失败：{err}"))
}

/// 日志文件大小上限：超过后只保留尾部若干字节的完整行。
pub const LOGS_MAX_BYTES: u64 = 8 * 1024 * 1024;
/// 触发裁剪后保留的尾部字节数（按行边界截断）。
pub const LOGS_KEEP_BYTES: u64 = 2 * 1024 * 1024;

/// 超过 `max_bytes` 时把文件裁到「最后约 `keep_bytes` 的完整行」。
///
/// 平时不读写整份文件：只有 `metadata` 超限才 seek 读尾部并原子重写一次。
fn cap_jsonl_by_size(path: &Path, max_bytes: u64, keep_bytes: u64) -> Result<(), String> {
    let Ok(meta) = fs::metadata(path) else {
        return Ok(());
    };
    let len = meta.len();
    if len <= max_bytes {
        return Ok(());
    }
    let start = len.saturating_sub(keep_bytes);
    let mut file = fs::File::open(path)
        .map_err(|err| format!("打开 {} 失败：{err}", path.display()))?;
    file.seek(SeekFrom::Start(start))
        .map_err(|err| format!("定位 {} 失败：{err}", path.display()))?;
    let mut buffer = Vec::with_capacity(keep_bytes as usize + 1);
    file.read_to_end(&mut buffer)
        .map_err(|err| format!("读取 {} 失败：{err}", path.display()))?;
    // 从文件中段开始时第一行大概率被截断：丢弃到第一个换行为止，只留完整行。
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
    write_atomic(path, &body)
}

/// 依次读出 JSONL 里能解析的行；`take > 0` 时只取最后 take 条。
///
/// 按行流式读取（`BufReader::lines`），不再 `read_to_string` 整份文件；
/// `take > 0` 时用定长窗口，内存占用与文件大小无关。
pub fn read_jsonl<T: DeserializeOwned>(path: &Path, take: usize) -> Vec<T> {
    let Ok(file) = fs::File::open(path) else {
        return Vec::new();
    };
    let reader = BufReader::new(file);
    if take > 0 {
        let mut window: VecDeque<T> = VecDeque::with_capacity(take.min(4096));
        for line in reader.lines() {
            let Ok(line) = line else { continue };
            if line.trim().is_empty() {
                continue;
            }
            if let Ok(value) = serde_json::from_str::<T>(&line) {
                if window.len() == take {
                    window.pop_front();
                }
                window.push_back(value);
            }
        }
        return window.into_iter().collect();
    }
    let mut out: Vec<T> = Vec::new();
    for line in reader.lines() {
        let Ok(line) = line else { continue };
        if line.trim().is_empty() {
            continue;
        }
        if let Ok(value) = serde_json::from_str::<T>(&line) {
            out.push(value);
        }
    }
    out
}

/// 行数超过上限的两倍时才裁剪，避免每次追加都重写整份文件。
///
/// 按行流式读取：只在窗口里保留最后 `keep` 行，并用总行数判断是否需要裁剪。
pub fn trim_jsonl(path: &Path, keep: usize) -> Result<(), String> {
    let Ok(file) = fs::File::open(path) else {
        return Ok(());
    };
    let reader = BufReader::new(file);
    let mut window: VecDeque<String> = VecDeque::with_capacity(keep.max(1));
    let mut total = 0usize;
    for line in reader.lines() {
        let Ok(line) = line else { continue };
        if line.trim().is_empty() {
            continue;
        }
        total += 1;
        if window.len() == keep.max(1) {
            window.pop_front();
        }
        window.push_back(line);
    }
    if total <= keep.saturating_mul(2) {
        return Ok(());
    }
    let mut body = window.into_iter().collect::<Vec<_>>().join("\n");
    body.push('\n');
    write_atomic(path, &body)
}

pub fn log(level: LegionLogLevel, scope: &str, message: &str) {
    let line = LegionLogLine {
        id: format!("log-{}-{}", win::now_millis(), SEQ.fetch_add(1, Ordering::Relaxed)),
        at: win::iso_now(),
        level,
        scope: scope.to_string(),
        message: message.to_string(),
    };
    let path = logs_path();
    // 单行追加（不重写整份文件）；只有体积超过上限时才做一次尾部裁剪。
    let _ = append_jsonl(&path, &line);
    let _ = cap_jsonl_by_size(&path, LOGS_MAX_BYTES, LOGS_KEEP_BYTES);
    let tag = match level {
        LegionLogLevel::Info => "info",
        LegionLogLevel::Warn => "warn",
        LegionLogLevel::Error => "error",
    };
    eprintln!("[legionauto/{tag}] {scope}: {message}");
}

pub fn log_error(scope: &str, message: &str) {
    log(LegionLogLevel::Error, scope, message);
}

/// 一次采样的环境快照，事件记录里会原样落盘。
#[derive(Debug, Clone, Default)]
pub struct Sample {
    pub ac: Option<bool>,
    pub battery: Option<u8>,
    pub fan1: Option<i64>,
    pub fan2: Option<i64>,
    pub thermal: Option<i64>,
    pub smart: Option<i64>,
    pub proc: String,
    pub title: String,
}

impl Sample {
    pub fn power(&self) -> Option<PowerTag> {
        self.ac.map(|ac| if ac { PowerTag::Ac } else { PowerTag::Bat })
    }
}

pub fn push_event(
    kind: LegionEventKind,
    from: Option<String>,
    to: &str,
    source: &str,
    sample: &Sample,
) -> Result<(), String> {
    let record = LegionEventRecord {
        id: format!("evt-{}", win::now_millis()),
        at: win::iso_now(),
        kind,
        from,
        to: to.to_string(),
        power: sample.power(),
        battery: sample.battery.map(i64::from),
        fan1: sample.fan1,
        fan2: sample.fan2,
        thermal_raw: sample.thermal,
        smart_fan_raw: sample.smart,
        proc: sample.proc.clone(),
        title: sample.title.clone(),
        source: source.to_string(),
    };
    append_jsonl(&events_path(), &record)?;
    trim_jsonl(&events_path(), EVENTS_CAP)
}

/// 全部事件（时间升序：采样线程顺序追加，ISO 字符串序即时间序）。
pub fn events_all() -> Result<Vec<LegionEventRecord>, String> {
    ensure_dir()?;
    Ok(read_jsonl::<LegionEventRecord>(&events_path(), 0))
}

/// `day` 为空/None 时只返回的最近事件条数。
pub const EVENTS_RECENT_CAP: usize = 2000;

/// 按本地日（`YYYY-MM-DD`，与前端 `dayKeyOf` 一致）流式过滤事件。
///
/// - `day = Some("2026-12-15")`：只返回该本地日的事件（磁盘上限约 8000 行，逐行解析，
///   不再 `read_to_string` 构造全量 Vec）；
/// - `day` 为空或 `None`：只返回最近 [`EVENTS_RECENT_CAP`] 条。
pub fn events_for_day(day: Option<&str>) -> Result<Vec<LegionEventRecord>, String> {
    ensure_dir()?;
    let Ok(file) = fs::File::open(events_path()) else {
        return Ok(Vec::new());
    };
    let reader = BufReader::new(file);
    let day = day.map(str::trim).filter(|value| !value.is_empty());
    match day {
        Some(day) => {
            let mut out: Vec<LegionEventRecord> = Vec::new();
            for line in reader.lines() {
                let Ok(line) = line else { continue };
                if line.trim().is_empty() {
                    continue;
                }
                if let Ok(event) = serde_json::from_str::<LegionEventRecord>(&line) {
                    if win::local_day_key(&event.at).as_deref() == Some(day) {
                        out.push(event);
                    }
                }
            }
            Ok(out)
        }
        None => {
            let mut window: VecDeque<LegionEventRecord> =
                VecDeque::with_capacity(EVENTS_RECENT_CAP.min(4096));
            for line in reader.lines() {
                let Ok(line) = line else { continue };
                if line.trim().is_empty() {
                    continue;
                }
                if let Ok(event) = serde_json::from_str::<LegionEventRecord>(&line) {
                    if window.len() == EVENTS_RECENT_CAP {
                        window.pop_front();
                    }
                    window.push_back(event);
                }
            }
            Ok(window.into_iter().collect())
        }
    }
}

pub fn log_tail(lines: usize) -> Result<Vec<LegionLogLine>, String> {
    ensure_dir()?;
    let take = lines.clamp(1, 500);
    Ok(read_jsonl::<LegionLogLine>(&logs_path(), take))
}

/// 按天数裁剪历史；`days == 0` 表示保留全部（与历史页的「全部保留」一致）。
pub fn prune_events(days: u64) -> Result<usize, String> {
    if days == 0 {
        return Ok(0);
    }
    let path = events_path();
    let Ok(text) = fs::read_to_string(&path) else {
        return Ok(0);
    };
    let cutoff = win::iso_utc(win::now_unix() - (days as i64) * 86_400);
    let mut kept: Vec<String> = Vec::new();
    let mut removed = 0usize;
    for line in text.lines().filter(|line| !line.trim().is_empty()) {
        match serde_json::from_str::<LegionEventRecord>(line) {
            Ok(event) if event.at.as_str() >= cutoff.as_str() => kept.push(line.to_string()),
            _ => removed += 1,
        }
    }
    if removed > 0 {
        let mut body = kept.join("\n");
        if !body.is_empty() {
            body.push('\n');
        }
        write_atomic(&path, &body)?;
    }
    Ok(removed)
}

pub fn data_dir_string() -> String {
    data_dir().display().to_string()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn settings_are_clamped() {
        let clamped = clamp_settings(LegionSettings {
            poll_ms: 10,
            history_retention_days: 9_999,
            log_lines: 1,
            kbd_light_brightness: 9,
            ..LegionSettings::default()
        });
        assert_eq!(clamped.poll_ms, 1_000);
        assert_eq!(clamped.history_retention_days, 3_650);
        assert_eq!(clamped.log_lines, 20);
        assert_eq!(clamped.kbd_light_brightness, 4);
    }

    #[test]
    fn sample_power_maps_ac_and_battery() {
        let mut sample = Sample::default();
        assert_eq!(sample.power(), None);
        sample.ac = Some(true);
        assert_eq!(sample.power(), Some(PowerTag::Ac));
        sample.ac = Some(false);
        assert_eq!(sample.power(), Some(PowerTag::Bat));
    }

    #[test]
    fn jsonl_roundtrip_and_tail() {
        let dir = std::env::temp_dir().join(format!("legionauto-test-{}", win::now_millis()));
        let path = dir.join("events.jsonl");
        for index in 0..3 {
            let event = LegionEventRecord {
                id: format!("evt-{index}"),
                at: format!("2026-12-13T02:00:0{index}Z"),
                kind: LegionEventKind::Start,
                from: None,
                to: "野兽模式".into(),
                power: Some(PowerTag::Ac),
                battery: Some(100),
                fan1: None,
                fan2: None,
                thermal_raw: None,
                smart_fan_raw: None,
                proc: "test.exe".into(),
                title: "test".into(),
                source: "启动采样".into(),
            };
            append_jsonl(&path, &event).unwrap();
        }
        let tail: Vec<LegionEventRecord> = read_jsonl(&path, 2);
        assert_eq!(tail.len(), 2);
        assert_eq!(tail[1].id, "evt-2");
        let all: Vec<LegionEventRecord> = read_jsonl(&path, 0);
        assert_eq!(all.len(), 3);
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn trim_keeps_only_latest_lines() {
        let dir = std::env::temp_dir().join(format!("legionauto-trim-{}", win::now_millis()));
        let path = dir.join("logs.jsonl");
        for index in 0..10 {
            append_jsonl(&path, &format!("line-{index}")).unwrap();
        }
        trim_jsonl(&path, 3).unwrap();
        let rest: Vec<String> = read_jsonl(&path, 0);
        assert_eq!(rest, vec!["line-7", "line-8", "line-9"]);
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn invalid_json_is_quarantined_instead_of_blocking_startup() {
        let dir = std::env::temp_dir().join(format!("legionauto-corrupt-{}", win::now_millis()));
        fs::create_dir_all(&dir).unwrap();
        let path = dir.join("settings.json");
        fs::write(&path, "{ invalid json").unwrap();

        let value = read_json::<LegionSettings>(&path).unwrap();
        assert!(value.is_none());
        assert!(!path.exists());
        let quarantined: Vec<_> = fs::read_dir(&dir)
            .unwrap()
            .filter_map(Result::ok)
            .filter(|entry| entry.file_name().to_string_lossy().contains(".corrupt-"))
            .collect();
        assert_eq!(quarantined.len(), 1);
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn quiet_migration_preserves_user_choices_and_deletion() {
        let dir = std::env::temp_dir().join(format!("quiet-test-{}", win::now_millis()));
        let (path, marker) = (dir.join("rules.json"), dir.join("import.json"));
        let mut rules: Vec<LegionRule> = serde_json::from_str(DEFAULT_RULES_JSON).unwrap();
        rules.truncate(1);
        rules[0].enabled = false;
        import_quiet_once(&mut rules, &path, &marker).unwrap();
        assert_eq!(rules.len(), 2);
        assert!(!rules[0].enabled);
        assert_eq!(rules[1].trigger, TriggerId::SessionLock);
        assert_eq!(rules[1].actions, vec![LegionAction::LockQuiet]);
        rules.pop();
        import_quiet_once(&mut rules, &path, &marker).unwrap();
        assert_eq!(rules.len(), 1);
        let _ = fs::remove_dir_all(dir);
    }

    #[test]
    fn bundled_default_rules_are_stable_and_public() {
        let rules: Vec<LegionRule> = serde_json::from_str(DEFAULT_RULES_JSON).unwrap();
        let ids: HashSet<&str> = rules.iter().map(|rule| rule.id.as_str()).collect();
        assert_eq!(rules.len(), 5);
        assert_eq!(ids.len(), 5);
        assert!(rules.iter().all(|rule| rule.enabled));
        assert!(rules.iter().all(|rule| rule.last_hit_at.is_none()));
        let triggers: Vec<TriggerId> = rules.iter().map(|rule| rule.trigger).collect();
        assert!(triggers.contains(&TriggerId::SessionLock));
        assert!(triggers.contains(&TriggerId::SessionUnlock));
    }

    #[test]
    fn default_rules_merge_once_without_overwriting_or_reviving() {
        let dir = std::env::temp_dir().join(format!("legionauto-defaults-{}", win::now_millis()));
        fs::create_dir_all(&dir).unwrap();
        let rules_path = dir.join("rules.json");
        let marker_path = dir.join("defaults.json");
        let defaults: Vec<LegionRule> = serde_json::from_str(DEFAULT_RULES_JSON).unwrap();

        let mut edited = defaults[0].clone();
        edited.name = "用户修改后的规则".into();
        edited.enabled = false;
        let mut custom = defaults[0].clone();
        custom.id = "custom-rule".into();
        custom.name = "用户自己的规则".into();
        let mut rules = vec![edited, custom];

        apply_default_rules_at(&mut rules, &rules_path, &marker_path).unwrap();
        assert_eq!(rules.len(), 5);
        assert_eq!(rules[0].name, "用户修改后的规则");
        assert!(!rules[0].enabled);
        assert!(rules.iter().any(|rule| rule.id == "custom-rule"));
        assert_eq!(
            read_json::<Vec<LegionRule>>(&rules_path).unwrap().unwrap().len(),
            5
        );

        rules.retain(|rule| rule.id != defaults[1].id);
        apply_default_rules_at(&mut rules, &rules_path, &marker_path).unwrap();
        assert!(rules.iter().all(|rule| rule.id != defaults[1].id));
        assert_eq!(
            read_json::<DefaultsFile>(&marker_path).unwrap().unwrap().version,
            DEFAULT_RULES_VERSION
        );
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn corrupt_defaults_marker_does_not_revive_deleted_default_rules() {
        let dir =
            std::env::temp_dir().join(format!("legionauto-defaults-corrupt-{}", win::now_millis()));
        fs::create_dir_all(&dir).unwrap();
        let rules_path = dir.join("rules.json");
        let marker_path = dir.join("defaults.json");
        let defaults: Vec<LegionRule> = serde_json::from_str(DEFAULT_RULES_JSON).unwrap();

        let mut rules: Vec<LegionRule> = Vec::new();
        apply_default_rules_at(&mut rules, &rules_path, &marker_path).unwrap();
        assert_eq!(rules.len(), 4);
        assert_eq!(
            read_json::<DefaultsFile>(&marker_path).unwrap().unwrap().version,
            DEFAULT_RULES_VERSION
        );

        // 用户删除一条默认规则并落盘，随后标记文件损坏。
        rules.retain(|rule| rule.id != defaults[1].id);
        write_json(&rules_path, &rules).unwrap();
        fs::write(&marker_path, "{ not valid json").unwrap();
        let before = fs::read_to_string(&rules_path).unwrap();

        apply_default_rules_at(&mut rules, &rules_path, &marker_path).unwrap();

        // 缺失的默认规则不能复活，规则文件也不应被重写。
        assert!(rules.iter().all(|rule| rule.id != defaults[1].id));
        assert_eq!(rules.len(), 3);
        assert_eq!(fs::read_to_string(&rules_path).unwrap(), before);
        // 坏标记被隔离并保留，标记本身修复为已导入版本。
        assert!(marker_path.exists());
        assert_eq!(
            read_json::<DefaultsFile>(&marker_path).unwrap().unwrap().version,
            DEFAULT_RULES_VERSION
        );
        let quarantined = fs::read_dir(&dir)
            .unwrap()
            .filter_map(Result::ok)
            .filter(|entry| entry.file_name().to_string_lossy().contains(".corrupt-"))
            .count();
        assert_eq!(quarantined, 1);

        // 再次运行仍然不会复活。
        apply_default_rules_at(&mut rules, &rules_path, &marker_path).unwrap();
        assert_eq!(rules.len(), 3);
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn existing_marker_never_reimports_deleted_defaults_after_version_bump() {
        let dir =
            std::env::temp_dir().join(format!("legionauto-defaults-bump-{}", win::now_millis()));
        fs::create_dir_all(&dir).unwrap();
        let rules_path = dir.join("rules.json");
        let marker_path = dir.join("defaults.json");
        let defaults: Vec<LegionRule> = serde_json::from_str(DEFAULT_RULES_JSON).unwrap();
        let mut rules = defaults.clone();
        rules.retain(|r| !r.actions.contains(&LegionAction::LockQuiet));
        rules.remove(1);
        write_json(&rules_path, &rules).unwrap();
        fs::write(&marker_path, r#"{"version":1}"#).unwrap();
        let before = fs::read_to_string(&rules_path).unwrap();

        // 模拟将来默认规则版本升到 2：已导入过的用户仍不能补回被删除的默认规则。
        apply_default_rules_with_version(&mut rules, &rules_path, &marker_path, 2).unwrap();
        assert_eq!(rules.len(), 3);
        assert!(rules.iter().all(|rule| rule.id != defaults[1].id));
        assert_eq!(fs::read_to_string(&rules_path).unwrap(), before);
        assert_eq!(
            read_json::<DefaultsFile>(&marker_path).unwrap().unwrap().version,
            2
        );
        apply_default_rules_with_version(&mut rules, &rules_path, &marker_path, 2).unwrap();
        assert_eq!(rules.len(), 3);
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn versionless_existing_marker_is_repaired_without_importing_defaults() {
        let dir =
            std::env::temp_dir().join(format!("legionauto-defaults-v0-{}", win::now_millis()));
        fs::create_dir_all(&dir).unwrap();
        let rules_path = dir.join("rules.json");
        let marker_path = dir.join("defaults.json");
        fs::write(&marker_path, "{}").unwrap();

        let mut rules: Vec<LegionRule> = Vec::new();
        apply_default_rules_at(&mut rules, &rules_path, &marker_path).unwrap();
        assert!(rules.is_empty(), "可解析的空标记不能触发默认规则导入");
        assert!(!rules_path.exists(), "不应写 rules.json");
        assert_eq!(
            read_json::<DefaultsFile>(&marker_path).unwrap().unwrap().version,
            DEFAULT_RULES_VERSION
        );
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn missing_marker_with_existing_rules_does_not_import_defaults() {
        let dir =
            std::env::temp_dir().join(format!("legionauto-defaults-nomarker-{}", win::now_millis()));
        fs::create_dir_all(&dir).unwrap();
        let rules_path = dir.join("rules.json");
        let marker_path = dir.join("defaults.json");
        let defaults: Vec<LegionRule> = serde_json::from_str(DEFAULT_RULES_JSON).unwrap();
        let mut rules = defaults.clone();
        rules.retain(|r| !r.actions.contains(&LegionAction::LockQuiet));
        rules.remove(1);
        write_json(&rules_path, &rules).unwrap();
        let before = fs::read_to_string(&rules_path).unwrap();

        // 模拟坏标记已隔离但新标记尚未写入的崩溃窗口：现有规则文件证明并非首次运行。
        apply_default_rules_at(&mut rules, &rules_path, &marker_path).unwrap();
        assert_eq!(rules.len(), 3);
        assert!(rules.iter().all(|rule| rule.id != defaults[1].id));
        assert_eq!(fs::read_to_string(&rules_path).unwrap(), before);

        apply_default_rules_at(&mut rules, &rules_path, &marker_path).unwrap();
        assert_eq!(rules.len(), 3);
        assert_eq!(
            read_json::<DefaultsFile>(&marker_path).unwrap().unwrap().version,
            DEFAULT_RULES_VERSION
        );
        let _ = fs::remove_dir_all(&dir);
    }
}
