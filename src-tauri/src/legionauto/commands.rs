//! LegionAuto 的 Tauri 命令层（16 个命令，与前端 `api.ts` 一一对应）。
//!
//! 形状约定：命令返回 `Result<T, String>`，前端把 `String` 直接当错误文案显示。
//! 能力不足的操作返回 `LegionResult { ok: false, detail }` 而不是抛错，
//! 这样 UI 既能显示提示、也不会把页面打成错误态。

use super::types::*;
use super::{power, rules, store, win};

fn capabilities(light: &Result<(bool, u32, Option<String>), String>) -> LegionCapabilities {
    let wmi = super::vendor::available();
    let session_triggers = crate::session_events::available();
    let mut notes = Vec::new();
    if !win::is_elevated() { notes.push("切换性能模式需要管理员权限，当前只能读取模式".into()); }
    else if !wmi { notes.push("无法读取联想 WMI 性能模式，请检查厂商驱动".into()); }
    if !session_triggers { notes.push("锁屏和解锁监听未启动".into()); }
    match light {
        Err(err) => notes.push(format!("键盘灯状态不可用：{err}")),
        Ok((_, _, Some(error))) => notes.push(format!("键盘服务上次操作失败：{error}，显示的是服务记录值")),
        _ => {}
    }
    LegionCapabilities { power_mode_set: wmi, kbd_light: light.is_ok(), fans: false,
        session_triggers, scheduled_tasks: false, wmi, notes }
}

fn status_snapshot() -> Result<LegionStatus, String> {
    store::load()?;
    let (ac, battery) = win::power_status();
    let reading = power::read_mode(ac);
    let (proc, title) = win::foreground();
    let (paused, settings) = {
        let st = store::lock()?;
        (st.paused, st.settings.clone())
    };
    let light = super::kbd::status();
    let capabilities = capabilities(&light);
    let (on, level, _) = light.unwrap_or((false, 0, None));
    Ok(LegionStatus {
        ac_online: ac,
        power_mode: reading.mode,
        power_mode_raw: reading.raw,
        power_mode_source: reading.source.to_string(),
        power_mode_detail: reading.detail,
        paused,
        elevated: win::is_elevated(),
        sampler_running: settings.sampler_enabled && !paused,
        kbd_light: LegionKeyboardLight {
            on,
            brightness: if on { level } else { settings.kbd_light_brightness.max(1) },
        },
        battery_percent: battery,
        fan1: None,
        fan2: None,
        thermal_raw: None,
        smart_fan_raw: None,
        foreground_proc: proc,
        foreground_title: title,
        tasks: Vec::new(),
        capabilities,
        version: env!("CARGO_PKG_VERSION").to_string(),
        data_dir: store::data_dir_string(),
        checked_at: win::iso_now(),
    })
}

#[tauri::command(async)]
pub fn legion_status() -> Result<LegionStatus, String> {
    status_snapshot()
}

#[tauri::command]
pub fn legion_rules() -> Result<Vec<LegionRule>, String> {
    store::load()?;
    Ok(store::lock()?.rules.clone())
}

/// 仅在用户明确点击按钮后走 UAC 重启；普通启动、自启和后台采样保持中等完整性。
/// 子进程不带路径/任意参数，只携带固定的接管标志；旧实例收到成功后自行退出。
#[tauri::command]
pub fn legion_relaunch_elevated(app: tauri::AppHandle) -> Result<LegionResult, String> {
    if win::is_elevated() {
        return Ok(LegionResult::ok("当前已是管理员身份运行"));
    }
    #[cfg(windows)]
    match crate::instance::relaunch_elevated() {
        Ok(()) => {
            let handle = app.clone();
            std::thread::spawn(move || {
                // 新提权进程抵达 main 并发出就绪信号之前保留旧窗口；UAC 取消、
                // 新进程未能启动或握手超时都不退出旧实例。
                if crate::instance::wait_for_takeover(std::time::Duration::from_secs(30)) {
                    handle.exit(0);
                } else {
                    log::warn!("管理员重启未收到新实例就绪信号，继续保留当前实例");
                }
            });
            Ok(LegionResult::ok("已请求管理员权限；同意 UAC 且新实例就绪后将交接并重启"))
        }
        Err(detail) => Ok(LegionResult::fail(detail)),
    }
    #[cfg(not(windows))]
    {
        let _ = app;
        Ok(LegionResult::fail("管理员重启仅支持 Windows"))
    }
}

