//! LegionAuto 的 Tauri 命令层（16 个命令，与前端 `api.ts` 一一对应）。
//!
//! 形状约定：命令返回 `Result<T, String>`，前端把 `String` 直接当错误文案显示。
//! 能力不足的操作返回 `LegionResult { ok: false, detail }` 而不是抛错，
//! 这样 UI 既能显示提示、也不会把页面打成错误态。

use super::types::*;
use super::{power, rules, store, win};

fn capabilities() -> LegionCapabilities {
    let elevated = win::is_elevated();
    let mut notes = vec![
        "性能模式切换需要管理员权限调用厂商 WMI（LENOVO_GAMEZONE_DATA.SetSmartFanMode），本应用未接入该调用，按钮已禁用。".to_string(),
        "键盘灯控制需要厂商 KbdLightService 驱动接口，本应用未接入。".to_string(),
        "风扇转速/温度读数同样需要厂商 WMI 权限，本应用未接入。".to_string(),
    ];
    if !elevated {
        notes.push("当前进程未以管理员身份运行，即使接入厂商接口也会被拒绝。".to_string());
    }
    LegionCapabilities {
        power_mode_set: false,
        kbd_light: false,
        fans: false,
        session_triggers: false,
        scheduled_tasks: true,
        wmi: false,
        notes,
    }
}

fn status_snapshot() -> Result<LegionStatus, String> {
    store::load()?;
    let (ac, battery) = win::power_status();
    let reading = power::read_mode(ac);
    let (proc, title) = win::foreground();
    let (paused, settings, tasks) = {
        let mut st = store::lock()?;
        store::refresh_tasks(&mut st, false);
        (st.paused, st.settings.clone(), st.tasks.clone())
    };
    Ok(LegionStatus {
        ac_online: ac,
        power_mode: reading.mode,
        power_mode_raw: reading.raw,
        power_mode_source: reading.source.to_string(),
        power_mode_detail: reading.detail,
        paused,
        elevated: win::is_elevated(),
        sampler_running: settings.sampler_enabled,
        kbd_light: LegionKeyboardLight {
            on: settings.kbd_light_on,
            brightness: settings.kbd_light_brightness,
        },
        battery_percent: battery,
        fan1: None,
        fan2: None,
        thermal_raw: None,
        smart_fan_raw: None,
        foreground_proc: proc,
        foreground_title: title,
        tasks,
        capabilities: capabilities(),
        version: env!("CARGO_PKG_VERSION").to_string(),
        data_dir: store::data_dir_string(),
        checked_at: win::iso_now(),
    })
}

#[tauri::command]
pub fn legion_status() -> Result<LegionStatus, String> {
    status_snapshot()
}

#[tauri::command]
pub fn legion_rules() -> Result<Vec<LegionRule>, String> {
    store::load()?;
    Ok(store::lock()?.rules.clone())
}

#[tauri::command]
pub fn legion_rule_save(rule: LegionRule) -> Result<LegionResult, String> {
    store::load()?;
    let detail;
    {
        let mut st = store::lock()?;
        match st.rules.iter_mut().find(|item| item.id == rule.id) {
            Some(slot) => {
                *slot = rule.clone();
                detail = format!("规则「{}」已更新", rule.name);
            }
            None => {
                st.rules.push(rule.clone());
                detail = format!("规则「{}」已创建", rule.name);
            }
        }
        store::save_rules(&st)?;
    }
    store::log(LegionLogLevel::Info, "规则", &detail);
    Ok(LegionResult::ok(detail))
}

#[tauri::command]
pub fn legion_rule_delete(id: String) -> Result<LegionResult, String> {
    store::load()?;
    let removed_name;
    {
        let mut st = store::lock()?;
        let before = st.rules.len();
        st.rules.retain(|rule| rule.id != id);
        if st.rules.len() == before {
            return Ok(LegionResult::fail("规则不存在（可能已被删除）"));
        }
        removed_name = id.clone();
        store::save_rules(&st)?;
    }
    let detail = format!("规则 {removed_name} 已删除");
    store::log(LegionLogLevel::Info, "规则", &detail);
    Ok(LegionResult::ok(detail))
}

#[tauri::command]
pub fn legion_rule_set_enabled(id: String, enabled: bool) -> Result<LegionResult, String> {
    store::load()?;
    let name;
    {
        let mut st = store::lock()?;
        let Some(rule) = st.rules.iter_mut().find(|rule| rule.id == id) else {
            return Ok(LegionResult::fail("规则不存在（可能已被删除）"));
        };
        rule.enabled = enabled;
        name = rule.name.clone();
        store::save_rules(&st)?;
    }
    let detail = format!(
        "规则「{name}」已{}",
        if enabled { "启用" } else { "禁用" }
    );
    store::log(LegionLogLevel::Info, "规则", &detail);
    Ok(LegionResult::ok(detail))
}

#[tauri::command]
pub fn legion_rule_run(id: String) -> Result<LegionResult, String> {
    store::load()?;
    Ok(rules::run_now(&id))
}

#[tauri::command]
pub fn legion_pause_set(paused: bool) -> Result<LegionResult, String> {
    store::load()?;
    {
        let mut st = store::lock()?;
        st.paused = paused;
        store::save_state(&st)?;
    }
    let detail = if paused {
        "已暂停采样：不再写事件与日志"
    } else {
        "已恢复采样"
    };
    store::log(LegionLogLevel::Info, "采样", detail);
    Ok(LegionResult::ok(detail))
}

