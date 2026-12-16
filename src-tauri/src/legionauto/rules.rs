//! 规则命中与执行。
//!
use super::{store, vendor};
use super::types::*;
use super::win;
use std::sync::{LazyLock, Mutex};
use std::time::{Duration, Instant};
static RULE_LOCK: LazyLock<Mutex<()>> = LazyLock::new(|| Mutex::new(()));

pub fn trigger_label(trigger: TriggerId) -> &'static str {
    match trigger {
        TriggerId::SessionLock => "锁屏",
        TriggerId::SessionUnlock => "解锁",
        TriggerId::Logon => "登录",
        TriggerId::AcConnect => "接入电源",
        TriggerId::AcDisconnect => "断开电源",
        TriggerId::Manual => "手动",
    }
}

/// 触发所有匹配该触发器且已启用的规则；`exclusive` 规则命中后停止后续规则。
pub fn fire(trigger: TriggerId) {
    let _guard = match RULE_LOCK.lock() { Ok(guard) => guard, Err(_) => return };
    let rules_now = match store::load().and_then(|_| store::lock().map_err(|err| err.to_string())) {
        Ok(st) if st.paused => return,
        Ok(st) => st.rules.clone(),
        Err(err) => {
            eprintln!("[legionauto] {err}");
            return;
        }
    };
    let matching: Vec<LegionRule> = rules_now
        .into_iter()
        .filter(|rule| rule.enabled && (rule.trigger == trigger || (trigger == TriggerId::Logon && rule.run_on_startup)))
        .collect();
    if matching.is_empty() {
        store::log(
            LegionLogLevel::Info,
            "规则",
            &format!(
                "{}事件：没有已启用且匹配的规则",
                trigger_label(trigger)
            ),
        );
        return;
    }
    for rule in matching {
        let (ok, details) = execute_for(&rule.actions, trigger == TriggerId::SessionLock && !rule.run_on_startup);
        if ok && !rule.actions.is_empty() {
            record_hit(&rule.id);
        }
        let summary = if details.is_empty() {
            "规则没有动作".to_string()
        } else {
            details.join("；")
        };
        let level = if ok {
            LegionLogLevel::Info
        } else {
            LegionLogLevel::Warn
        };
        store::log(
            level,
            "规则",
            &format!(
                "命中「{}」（{}）：{}",
                rule.name,
                trigger_label(trigger),
                summary
            ),
        );
        if rule.exclusive {
            break;
        }
    }
}

/// 命中时间戳落盘的最小间隔：间隔内的重复命中只更新内存，不再重写 rules.json。
const HIT_WRITE_INTERVAL: Duration = Duration::from_secs(60);
static LAST_HIT_WRITE: LazyLock<Mutex<Option<Instant>>> = LazyLock::new(|| Mutex::new(None));

pub fn record_hit(id: &str) {
    let Ok(mut st) = store::lock() else {
        return;
    };
    let Some(rule) = st.rules.iter_mut().find(|rule| rule.id == id) else {
        return;
    };
    rule.last_hit_at = Some(win::iso_now());
    // 节流：60 秒内不重复落盘（内存里的 last_hit_at 始终是最新的，UI 读内存不受影响）。
    if let Ok(last) = LAST_HIT_WRITE.lock() {
        if last.is_some_and(|at| at.elapsed() < HIT_WRITE_INTERVAL) {
            return;
        }
    }
    // 内容比对：序列化结果与磁盘一致时也不写。
    if store::save_rules_if_changed(&st).is_ok() {
        if let Ok(mut last) = LAST_HIT_WRITE.lock() {
            *last = Some(Instant::now());
        }
    }
}

/// 执行动作列表，返回 (是否全部成功, 每步说明)。
pub fn execute(actions: &[LegionAction]) -> (bool, Vec<String>) {
    execute_for(actions, false)
}

