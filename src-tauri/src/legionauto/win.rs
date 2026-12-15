//! Windows 原生读数：电池/电源、提权状态、前台窗口、注册表、时间与子进程。
//!
//! 只用 windows-sys 直接调 Win32（不启动 PowerShell / WMI 查询进程），
//! 采样线程每 pollMs 调一次也不会造成明显开销。所有函数都允许失败：
//! 读不到就返回 None，由上层如实展示「不可用」，不猜值。

use std::ffi::c_void;
use std::time::{SystemTime, UNIX_EPOCH};

use windows_sys::Win32::Foundation::{CloseHandle, ERROR_SUCCESS, HWND, SYSTEMTIME};
use windows_sys::Win32::System::Power::{GetSystemPowerStatus, SYSTEM_POWER_STATUS};
use windows_sys::Win32::System::SystemInformation::GetLocalTime;
use windows_sys::Win32::System::Registry::{
    HKEY_LOCAL_MACHINE, RRF_RT_DWORD, RRF_RT_REG_SZ, RegGetValueW,
};
use windows_sys::Win32::System::Threading::{
    OpenProcess, PROCESS_NAME_WIN32, PROCESS_QUERY_LIMITED_INFORMATION,
    QueryFullProcessImageNameW,
};
use windows_sys::Win32::UI::Shell::IsUserAnAdmin;
use windows_sys::Win32::UI::WindowsAndMessaging::{
    GetForegroundWindow, GetWindowTextW, GetWindowThreadProcessId,
};

pub fn wide(value: &str) -> Vec<u16> {
    value.encode_utf16().chain(std::iter::once(0)).collect()
}

fn trim_nul(buf: &[u16]) -> String {
    let end = buf.iter().position(|ch| *ch == 0).unwrap_or(buf.len());
    String::from_utf16_lossy(&buf[..end])
}

/// `GetSystemPowerStatus` → (AC 是否接入, 电量百分比)。
/// 两者都可能未知（桌面机 / 驱动不报），未知时返回 None。
pub fn power_status() -> (Option<bool>, Option<u8>) {
    let mut status: SYSTEM_POWER_STATUS = unsafe { std::mem::zeroed() };
    let ok = unsafe { GetSystemPowerStatus(&mut status) };
    if ok == 0 {
        return (None, None);
    }
    let ac = match status.ACLineStatus {
        0 => Some(false),
        1 => Some(true),
        _ => None,
    };
    let battery = if status.BatteryLifePercent == 255 {
        None
    } else {
        Some(status.BatteryLifePercent)
    };
    (ac, battery)
}

/// 当前进程是否以管理员身份运行（厂商 WMI 读写的前提）。
pub fn is_elevated() -> bool {
    unsafe { IsUserAnAdmin() != 0 }
}

/// 前台窗口所属进程的可执行文件名与窗口标题。
pub fn foreground() -> (String, String) {
    unsafe {
        let hwnd: HWND = GetForegroundWindow();
        if hwnd.is_null() {
            return (String::new(), String::new());
        }
        let mut title_buf = [0u16; 512];
        let title_len = GetWindowTextW(hwnd, title_buf.as_mut_ptr(), title_buf.len() as i32);
        let title = if title_len > 0 {
            trim_nul(&title_buf)
        } else {
            String::new()
        };

        let mut pid = 0u32;
        GetWindowThreadProcessId(hwnd, &mut pid);
        if pid == 0 {
            return (String::new(), title);
        }
        let handle = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, 0, pid);
        if handle.is_null() {
            return (String::new(), title);
        }
        let mut path_buf = [0u16; 1024];
        let mut size = path_buf.len() as u32;
        let ok = QueryFullProcessImageNameW(handle, PROCESS_NAME_WIN32, path_buf.as_mut_ptr(), &mut size);
        CloseHandle(handle);
        if ok == 0 {
            return (String::new(), title);
        }
        let path = trim_nul(&path_buf);
        let proc = path
            .rsplit(['\\', '/'])
            .next()
            .unwrap_or("")
            .to_string();
        (proc, title)
    }
}

/// 读取 HKLM 下的 REG_SZ 值。
pub fn reg_string(subkey: &str, value: &str) -> Option<String> {
    let sub = wide(subkey);
    let name = wide(value);
    let mut buf = [0u16; 1024];
    let mut size = (buf.len() * 2) as u32;
    let rc = unsafe {
        RegGetValueW(
            HKEY_LOCAL_MACHINE,
            sub.as_ptr(),
            name.as_ptr(),
            RRF_RT_REG_SZ,
            std::ptr::null_mut(),
            buf.as_mut_ptr() as *mut c_void,
            &mut size,
        )
    };
    if rc != ERROR_SUCCESS {
        return None;
    }
    let chars = (size as usize / 2).saturating_sub(1).min(buf.len());
    Some(String::from_utf16_lossy(&buf[..chars]))
}

/// 读取 HKLM 下的 REG_DWORD 值。
pub fn reg_dword(subkey: &str, value: &str) -> Option<u32> {
    let sub = wide(subkey);
    let name = wide(value);
    let mut data: u32 = 0;
    let mut size = std::mem::size_of::<u32>() as u32;
    let rc = unsafe {
        RegGetValueW(
            HKEY_LOCAL_MACHINE,
            sub.as_ptr(),
            name.as_ptr(),
            RRF_RT_DWORD,
            std::ptr::null_mut(),
            &mut data as *mut u32 as *mut c_void,
            &mut size,
        )
    };
    if rc != ERROR_SUCCESS {
        return None;
    }
    Some(data)
}

