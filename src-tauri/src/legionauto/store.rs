//! LegionAuto 持久化：设置 / 规则 / 暂停状态 + 事件流 + 日志流。
//!
//! 目录：`%APPDATA%\com.forui.tauri\legionauto\`
//! - `settings.json`、`rules.json`、`state.json`：整文件原子写（tmp + rename）
//! - `events.jsonl`、`logs.jsonl`：逐行追加，超过上限时裁掉最旧的（JSONL
//!   便于崩溃后仍能读到最后几条，也避免每次写都重写整份历史）
//!
//! 所有公开函数都不加锁嵌套：需要读写的调用方自己拿 `state()` 的锁，
//! 只有 `load()` 会在内部加锁（因此不要在持锁时调用 `load()`）。

use std::fs;
use std::io::Write;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{LazyLock, Mutex};
use std::time::Instant;

use serde::de::DeserializeOwned;
use serde::Serialize;

use super::types::*;
use super::win;

/// 事件文件保留上限：超出后保留最新这些条。
pub const EVENTS_CAP: usize = 4000;
/// 日志文件保留上限。
pub const LOGS_CAP: usize = 4000;
/// 计划任务清单（与 settings 页的「缺失 N 个」提示对应）。
pub const TASK_DEFS: &[(&str, &str)] = &[("LegionAuto_Tray", "登录时启动 LegionAuto 托盘")];

pub struct Inner {
    pub settings: LegionSettings,
    pub rules: Vec<LegionRule>,
    pub paused: bool,
    pub tasks: Vec<LegionTaskState>,
    pub tasks_at: Option<Instant>,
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
            tasks: Vec::new(),
            tasks_at: None,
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

fn load_inner() -> Result<Inner, String> {
    ensure_dir()?;
    let mut inner = Inner::default();
    if let Some(settings) = read_json::<LegionSettings>(&settings_path()) {
        inner.settings = clamp_settings(settings);
    }
    if let Some(rules) = read_json::<Vec<LegionRule>>(&rules_path()) {
        inner.rules = rules;
    }
    if let Some(state) = read_json::<StateFile>(&state_path()) {
        inner.paused = state.paused;
    }
    Ok(inner)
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
    settings.kbd_light_brightness = settings.kbd_light_brightness.min(3);
    settings
}

pub fn read_json<T: DeserializeOwned>(path: &Path) -> Option<T> {
    let text = fs::read_to_string(path).ok()?;
    serde_json::from_str(&text).ok()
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
    writeln!(file, "{line}").map_err(|err| format!("写入失败：{err}"))
}

/// 依次读出 JSONL 里能解析的行；`take > 0` 时只取最后 take 条。
pub fn read_jsonl<T: DeserializeOwned>(path: &Path, take: usize) -> Vec<T> {
    let Ok(text) = fs::read_to_string(path) else {
        return Vec::new();
    };
    let mut out: Vec<T> = text
        .lines()
        .filter(|line| !line.trim().is_empty())
        .filter_map(|line| serde_json::from_str(line).ok())
        .collect();
    if take > 0 && out.len() > take {
        out = out.split_off(out.len() - take);
    }
    out
}

/// 行数超过上限的两倍时才裁剪，避免每次追加都重写整份文件。
pub fn trim_jsonl(path: &Path, keep: usize) -> Result<(), String> {
    let Ok(text) = fs::read_to_string(path) else {
        return Ok(());
    };
    let lines: Vec<&str> = text.lines().filter(|line| !line.trim().is_empty()).collect();
    if lines.len() <= keep.saturating_mul(2) {
        return Ok(());
    }
    let start = lines.len() - keep;
    let mut body = lines[start..].join("\n");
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
    let _ = append_jsonl(&logs_path(), &line);
    let _ = trim_jsonl(&logs_path(), LOGS_CAP);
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

pub fn task_exists(name: &str) -> bool {
    match win::run_command("schtasks.exe", &["/query", "/tn", name], true) {
        Some((code, _)) => code == 0,
        None => false,
    }
}

/// 刷新计划任务状态；30 秒内复用上次结果，避免每次 status 都起子进程。
pub fn refresh_tasks(st: &mut Inner, force: bool) {
    let fresh = !force
        && !st.tasks.is_empty()
        && matches!(st.tasks_at, Some(at) if at.elapsed().as_secs() < 30);
    if fresh {
        return;
    }
    st.tasks = TASK_DEFS
        .iter()
        .map(|(name, label)| LegionTaskState {
            name: (*name).to_string(),
            label: (*label).to_string(),
            exists: task_exists(name),
        })
        .collect();
    st.tasks_at = Some(Instant::now());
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
        assert_eq!(clamped.kbd_light_brightness, 3);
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
}