// The session task owns both hardware changes and unconditional unlock recovery.
// Wait briefly for a fresh confirmation, never start another copy.
fn quiet_confirmation() -> Result<String, String> {
    let file = std::path::Path::new(r"C:\Program Files\TenonQuiet\locked.ok");
    let start = Instant::now();
    while start.elapsed() < Duration::from_secs(4) {
        if file.metadata().and_then(|m| m.modified()).ok()
            .and_then(|t| t.elapsed().ok()).is_some_and(|age| age < Duration::from_secs(8)) {
            return Ok("本机任务已确认锁屏节能和鼠标屏蔽".into());
        }
        std::thread::sleep(Duration::from_millis(150));
    }
    Err("未收到锁屏确认，请检查 TenonQuiet-Session 任务和电源方案".into())
}

fn execute_for(actions: &[LegionAction], session_lock: bool) -> (bool, Vec<String>) {
    if !session_lock && actions.contains(&LegionAction::LockQuiet) {
        return (false, vec!["锁屏节能规则仅允许锁屏时自动执行".into()]);
    }
    let mut ok = true;
    let mut details: Vec<String> = Vec::new();
    for action in actions {
        match action {
            LegionAction::LockQuiet => match quiet_confirmation() {
                Ok(message) => details.push(message),
                Err(err) => { ok = false; details.push(err); }
            },
            LegionAction::Run { .. } => {
                // 发布版以管理员身份运行。执行用户可写的规则命令会形成本地提权链，
                // 因此该动作只保留反序列化兼容性，永远不执行。
                ok = false;
                details.push("执行命令动作已停用：管理员模式下不能运行用户可写规则中的程序".into());
            }
            LegionAction::PowerMode { mode } => {
                match vendor::set_mode(*mode) {
                    Ok(readback) => details.push(format!("{}：{readback}", super::power::mode_label(*mode))),
                    Err(err) => { ok = false; details.push(format!("切换{}失败：{err}", super::power::mode_label(*mode))); }
                }
            }
            LegionAction::KbdLight { on } => {
                let level = store::lock().map(|st| st.settings.kbd_light_brightness).unwrap_or(3);
                match super::kbd::set(*on, level) {
                    Ok(message) => details.push(message),
                    Err(err) => { ok = false; details.push(format!("键盘灯控制失败：{err}")); }
                }
            }
        }
    }
    (ok && !actions.is_empty(), details)
}

/// 手动执行某条规则（规则页的「立即运行」）。
pub fn run_now(id: &str) -> LegionResult {
    // 同一规则的手动触发与自动触发串行，不能并发覆盖 WMI 模式。
    let _guard = match RULE_LOCK.lock() { Ok(guard) => guard, Err(err) => return LegionResult::fail(format!("规则执行锁已失效：{err}")) };
    let rule = match store::lock() {
        Ok(st) => st.rules.iter().find(|rule| rule.id == id && rule.enabled).cloned(),
        Err(err) => return LegionResult::fail(err),
    };
    let Some(rule) = rule else {
        return LegionResult::fail("规则不存在或已禁用，未执行");
    };
    let (ok, details) = execute(&rule.actions);
    if ok && !rule.actions.is_empty() { record_hit(&rule.id); }
    let detail = if details.is_empty() {
        "规则没有动作".to_string()
    } else {
        details.join("；")
    };
    store::log(
        if ok {
            LegionLogLevel::Info
        } else {
            LegionLogLevel::Warn
        },
        "规则",
        &format!("手动执行「{}」：{detail}", rule.name),
    );
    LegionResult { ok, detail }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn trigger_labels_are_chinese() {
        assert_eq!(trigger_label(TriggerId::AcConnect), "接入电源");
        assert_eq!(trigger_label(TriggerId::Manual), "手动");
    }

    #[test]
    fn empty_and_run_actions_cannot_be_successful() {
        assert!(!execute(&[]).0);
        assert!(!execute(&[LegionAction::LockQuiet]).0);
        let (ok, details) = execute(&[LegionAction::Run {
            command: "cmd.exe".into(),
            args: "/D /C exit 0".into(),
            wait: true,
        }]);
        assert!(!ok);
        assert!(details[0].contains("已停用"));
    }
}
