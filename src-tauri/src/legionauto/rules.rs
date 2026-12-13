//! 规则命中与执行。
//!
//! 真实可执行的动作：`run`（外部命令，静默启动）。
//! 不可执行的：`power-mode` / `kbd-light` —— 需要管理员权限的厂商 WMI 或
//! KbdLightService，本应用未实现（见 `power` 模块注释与 capabilities），
//! 命中时如实记一条 warn 日志说明「未执行」，绝不假装成功。

use super::store;
use super::types::*;
use super::win;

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
    let rules_now = match store::lock() {
        Ok(st) => st.rules.clone(),
        Err(err) => {
            eprintln!("[legionauto] {err}");
            return;
        }
    };
    let matching: Vec<LegionRule> = rules_now
        .into_iter()
        .filter(|rule| rule.enabled && rule.trigger == trigger)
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
        let (ok, details) = execute(&rule.actions);
        record_hit(&rule.id);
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

pub fn record_hit(id: &str) {
    let Ok(mut st) = store::lock() else {
        return;
    };
    if let Some(rule) = st.rules.iter_mut().find(|rule| rule.id == id) {
        rule.last_hit_at = Some(win::iso_now());
        let _ = store::save_rules(&st);
    }
}

/// 执行动作列表，返回 (是否全部成功, 每步说明)。
pub fn execute(actions: &[LegionAction]) -> (bool, Vec<String>) {
    let mut ok = true;
    let mut details: Vec<String> = Vec::new();
    for action in actions {
        match action {
            LegionAction::Run {
                command,
                args,
                wait,
            } => {
                let parts: Vec<&str> = args.split_whitespace().collect();
                match win::run_command(command, &parts, *wait) {
                    Some((0, _)) => details.push(format!("已启动 {command}")),
                    Some((code, text)) => {
                        ok = false;
                        details.push(format!("启动 {command} 失败（退出码 {code}）：{text}"));
                    }
                    None => {
                        ok = false;
                        details.push(format!("无法调用 {command}"));
                    }
                }
            }
            LegionAction::PowerMode { mode } => {
                ok = false;
                details.push(format!(
                    "切换{}未执行：需要管理员权限的厂商 WMI（LENOVO_GAMEZONE_DATA.SetSmartFanMode），本应用未接入",
                    super::power::mode_label(*mode)
                ));
            }
            LegionAction::KbdLight { on } => {
                ok = false;
                details.push(format!(
                    "键盘灯{}未执行：需要厂商 KbdLightService 驱动接口，本应用未接入",
                    if *on { "开启" } else { "关闭" }
                ));
            }
        }
    }
    (ok, details)
}

/// 手动执行某条规则（规则页的「立即运行」）。
pub fn run_now(id: &str) -> LegionResult {
    let rule = match store::lock() {
        Ok(st) => st.rules.iter().find(|rule| rule.id == id).cloned(),
        Err(err) => return LegionResult::fail(err),
    };
    let Some(rule) = rule else {
        return LegionResult::fail("规则不存在（可能已被删除）");
    };
    if !rule.enabled {
        return LegionResult::fail(format!("规则「{}」已禁用，未执行", rule.name));
    }
    let (ok, details) = execute(&rule.actions);
    record_hit(&rule.id);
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
    fn unimplemented_actions_fail_honestly() {
        let (ok, details) = execute(&[LegionAction::PowerMode {
            mode: PowerMode::Quiet,
        }]);
        assert!(!ok);
        assert!(details[0].contains("未执行"), "{:?}", details);
    }

    #[test]
    fn empty_action_list_is_not_success_noise() {
        let (ok, details) = execute(&[]);
        assert!(ok);
        assert!(details.is_empty());
    }
}