#[tauri::command]
pub fn legion_rule_save(rule: LegionRule) -> Result<LegionResult, String> {
    if rule.actions.contains(&LegionAction::LockQuiet)
        && (rule.trigger != TriggerId::SessionLock || rule.run_on_startup) {
        return Ok(LegionResult::fail("节能与鼠标屏蔽只能在锁屏时触发，请取消开机执行"));
    }
    if rule.id.trim().is_empty() {
        return Ok(LegionResult::fail("规则 ID 不能为空"));
    }
    if rule
        .actions
        .iter()
        .any(|action| matches!(action, LegionAction::Run { .. }))
    {
        return Ok(LegionResult::fail(
            "管理员模式下已停用执行命令动作，请删除该动作后保存",
        ));
    }
    store::load()?;
    let detail;
    {
        let mut st = store::lock()?;
        let previous = st.rules.clone();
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
        if let Err(error) = store::save_rules(&st) {
            st.rules = previous;
            return Err(error);
        }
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
        let previous = st.rules.clone();
        let before = st.rules.len();
        st.rules.retain(|rule| rule.id != id);
        if st.rules.len() == before {
            return Ok(LegionResult::fail("规则不存在（可能已被删除）"));
        }
        removed_name = id.clone();
        if let Err(error) = store::save_rules(&st) {
            st.rules = previous;
            return Err(error);
        }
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
        let previous = st.rules.clone();
        let Some(rule) = st.rules.iter_mut().find(|rule| rule.id == id) else {
            return Ok(LegionResult::fail("规则不存在（可能已被删除）"));
        };
        rule.enabled = enabled;
        name = rule.name.clone();
        if let Err(error) = store::save_rules(&st) {
            st.rules = previous;
            return Err(error);
        }
    }
    let detail = format!(
        "规则「{name}」已{}",
        if enabled { "启用" } else { "禁用" }
    );
    store::log(LegionLogLevel::Info, "规则", &detail);
    Ok(LegionResult::ok(detail))
}

#[tauri::command(async)]
pub fn legion_rule_run(id: String) -> Result<LegionResult, String> {
    store::load()?;
    Ok(rules::run_now(&id))
}

#[tauri::command]
pub fn legion_pause_set(paused: bool) -> Result<LegionResult, String> {
    store::load()?;
    {
        let mut st = store::lock()?;
        let previous = st.paused;
        st.paused = paused;
        if let Err(error) = store::save_state(&st) {
            st.paused = previous;
            return Err(error);
        }
    }
    let detail = if paused {
        "已暂停采样：不再写事件与日志"
    } else {
        "已恢复采样"
    };
    store::log(LegionLogLevel::Info, "采样", detail);
    Ok(LegionResult::ok(detail))
}

#[tauri::command(async)]
pub fn legion_power_set(mode: PowerMode) -> Result<LegionResult, String> {
    let result = match super::vendor::set_mode(mode) {
        Ok(readback) => LegionResult::ok(format!("{}：{readback}", power::mode_label(mode))),
        Err(err) => LegionResult::fail(err),
    };
    store::log(if result.ok { LegionLogLevel::Info } else { LegionLogLevel::Warn }, "模式", &result.detail);
    Ok(result)
}

#[tauri::command(async)]
pub fn legion_kbd_set(on: bool, brightness: u32) -> Result<LegionResult, String> {
    let result = match super::kbd::set(on, brightness) {
        Ok(message) => LegionResult::ok(message),
        Err(err) => LegionResult::fail(err),
    };
    store::log(if result.ok { LegionLogLevel::Info } else { LegionLogLevel::Warn }, "键盘灯", &result.detail);
    Ok(result)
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
        let previous = st.settings.clone();
        st.settings = clamped;
        if let Err(error) = store::save_settings(&st) {
            st.settings = previous;
            return Err(error);
        }
    }
    let detail = format!("设置已保存（{summary}）");
    store::log(LegionLogLevel::Info, "设置", &detail);
    Ok(LegionResult::ok(detail))
}

/// 按「本地日」过滤事件：后端逐行流式读取 `events.jsonl` 并按本地日（与前端
/// `dayKeyOf` 同一口径）过滤；`day` 为空/缺省时只返回最近 2000 条。
#[tauri::command]
pub fn legion_history_day(day: Option<String>) -> Result<Vec<LegionEventRecord>, String> {
    store::load()?;
    store::events_for_day(day.as_deref())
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
    let detail = "本版不注册计划任务：未验证的任务入口已停用；请让 Tenon 常驻，通过锁屏、登录和电源事件触发规则。".to_string();
    store::log(LegionLogLevel::Warn, "计划任务", &detail);
    Ok(LegionResult::fail(detail))
}

#[tauri::command]
pub fn legion_tasks_unregister() -> Result<LegionResult, String> {
    let detail = "未删除任何计划任务：本版不管理任务；无需为本版注册任务。".to_string();
    Ok(LegionResult::fail(detail))
}
