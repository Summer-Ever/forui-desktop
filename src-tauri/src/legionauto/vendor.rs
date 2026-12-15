//! Use the installed Lenovo WMI provider only for explicit mode changes and one capability probe.
use super::{power, types::PowerMode, win};
use std::{os::windows::process::CommandExt, process::{Command, Stdio}, sync::Mutex, time::{Duration, Instant}};

const SCRIPT: &str = r#"
$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [Text.UTF8Encoding]::new()
try {
    $device = Get-CimInstance -Namespace root/wmi -ClassName LENOVO_GAMEZONE_DATA -OperationTimeoutSec 3 | Select-Object -First 1
    if (!$device) { throw 'No Lenovo WMI instance' }
    $target = [uint32]__MODE__
    if ($target -ne 0) {
        $result = Invoke-CimMethod -InputObject $device -MethodName SetSmartFanMode -Arguments @{ Data = $target } -OperationTimeoutSec 3
        if ($result.ReturnValue -is [bool] -and !$result.ReturnValue) { throw 'SetSmartFanMode rejected' }
    }
    for ($i = 0; $i -lt 5; $i++) {
        $mode = (Invoke-CimMethod -InputObject $device -MethodName GetSmartFanMode -OperationTimeoutSec 3).Data
        if ($null -ne $mode -and ($target -eq 0 -or $mode -eq $target)) { [Console]::WriteLine($mode); exit 0 }
        Start-Sleep -Milliseconds 150
    }
    throw ('GetSmartFanMode mismatch: ' + $mode)
} catch { [Console]::WriteLine($_.Exception.Message); exit 1 }
"#;

pub fn available() -> bool {
    static PROBE: Mutex<Option<(bool, Instant)>> = Mutex::new(None);
    const RETRY_AFTER: Duration = Duration::from_secs(30);

    if !win::is_elevated() {
        return false;
    }
    if let Ok(probe) = PROBE.lock() {
        if let Some((value, checked_at)) = *probe {
            if checked_at.elapsed() < RETRY_AFTER {
                return value;
            }
        }
    }
    let value = run(None).is_ok();
    if let Ok(mut probe) = PROBE.lock() {
        *probe = Some((value, Instant::now()));
    }
    value
}

/// 模式切换的最小触发间隔：间隔内的重复命中直接拒绝，不再 spawn powershell 跑 WMI。
pub const MIN_SWITCH_INTERVAL: Duration = Duration::from_secs(10);
static LAST_SWITCH: Mutex<Option<Instant>> = Mutex::new(None);

pub fn set_mode(mode: PowerMode) -> Result<String, String> {
    static WRITE: Mutex<()> = Mutex::new(());
    if !win::is_elevated() {
        return Err("权限不足，切换联想性能模式需要以管理员身份运行 Tenon".into());
    }
    let _guard = WRITE.lock().map_err(|_| "模式切换线程异常")?;
    // 能力探测复用 available() 的 30 秒缓存：缓存有效期内不会重复起 powershell 探测。
    if !available() {
        return Err("联想 WMI 能力探测未通过，未切换模式".into());
    }
    if let Ok(last) = LAST_SWITCH.lock() {
        if let Some(at) = *last {
            if at.elapsed() < MIN_SWITCH_INTERVAL {
                return Err(format!(
                    "距上次模式切换不足 {} 秒，已忽略本次切换",
                    MIN_SWITCH_INTERVAL.as_secs()
                ));
            }
        }
    }
    run(Some(mode))?;
    if let Ok(mut last) = LAST_SWITCH.lock() {
        *last = Some(Instant::now());
    }
    Ok(format!("已读回{}", power::mode_label(mode)))
}

fn verify(text: &str, target: Option<PowerMode>) -> Result<PowerMode, String> {
    let actual = text.trim().parse::<u32>().ok().and_then(power::mode_from_raw)
        .ok_or_else(|| format!("无法识别联想模式读数：{text}"))?;
    if target.is_some_and(|wanted| actual != wanted) {
        return Err(format!("模式未切换，读回{}", power::mode_label(actual)));
    }
    Ok(actual)
}

fn run(target: Option<PowerMode>) -> Result<PowerMode, String> {
    let script = SCRIPT.replace("__MODE__", &target.map(power::raw_of).unwrap_or(0).to_string());
    let exe = powershell_path()?;
    let mut child = Command::new(exe)
        .args(["-NoProfile", "-NonInteractive", "-Command", &script])
        .creation_flags(0x0800_0000)
        .stdin(Stdio::null()).stdout(Stdio::piped()).stderr(Stdio::null())
        .spawn().map_err(|err| format!("无法启动联想 WMI 调用：{err}"))?;
    let start = Instant::now();
    loop {
        match child.try_wait() {
            Ok(Some(_)) => break,
            Ok(None) if start.elapsed() < Duration::from_secs(10) => std::thread::sleep(Duration::from_millis(40)),
            result => {
                let _ = child.kill();
                let _ = child.wait();
                return Err(result.err().map(|e| e.to_string()).unwrap_or_else(|| "联想 WMI 调用超时，未确认实际模式".into()));
            }
        }
    }
    let out = child.wait_with_output().map_err(|err| err.to_string())?;
    let text = String::from_utf8_lossy(&out.stdout);
    if !out.status.success() { return Err(format!("联想 WMI 调用失败：{}", text.trim())); }
    verify(&text, target)
}

/// 直接向 kernel32 查询系统目录，不读取可被用户环境覆盖的 SystemRoot；
/// 固定拼到系统自带的 Windows PowerShell 5.1，避免误跑 PATH 上的同名程序。
fn powershell_path() -> Result<std::path::PathBuf, String> {
    use windows_sys::Win32::System::SystemInformation::GetSystemDirectoryW;
    let needed = unsafe { GetSystemDirectoryW(std::ptr::null_mut(), 0) };
    if needed == 0 {
        return Err(format!(
            "无法获取系统目录：{}",
            std::io::Error::last_os_error()
        ));
    }
    let mut buffer = vec![0u16; needed as usize];
    let written = unsafe { GetSystemDirectoryW(buffer.as_mut_ptr(), buffer.len() as u32) };
    if written == 0 || written as usize >= buffer.len() {
        return Err(format!(
            "无法获取系统目录：{}",
            std::io::Error::last_os_error()
        ));
    }
    Ok(std::path::PathBuf::from(String::from_utf16_lossy(
        &buffer[..written as usize],
    ))
    .join(r"WindowsPowerShell\v1.0\powershell.exe"))
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn powershell_path_uses_system_directory_and_exists() {
        let exe = powershell_path().unwrap();
        assert!(exe.is_absolute());
        assert!(exe.to_string_lossy().to_lowercase().ends_with(r"\windowspowershell\v1.0\powershell.exe"));
        assert!(exe.is_file(), "missing {}", exe.display());
    }
    #[test]
    fn require_exact_mode_readback() {
        assert_eq!(verify("3\r\n", Some(PowerMode::Performance)), Ok(PowerMode::Performance));
        assert!(verify("1", Some(PowerMode::Performance)).is_err());
        assert!(verify("", None).is_err());
        assert!(verify("unexpected", None).is_err());
    }
}