#[tauri::command]
pub fn legion_power_set(mode: PowerMode) -> Result<LegionResult, String> {
    let detail = format!(
        "无法切换到{}：需要管理员权限的厂商 WMI（LENOVO_GAMEZONE_DATA.SetSmartFanMode），本应用未接入该接口，未做任何更改。",
        power::mode_label(mode)
    );
    store::log(LegionLogLevel::Warn, "模式", &detail);
    Ok(LegionResult::fail(detail))
}

#[tauri::command]
pub fn legion_kbd_set(on: bool, brightness: u32) -> Result<LegionResult, String> {
    let detail = format!(
        "无法{}键盘灯（亮度 {brightness}）：需要厂商 KbdLightService 驱动接口，本应用未接入，未做任何更改。",
        if on { "开启" } else { "关闭" }
    );
    store::log(LegionLogLevel::Warn, "键盘灯", &detail);
    Ok(LegionResult::fail(detail))
}

#[tauri::command]
pub fn legion_settings() -> Result<LegionSettings, String> {
    store::load()?;
    Ok(store::clamp_settings(store::lock()?.settings.clone()))
}

#[tauri::command]
pub fn legion_settings_save(settings: LegionSettings) -> Result<LegionResult, String> {
    store::load()?;
    let clamped = store::clamp_settings(settings);
    let summary = format!(
        "采样间隔 {}ms；保留 {} 天；日志 {} 行",
        clamped.poll_ms, clamped.history_retention_days, clamped.log_lines
    );
    {
        let mut st = store::lock()?;
        st.settings = clamped;
        store::save_settings(&st)?;
    }
    let detail = format!("设置已保存（{summary}）");
    store::log(LegionLogLevel::Info, "设置", &detail);
    Ok(LegionResult::ok(detail))
}

/// 返回全部事件；按「本地日」的过滤交给前端（`dayKeyOf`），
/// 因为 UTC 日与本地日跨零点时不一致，后端过滤会漏记录。
#[tauri::command]
pub fn legion_history_day(day: String) -> Result<Vec<LegionEventRecord>, String> {
    store::load()?;
    let _ = day;
    store::events_all()
}

#[tauri::command]
pub fn legion_log_tail(lines: usize) -> Result<Vec<LegionLogLine>, String> {
    store::load()?;
    store::log_tail(lines)
}

#[tauri::command]
pub fn legion_history_prune(days: u64) -> Result<LegionResult, String> {
    store::load()?;
    if days == 0 {
        return Ok(LegionResult::ok("保留策略为「保留全部」，未删除任何记录"));
    }
    let removed = store::prune_events(days)?;
    let detail = format!("已清理 {removed} 条早于 {days} 天的记录");
    store::log(LegionLogLevel::Info, "历史", &detail);
    Ok(LegionResult::ok(detail))
}

#[tauri::command]
pub fn legion_tasks_register() -> Result<LegionResult, String> {
    store::load()?;
    let exe = std::env::current_exe().map_err(|err| format!("无法取得程序路径：{err}"))?;
    let exe_path = exe.display().to_string();
    let mut details: Vec<String> = Vec::new();
    let mut all_ok = true;
    for (name, _label) in store::TASK_DEFS {
        let args_owned: Vec<String> = vec![
            "/create".to_string(),
            "/f".to_string(),
            "/tn".to_string(),
            (*name).to_string(),
            "/tr".to_string(),
            format!("\"{exe_path}\""),
            "/sc".to_string(),
            "onlogon".to_string(),
        ];
        let args: Vec<&str> = args_owned.iter().map(String::as_str).collect();
        match win::run_command("schtasks.exe", &args, true) {
            Some((0, _)) => details.push(format!("{name}：已注册")),
            Some((code, text)) => {
                all_ok = false;
                details.push(format!("{name}：注册失败（退出码 {code}）{text}"));
            }
            None => {
                all_ok = false;
                details.push(format!("{name}：无法调用 schtasks"));
            }
        }
    }
    if let Ok(mut st) = store::lock() {
        store::refresh_tasks(&mut st, true);
    }
    let detail = details.join("；");
    store::log(
        if all_ok {
            LegionLogLevel::Info
        } else {
            LegionLogLevel::Warn
        },
        "计划任务",
        &detail,
    );
    Ok(LegionResult { ok: all_ok, detail })
}

#[tauri::command]
pub fn legion_tasks_unregister() -> Result<LegionResult, String> {
    store::load()?;
    let mut details: Vec<String> = Vec::new();
    let mut all_ok = true;
    for (name, _label) in store::TASK_DEFS {
        let args_owned: Vec<String> = vec![
            "/delete".to_string(),
            "/f".to_string(),
            "/tn".to_string(),
            (*name).to_string(),
        ];
        let args: Vec<&str> = args_owned.iter().map(String::as_str).collect();
        match win::run_command("schtasks.exe", &args, true) {
            Some((0, _)) => details.push(format!("{name}：已删除")),
            Some((code, text)) => {
                all_ok = false;
                details.push(format!("{name}：删除失败（退出码 {code}）{text}"));
            }
            None => {
                all_ok = false;
                details.push(format!("{name}：无法调用 schtasks"));
            }
        }
    }
    if let Ok(mut st) = store::lock() {
        store::refresh_tasks(&mut st, true);
    }
    let detail = details.join("；");
    store::log(
        if all_ok {
            LegionLogLevel::Info
        } else {
            LegionLogLevel::Warn
        },
        "计划任务",
        &detail,
    );
    Ok(LegionResult { ok: all_ok, detail })
}
