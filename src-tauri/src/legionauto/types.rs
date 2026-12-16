//! LegionAuto 后端的数据契约。
//!
//! 字段与前端 `src/apps/legion/types.ts` 一一对应：结构体统一
//! `#[serde(rename_all = "camelCase")]`，枚举按前端字面量（`power-mode` /
//! `AC` / `switch` 等）序列化。改这里必须同步改 types.ts，否则前端拿到
//! 的字段名会对不上（Tauri 不会校验）。

use serde::{Deserialize, Serialize};

/// 性能模式：quiet=安静、balanced=均衡、performance=野兽。
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum PowerMode {
    Quiet,
    Balanced,
    Performance,
}

/// 规则触发器（与前端 TRIGGER_OPTIONS 同名）。
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "kebab-case")]
pub enum TriggerId {
    SessionLock,
    SessionUnlock,
    Logon,
    AcConnect,
    AcDisconnect,
    Manual,
}

/// 规则动作。`tag = "type"` 让 JSON 形状与前端一致：
/// `{"type":"power-mode","mode":"quiet"}` / `{"type":"run",...}` /
/// `{"type":"kbd-light","on":true}`。
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(tag = "type", rename_all = "kebab-case")]
pub enum LegionAction {
    PowerMode { mode: PowerMode },
    Run {
        command: String,
        #[serde(default)]
        args: String,
        #[serde(default)]
        wait: bool,
    },
    KbdLight { on: bool },
    LockQuiet,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LegionRule {
    pub id: String,
    pub name: String,
    pub enabled: bool,
    pub trigger: TriggerId,
    pub exclusive: bool,
    pub run_on_startup: bool,
    pub note: String,
    pub actions: Vec<LegionAction>,
    pub last_hit_at: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LegionSettings {
    pub autostart_tray: bool,
    pub poll_ms: i64,
    pub sampler_enabled: bool,
    pub history_retention_days: u64,
    pub log_lines: u32,
    pub kbd_light_on: bool,
    pub kbd_light_brightness: u32,
}

impl Default for LegionSettings {
    fn default() -> Self {
        Self {
            autostart_tray: false,
            poll_ms: 5000,
            sampler_enabled: true,
            history_retention_days: 180,
            log_lines: 400,
            kbd_light_on: false,
            kbd_light_brightness: 3,
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LegionKeyboardLight {
    pub on: bool,
    pub brightness: u32,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LegionTaskState {
    pub name: String,
    pub label: String,
    pub exists: bool,
}

/// 设备/环境能力。做不到的能力在这里报 false，前端据此禁用按钮并显示原因，
/// 不伪造成功（例如切换厂商风扇模式需要管理员权限的 WMI）。
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LegionCapabilities {
    /// 切换性能模式（需管理员权限调用 LENOVO_GAMEZONE_DATA.SetSmartFanMode）。
    pub power_mode_set: bool,
    /// 键盘灯控制（需厂商 KbdLightService）。
    pub kbd_light: bool,
    /// 风扇/温度读数（需厂商 WMI 权限）。
    pub fans: bool,
    /// 锁屏/解锁触发器（需 WTS 会话通知，当前未接线）。
    pub session_triggers: bool,
    /// 计划任务注册（schtasks，当前用户级）。
    pub scheduled_tasks: bool,
    /// 厂商 WMI 是否可读（当前进程权限）。
    pub wmi: bool,
    /// 能力受限时的说明（直接显示在 UI）。
    pub notes: Vec<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LegionStatus {
    pub ac_online: Option<bool>,
    pub power_mode: Option<PowerMode>,
    pub power_mode_raw: Option<i64>,
    /// 模式读数的来源：`lenovo-registry` / `windows-overlay` / `unknown`。
    pub power_mode_source: String,
    /// 模式读数的原始明细（注册表键值与厂商值），用于页面展示与排障。
    pub power_mode_detail: String,
    pub paused: bool,
    pub elevated: bool,
    pub sampler_running: bool,
    pub kbd_light: LegionKeyboardLight,
    pub battery_percent: Option<u8>,
    pub fan1: Option<i64>,
    pub fan2: Option<i64>,
    pub thermal_raw: Option<i64>,
    pub smart_fan_raw: Option<i64>,
    pub foreground_proc: String,
    pub foreground_title: String,
    pub tasks: Vec<LegionTaskState>,
    pub capabilities: LegionCapabilities,
    pub version: String,
    pub data_dir: String,
    pub checked_at: String,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum LegionEventKind {
    Switch,
    Stop,
    Start,
}

/// 事件里的电源归属：`AC` / `BAT`（前端是字面量联合）。
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "UPPERCASE")]
pub enum PowerTag {
    Ac,
    Bat,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LegionEventRecord {
    pub id: String,
    /// UTC ISO（`2026-12-13T02:34:00Z`）；前端按本地时区归类到某一天。
    pub at: String,
    pub kind: LegionEventKind,
    pub from: Option<String>,
    pub to: String,
    pub power: Option<PowerTag>,
    pub battery: Option<i64>,
    pub fan1: Option<i64>,
    pub fan2: Option<i64>,
    pub thermal_raw: Option<i64>,
    pub smart_fan_raw: Option<i64>,
    pub proc: String,
    pub title: String,
    /// 归因：启动采样 / 外部变更 / 规则名 / 手动。
    pub source: String,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum LegionLogLevel {
    Info,
    Warn,
    Error,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LegionLogLine {
    pub id: String,
    pub at: String,
    pub level: LegionLogLevel,
    pub scope: String,
    pub message: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LegionResult {
    pub ok: bool,
    pub detail: String,
}

impl LegionResult {
    pub fn ok(detail: impl Into<String>) -> Self {
        Self {
            ok: true,
            detail: detail.into(),
        }
    }

    pub fn fail(detail: impl Into<String>) -> Self {
        Self {
            ok: false,
            detail: detail.into(),
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn rule_roundtrip_uses_camel_case_and_kebab_actions() {
        let rule = LegionRule {
            id: "r1".into(),
            name: "接入电源切野兽".into(),
            enabled: true,
            trigger: TriggerId::AcConnect,
            exclusive: false,
            run_on_startup: false,
            note: String::new(),
            actions: vec![
                LegionAction::PowerMode {
                    mode: PowerMode::Performance,
                },
                LegionAction::KbdLight { on: true },
            ],
            last_hit_at: None,
        };
        let json = serde_json::to_string(&rule).unwrap();
        assert!(json.contains("\"lastHitAt\":null"), "{json}");
        assert!(json.contains("\"runOnStartup\":false"), "{json}");
        assert!(json.contains("\"trigger\":\"ac-connect\""), "{json}");
        assert!(json.contains("\"type\":\"power-mode\""), "{json}");
        assert!(json.contains("\"type\":\"kbd-light\""), "{json}");
        let back: LegionRule = serde_json::from_str(&json).unwrap();
        assert_eq!(back.actions, rule.actions);
    }

    #[test]
    fn event_power_tag_serializes_as_ac_bat() {
        let json = serde_json::to_string(&PowerTag::Ac).unwrap();
        assert_eq!(json, "\"AC\"");
        let json = serde_json::to_string(&PowerTag::Bat).unwrap();
        assert_eq!(json, "\"BAT\"");
    }

    #[test]
    fn settings_defaults_are_sane() {
        let settings = LegionSettings::default();
        assert_eq!(settings.poll_ms, 5000);
        assert!(settings.sampler_enabled);
        assert_eq!(settings.kbd_light_brightness, 3);
    }
}