pub fn now_unix() -> i64 {
    match SystemTime::now().duration_since(UNIX_EPOCH) {
        Ok(delta) => delta.as_secs() as i64,
        Err(_) => 0,
    }
}

pub fn now_millis() -> i64 {
    match SystemTime::now().duration_since(UNIX_EPOCH) {
        Ok(delta) => delta.as_millis() as i64,
        Err(_) => 0,
    }
}

/// UTC ISO-8601（`YYYY-MM-DDTHH:MM:SSZ`）：前端 `new Date()` 能直接解析，
/// 且同一时区内字符串序即为时间序（历史过滤与排序都靠它）。
pub fn iso_utc(secs: i64) -> String {
    let days = secs.div_euclid(86_400);
    let rem = secs.rem_euclid(86_400);
    let (year, month, day) = civil_from_days(days);
    format!(
        "{year:04}-{month:02}-{day:02}T{:02}:{:02}:{:02}Z",
        rem / 3600,
        (rem % 3600) / 60,
        rem % 60
    )
}

pub fn iso_now() -> String {
    iso_utc(now_unix())
}

/// Howard Hinnant 的 days_from_civil：公历年月日 → Unix 天数。
fn days_from_civil(year: i64, month: u32, day: u32) -> i64 {
    let year = if month <= 2 { year - 1 } else { year };
    let era = if year >= 0 { year } else { year - 399 } / 400;
    let yoe = year - era * 400;
    let mp = if month > 2 { month as i64 - 3 } else { month as i64 + 9 };
    let doy = (153 * mp + 2) / 5 + day as i64 - 1;
    let doe = yoe * 365 + yoe / 4 - yoe / 100 + doy;
    era * 146_097 + doe - 719_468
}

/// 本机当前时区相对 UTC 的偏移（秒）。用 `GetLocalTime` 与当前 Unix 秒相减得到，
/// 不新增 windows-sys feature（该 API 已在已启用的 SystemInformation 里）。
pub fn local_utc_offset_secs() -> i64 {
    let mut local: SYSTEMTIME = unsafe { std::mem::zeroed() };
    unsafe { GetLocalTime(&mut local) };
    let local_as_utc = days_from_civil(local.wYear as i64, local.wMonth as u32, local.wDay as u32)
        * 86_400
        + local.wHour as i64 * 3_600
        + local.wMinute as i64 * 60
        + local.wSecond as i64;
    local_as_utc - now_unix()
}

/// 解析本模块写出的 UTC ISO（`YYYY-MM-DDTHH:MM:SS[.mmm]Z`）→ Unix 秒。
pub fn iso_to_unix(iso: &str) -> Option<i64> {
    let iso = iso.trim();
    let (date, rest) = iso.split_once('T')?;
    let mut date_parts = date.split('-');
    let year: i64 = date_parts.next()?.parse().ok()?;
    let month: u32 = date_parts.next()?.parse().ok()?;
    let day: u32 = date_parts.next()?.parse().ok()?;
    if date_parts.next().is_some() || !(1..=12).contains(&month) || !(1..=31).contains(&day) {
        return None;
    }
    let clock = rest.trim_end_matches('Z');
    let clock = clock.split('.').next()?;
    let mut clock_parts = clock.split(':');
    let hour: i64 = clock_parts.next()?.parse().ok()?;
    let minute: i64 = clock_parts.next()?.parse().ok()?;
    let second: i64 = clock_parts.next().unwrap_or("0").parse().ok()?;
    Some(days_from_civil(year, month, day) * 86_400 + hour * 3_600 + minute * 60 + second)
}

/// 事件时间戳 → 本地日 `YYYY-MM-DD`（与前端 `dayKeyOf` 一致）。
pub fn local_day_key(iso: &str) -> Option<String> {
    let secs = iso_to_unix(iso)? + local_utc_offset_secs();
    let days = secs.div_euclid(86_400);
    let (year, month, day) = civil_from_days(days);
    Some(format!("{year:04}-{month:02}-{day:02}"))
}

/// Howard Hinnant 的 civil_from_days：把 Unix 天数还原成公历年月日。
fn civil_from_days(days: i64) -> (i64, u32, u32) {
    let z = days + 719_468;
    let era = z.div_euclid(146_097);
    let doe = z.rem_euclid(146_097);
    let yoe = (doe - doe / 1460 + doe / 36_524 - doe / 146_096) / 365;
    let year = yoe + era * 400;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let day = (doy - (153 * mp + 2) / 5 + 1) as u32;
    let month = if mp < 10 { mp + 3 } else { mp - 9 } as u32;
    (if month <= 2 { year + 1 } else { year }, month, day)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn iso_utc_formats_known_timestamps() {
        assert_eq!(iso_utc(0), "1970-01-01T00:00:00Z");
        // 2026-12-13T02:34:56Z（用 [DateTimeOffset]::Parse(...).ToUnixTimeSeconds() 核对）
        assert_eq!(iso_utc(1_797_129_296), "2026-12-13T02:34:56Z");
        // 2025-12-13T01:08:16Z
        assert_eq!(iso_utc(1_765_588_096), "2025-12-13T01:08:16Z");
    }

    #[test]
    fn wide_is_nul_terminated() {
        let buf = wide("abc");
        assert_eq!(buf, vec![97, 98, 99, 0]);
    }

    #[test]
    fn power_status_reads_this_machine() {
        // 本机是笔记本：至少电量应可读；读不到也只允许是 None，不允许 panic。
        let (ac, battery) = power_status();
        assert!(ac.is_some() || battery.is_none());
        if let Some(percent) = battery {
            assert!(percent <= 100);
        }
    }
}
