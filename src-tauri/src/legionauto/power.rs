//! 电源模式的真实读数。
//!
//! 解析顺序（实测决定，见下方注释）：
//! 1. `HKLM\SOFTWARE\WOW6432Node\Lenovo\LegionZone\config\CurSmartMode`
//!    —— 本机实测 `CurSmartMode=3`（野兽模式），这是用户看到的「野兽模式」来源。
//! 2. `HKLM\SYSTEM\CurrentControlSet\Control\Power\User\PowerSchemes` 的
//!    `ActiveOverlayAcPowerScheme` / `ActiveOverlayDcPowerScheme`
//!    —— 本机实测两者都是全 0 GUID（Windows 认为是「平衡」），与厂商设置
//!    不一致，所以只作为厂商值缺失时的回退，并在 detail 里如实写明。
//! 3. 都读不到 → `None`，UI 显示「未知」，不猜。

use super::types::PowerMode;
use super::win;

pub const KEY_POWER: &str = "SYSTEM\\CurrentControlSet\\Control\\Power\\User\\PowerSchemes";
pub const KEY_LEGIONZONE: &str = "SOFTWARE\\WOW6432Node\\Lenovo\\LegionZone\\config";

/// Windows「最佳性能」叠加层 GUID。
pub const GUID_PERFORMANCE: &str = "961cc777-2547-4f9d-8174-7d86181b8a7a";
/// Windows「最佳能效」叠加层 GUID。
pub const GUID_EFFICIENCY: &str = "ded574b5-45a0-4f42-8737-46345c09c238";
pub const GUID_ZERO: &str = "00000000-0000-0000-0000-000000000000";

#[derive(Debug, Clone)]
pub struct ModeReading {
    pub mode: Option<PowerMode>,
    pub raw: Option<i64>,
    /// 读数来源，直接显示在 UI：`lenovo-registry` / `windows-overlay` / `unknown`。
    pub source: &'static str,
    pub detail: String,
}

pub fn mode_label(mode: PowerMode) -> &'static str {
    match mode {
        PowerMode::Quiet => "安静模式",
        PowerMode::Balanced => "均衡模式",
        PowerMode::Performance => "野兽模式",
    }
}

/// 厂商 WMI 的 SMART_FAN_MODE 编号：1 安静 / 2 均衡 / 3 野兽。
pub fn raw_of(mode: PowerMode) -> i64 {
    match mode {
        PowerMode::Quiet => 1,
        PowerMode::Balanced => 2,
        PowerMode::Performance => 3,
    }
}

pub fn mode_from_raw(raw: u32) -> Option<PowerMode> {
    match raw {
        1 => Some(PowerMode::Quiet),
        2 => Some(PowerMode::Balanced),
        3 => Some(PowerMode::Performance),
        _ => None,
    }
}

pub fn mode_from_overlay(guid: &str) -> Option<PowerMode> {
    match guid.trim().to_ascii_lowercase().as_str() {
        GUID_PERFORMANCE => Some(PowerMode::Performance),
        GUID_EFFICIENCY => Some(PowerMode::Quiet),
        GUID_ZERO => Some(PowerMode::Balanced),
        _ => None,
    }
}

/// 读当前模式；`ac` 用于在两种叠加层键之间选择（未知时按 AC 处理）。
pub fn read_mode(ac: Option<bool>) -> ModeReading {
    let overlay_key = if ac.unwrap_or(true) {
        "ActiveOverlayAcPowerScheme"
    } else {
        "ActiveOverlayDcPowerScheme"
    };
    let overlay = win::reg_string(KEY_POWER, overlay_key);
    let overlay_desc = match &overlay {
        Some(guid) => format!(
            "{overlay_key}={guid}（{}）",
            mode_from_overlay(guid)
                .map(mode_label)
                .unwrap_or("Windows 未识别")
        ),
        None => format!("{overlay_key} 读取失败"),
    };

    if let Some(raw) = win::reg_dword(KEY_LEGIONZONE, "CurSmartMode") {
        let mode = mode_from_raw(raw);
        return ModeReading {
            mode,
            raw: mode.map(raw_of),
            source: "lenovo-registry",
            detail: format!(
                "Lenovo Legion Zone CurSmartMode={raw}（{}）；{overlay_desc}",
                mode.map(mode_label).unwrap_or("未知编号")
            ),
        };
    }

    if let Some(guid) = overlay {
        let mode = mode_from_overlay(&guid);
        return ModeReading {
            mode,
            raw: mode.map(raw_of),
            source: "windows-overlay",
            detail: overlay_desc,
        };
    }

    ModeReading {
        mode: None,
        raw: None,
        source: "unknown",
        detail: "无法读取电源模式：厂商注册表与 Windows 叠加层都不可读".to_string(),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn raw_maps_to_modes() {
        assert_eq!(mode_from_raw(1), Some(PowerMode::Quiet));
        assert_eq!(mode_from_raw(2), Some(PowerMode::Balanced));
        assert_eq!(mode_from_raw(3), Some(PowerMode::Performance));
        assert_eq!(mode_from_raw(9), None);
    }

    #[test]
    fn overlay_guids_map_to_modes() {
        assert_eq!(
            mode_from_overlay("961CC777-2547-4F9D-8174-7D86181B8A7A"),
            Some(PowerMode::Performance)
        );
        assert_eq!(
            mode_from_overlay("ded574b5-45a0-4f42-8737-46345c09c238"),
            Some(PowerMode::Quiet)
        );
        assert_eq!(
            mode_from_overlay(GUID_ZERO),
            Some(PowerMode::Balanced)
        );
        assert_eq!(mode_from_overlay("00000000-0000-0000-0000-00000000ffff"), None);
    }

    #[test]
    fn raw_of_roundtrips() {
        for mode in [
            PowerMode::Quiet,
            PowerMode::Balanced,
            PowerMode::Performance,
        ] {
            assert_eq!(mode_from_raw(raw_of(mode) as u32), Some(mode));
        }
    }

    #[test]
    fn read_mode_returns_consistent_shape() {
        let reading = read_mode(Some(true));
        // 本机应是厂商注册表来源；即使没有装机也必须是三种已知来源之一。
        assert!(
            ["lenovo-registry", "windows-overlay", "unknown"].contains(&reading.source),
            "unexpected source: {}",
            reading.source
        );
        assert!(!reading.detail.is_empty());
        if let Some(mode) = reading.mode {
            assert_eq!(reading.raw, Some(raw_of(mode)));
        }
    }

    /// 本机探针（机器相关，不进默认测试）：
    /// `cargo test probe_machine_reading -- --ignored --nocapture`
    #[test]
    #[ignore = "机器相关读数，手动运行以核对电源模式/电池真实值"]
    fn probe_machine_reading() {
        let (ac, battery) = win::power_status();
        let reading = read_mode(ac);
        println!(
            "ac={ac:?} battery={battery:?} mode={:?} raw={:?} source={} detail={}",
            reading.mode, reading.raw, reading.source, reading.detail
        );
    }
}
