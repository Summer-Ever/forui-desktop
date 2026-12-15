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
    static PROBE: Mutex<Option<Instant>> = Mutex::new(None);
    const RETRY_AFTER: Duration = Duration::from_secs(30);

    if !win::is_elevated() {
        return false;
    }
    // 只缓存「探测通过」。探测失败不写缓存：一次瞬时失败若被缓存 30 秒，
    // 会把之后 30 秒内所有切换一起拒掉，用户看不到真实原因。
    if let Ok(probe) = PROBE.lock() {
        if let Some(checked_at) = *probe {
            if checked_at.elapsed() < RETRY_AFTER {
                return true;
            }
        }
    }
    let value = run(None).is_ok();
    if value {
        if let Ok(mut probe) = PROBE.lock() {
            *probe = Some(Instant::now());
        }
    }
    value
}

/// 同一目标模式的最小重复间隔：只拦「短时间内重复切到同一个模式」的连点。
/// 不同目标模式永远放行，规则触发（锁屏/解锁/启动）与用户手动切换互不压制。
pub const MIN_SWITCH_INTERVAL: Duration = Duration::from_secs(2);
static LAST_SWITCH: Mutex<Option<(PowerMode, Instant)>> = Mutex::new(None);

pub fn set_mode(mode: PowerMode) -> Result<String, String> {
    static WRITE: Mutex<()> = Mutex::new(());
    if !win::is_elevated() {
        return Err("权限不足，切换联想性能模式需要以管理员身份运行 Tenon".into());
    }
    let _guard = WRITE.lock().map_err(|_| "模式切换线程异常")?;
    if let Ok(last) = LAST_SWITCH.lock() {
        if let Some((last_mode, at)) = *last {
            if last_mode == mode && at.elapsed() < MIN_SWITCH_INTERVAL {
                return Err(format!(
                    "{} 秒内已切换到{}，已忽略本次重复切换",
                    MIN_SWITCH_INTERVAL.as_secs(),
                    power::mode_label(mode)
                ));
            }
        }
    }
    if !available() {
        // 探测未通过不再直接拒绝：照常尝试一次真实切换，让 WMI 的真实错误透传给用户。
        eprintln!("[forui] legionauto: 联想 WMI 能力探测未通过，仍尝试一次真实切换以透传实际错误");
    }
    run(Some(mode))?;
    if let Ok(mut last) = LAST_SWITCH.lock() {
        *last = Some((mode, Instant::now()));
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
        .stdin(Stdio::null()).stdout(Stdio::piped()).stderr(Stdio::piped())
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
    if !out.status.success() {
        // stdout 是脚本 catch 里写出的异常消息；stderr 是 powershell 自身的报错，两边都透传。
        let stdout = text.trim();
        let stderr = String::from_utf8_lossy(&out.stderr).trim().to_string();
        let detail = match (stdout.is_empty(), stderr.is_empty()) {
            (false, false) => format!("{stdout}；{stderr}"),
            (false, true) => stdout.to_string(),
            (true, false) => stderr,
            (true, true) => "无输出".to_string(),
        };
        return Err(format!("联想 WMI 调用失败：{detail}"));
    }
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
