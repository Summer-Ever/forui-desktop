//! 从管理员实例启动“中等完整性”子进程。
//!
//! Tenon 可以常驻管理员模式，但用户可写的 cloudflared 及其配置不能继承
//! High 完整性。这里只接受当前桌面会话的 Medium 主令牌，创建进程前再读回
//! 完整性级别；拿不到或读回不是 Medium 时直接失败，绝不回退到管理员执行。

use std::ffi::c_void;
use std::fs::File;
use std::io::{self, Read};
use std::os::windows::io::{AsRawHandle, FromRawHandle, OwnedHandle, RawHandle};
use std::path::Path;
use std::ptr;

use windows_sys::Win32::Foundation::{
    GetLastError, HANDLE, HANDLE_FLAG_INHERIT, WAIT_OBJECT_0, WAIT_TIMEOUT,
};
use windows_sys::Win32::Security::{
    DuplicateTokenEx, GetSidSubAuthority, GetSidSubAuthorityCount, GetTokenInformation,
    SecurityImpersonation, TokenIntegrityLevel, TokenPrimary, TOKEN_ASSIGN_PRIMARY,
    TOKEN_DUPLICATE, TOKEN_MANDATORY_LABEL, TOKEN_QUERY,
};
use windows_sys::Win32::Storage::FileSystem::{
    CreateFileW, FILE_ATTRIBUTE_NORMAL, FILE_SHARE_READ, FILE_SHARE_WRITE, OPEN_EXISTING,
};
use windows_sys::Win32::System::Pipes::CreatePipe;
use windows_sys::Win32::System::Threading::{
    CreateProcessAsUserW, GetExitCodeProcess, OpenProcess, OpenProcessToken, ResumeThread,
    TerminateProcess, WaitForSingleObject, CREATE_SUSPENDED,
    PROCESS_CREATION_FLAGS, PROCESS_INFORMATION, STARTF_USESTDHANDLES, STARTF_USESHOWWINDOW,
    STARTUPINFOW, PROCESS_QUERY_LIMITED_INFORMATION,
};

const MEDIUM_INTEGRITY_RID: u32 = 0x2000;

pub struct LimitedChild {
    process: OwnedHandle,
    pid: u32,
}

impl LimitedChild {
    pub fn id(&self) -> u32 {
        self.pid
    }

    pub fn try_wait_code(&mut self) -> io::Result<Option<Option<i32>>> {
        let handle = self.process.as_raw_handle() as HANDLE;
        match unsafe { WaitForSingleObject(handle, 0) } {
            WAIT_OBJECT_0 => {
                let mut code = 0u32;
                if unsafe { GetExitCodeProcess(handle, &mut code) } == 0 {
                    return Err(io::Error::last_os_error());
                }
                Ok(Some(Some(code as i32)))
            }
            WAIT_TIMEOUT => Ok(None),
            _ => Err(io::Error::last_os_error()),
        }
    }

    pub fn wait_code(&mut self) -> io::Result<i32> {
        let handle = self.process.as_raw_handle() as HANDLE;
        if unsafe { WaitForSingleObject(handle, u32::MAX) } != WAIT_OBJECT_0 {
            return Err(io::Error::last_os_error());
        }
        let mut code = 0u32;
        if unsafe { GetExitCodeProcess(handle, &mut code) } == 0 {
            return Err(io::Error::last_os_error());
        }
        Ok(code as i32)
    }
}

pub struct LimitedSpawned {
    pub child: LimitedChild,
    pub stdout: File,
    pub stderr: File,
}

struct MediumToken(OwnedHandle);

impl MediumToken {
    fn current() -> Result<Self, String> {
        unsafe {
            // explorer.exe 是当前桌面会话的普通用户 shell。管理员进程不能把
            // TokenLinkedToken 直接交给 CreateProcessAsUserW（本机实测 1346），
            // 因此取它的 Medium 令牌，再复制成可分配进程的主令牌。
            let explorer = toolhelp_explorer()?;
            let explorer_token = open_token(explorer, TOKEN_QUERY | TOKEN_DUPLICATE)?;
            windows_sys::Win32::Foundation::CloseHandle(explorer);
            if token_integrity_rid(explorer_token.as_raw_handle() as HANDLE)?
                != MEDIUM_INTEGRITY_RID
            {
                return Err("当前桌面 shell 不是中等完整性，已拒绝启动".into());
            }
            let mut primary: HANDLE = ptr::null_mut();
            if DuplicateTokenEx(
                explorer_token.as_raw_handle() as HANDLE,
                TOKEN_ASSIGN_PRIMARY | TOKEN_DUPLICATE | TOKEN_QUERY,
                ptr::null(),
                SecurityImpersonation,
                TokenPrimary,
                &mut primary,
            ) == 0
            {
                return Err(format!(
                    "无法复制中等完整性主令牌：{}",
                    io::Error::last_os_error()
                ));
            }
            let primary = OwnedHandle::from_raw_handle(primary as RawHandle);
            if token_integrity_rid(primary.as_raw_handle() as HANDLE)? != MEDIUM_INTEGRITY_RID {
                return Err("复制后的令牌不是中等完整性，已拒绝启动".into());
            }
            Ok(Self(primary))
        }
    }

    fn raw(&self) -> HANDLE {
        self.0.as_raw_handle() as HANDLE
    }
}

unsafe fn open_token(process: HANDLE, access: u32) -> Result<OwnedHandle, String> {
    let mut token: HANDLE = ptr::null_mut();
    if unsafe { OpenProcessToken(process, access, &mut token) } == 0 {
        return Err(format!(
            "无法读取桌面 shell 令牌：{}",
            io::Error::last_os_error()
        ));
    }
    Ok(unsafe { OwnedHandle::from_raw_handle(token as RawHandle) })
}

/// 找到当前会话的 explorer.exe。用会话 ID 过滤，避免误拿其他登录用户或
/// 服务会话里的 shell。返回的进程句柄由调用方关闭。
unsafe fn toolhelp_explorer() -> Result<HANDLE, String> {
    use windows_sys::Win32::Foundation::{CloseHandle, INVALID_HANDLE_VALUE};
    use windows_sys::Win32::System::Diagnostics::ToolHelp::{
        CreateToolhelp32Snapshot, Process32FirstW, Process32NextW, PROCESSENTRY32W,
        TH32CS_SNAPPROCESS,
    };
    let snapshot = unsafe { CreateToolhelp32Snapshot(TH32CS_SNAPPROCESS, 0) };
    if snapshot == INVALID_HANDLE_VALUE {
        return Err(format!(
            "无法扫描桌面 shell：{}",
            io::Error::last_os_error()
        ));
    }
    let mut entry = PROCESSENTRY32W::default();
    entry.dwSize = std::mem::size_of::<PROCESSENTRY32W>() as u32;
    let mut found: HANDLE = ptr::null_mut();
    let mut more = unsafe { Process32FirstW(snapshot, &mut entry) } != 0;
    while more {
        let end = entry
            .szExeFile
            .iter()
            .position(|ch| *ch == 0)
            .unwrap_or(entry.szExeFile.len());
        let name = String::from_utf16_lossy(&entry.szExeFile[..end]);
        if name.eq_ignore_ascii_case("explorer.exe") {
            let process = unsafe {
                OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, 0, entry.th32ProcessID)
            };
            if !process.is_null() && process_session_id(process)? == current_session_id()? {
                found = process;
                break;
            }
            if !process.is_null() {
                unsafe { CloseHandle(process) };
            }
        }
        more = unsafe { Process32NextW(snapshot, &mut entry) } != 0;
    }
    unsafe { CloseHandle(snapshot) };
    if found.is_null() {
        return Err("当前桌面会话没有可用的 explorer.exe".into());
    }
    Ok(found)
}

fn current_session_id() -> Result<u32, String> {
    let mut session = 0u32;
    if unsafe {
        windows_sys::Win32::System::RemoteDesktop::ProcessIdToSessionId(
            windows_sys::Win32::System::Threading::GetCurrentProcessId(),
            &mut session,
        )
    } == 0
    {
        return Err(format!("无法读取当前会话：{}", io::Error::last_os_error()));
    }
    Ok(session)
}

fn process_session_id(process: HANDLE) -> Result<u32, String> {
    let mut session = 0u32;
    if unsafe {
        windows_sys::Win32::System::RemoteDesktop::ProcessIdToSessionId(
            windows_sys::Win32::System::Threading::GetProcessId(process),
            &mut session,
        )
    } == 0
    {
        return Err(format!("无法读取进程会话：{}", io::Error::last_os_error()));
    }
    Ok(session)
}

fn token_integrity_rid(token: HANDLE) -> Result<u32, String> {
    let mut needed = 0u32;
    unsafe {
        GetTokenInformation(token, TokenIntegrityLevel, ptr::null_mut(), 0, &mut needed);
    }
    if needed == 0 {
        return Err(format!(
            "无法读取令牌完整性级别：{}",
            io::Error::last_os_error()
        ));
    }
    let mut buffer = vec![0u8; needed as usize];
    if unsafe {
        GetTokenInformation(
            token,
            TokenIntegrityLevel,
            buffer.as_mut_ptr() as *mut c_void,
            needed,
            &mut needed,
        )
    } == 0
    {
        return Err(format!(
            "无法读取令牌完整性级别：{}",
            io::Error::last_os_error()
        ));
    }
    let rid = unsafe {
        let label = &*(buffer.as_ptr() as *const TOKEN_MANDATORY_LABEL);
        let count = *GetSidSubAuthorityCount(label.Label.Sid);
        if count == 0 {
            return Err("令牌完整性 SID 无效".into());
        }
        *GetSidSubAuthority(label.Label.Sid, u32::from(count) - 1)
    };
    Ok(rid)
}

fn wide(value: &str) -> Vec<u16> {
    value.encode_utf16().chain(std::iter::once(0)).collect()
}

/// 按 Windows 命令行解析规则引用参数，避免空格路径被拆开。
pub fn append_quoted(command: &mut String, argument: &str) {
    if !argument.is_empty()
        && !argument.chars().any(|ch| ch.is_whitespace() || ch == '"')
    {
        command.push_str(argument);
        return;
    }
    command.push('"');
    let mut slashes = 0usize;
    for ch in argument.chars() {
        if ch == '\\' {
            slashes += 1;
            continue;
        }
        if ch == '"' {
            for _ in 0..(slashes * 2 + 1) {
                command.push('\\');
            }
            command.push('"');
        } else {
            for _ in 0..slashes {
                command.push('\\');
            }
            command.push(ch);
        }
        slashes = 0;
    }
    for _ in 0..(slashes * 2) {
        command.push('\\');
    }
    command.push('"');
}

fn owned(handle: HANDLE) -> OwnedHandle {
    unsafe { OwnedHandle::from_raw_handle(handle as RawHandle) }
}

fn pipe() -> Result<(OwnedHandle, OwnedHandle), String> {
    let attributes = windows_sys::Win32::Security::SECURITY_ATTRIBUTES {
        nLength: std::mem::size_of::<windows_sys::Win32::Security::SECURITY_ATTRIBUTES>() as u32,
        lpSecurityDescriptor: ptr::null_mut(),
        bInheritHandle: 1,
    };
    let (mut read, mut write): (HANDLE, HANDLE) = (ptr::null_mut(), ptr::null_mut());
    if unsafe { CreatePipe(&mut read, &mut write, &attributes, 0) } == 0 {
        return Err(format!("无法创建输出管道：{}", io::Error::last_os_error()));
    }
    let read = owned(read);
    let write = owned(write);
    if unsafe {
        windows_sys::Win32::Foundation::SetHandleInformation(
            read.as_raw_handle() as HANDLE,
            HANDLE_FLAG_INHERIT,
            0,
        )
    } == 0
    {
        return Err(format!("无法限制管道继承：{}", io::Error::last_os_error()));
    }
    Ok((read, write))
}

/// 使用当前用户的 Medium 主令牌启动程序。调用方必须已确认自身为管理员。
pub fn spawn(exe: &Path, args: &[&str], flags: PROCESS_CREATION_FLAGS) -> Result<LimitedSpawned, String> {
    let token = MediumToken::current()?;
    let application = wide(&exe.to_string_lossy());
    let mut command_line = String::from(exe.to_string_lossy().as_ref());
    for argument in args {
        command_line.push(' ');
        append_quoted(&mut command_line, argument);
    }
    let mut command_line = wide(&command_line);

    let (stdout_read, stdout_write) = pipe()?;
    let (stderr_read, stderr_write) = pipe()?;
    let nul_name = wide("NUL");
    let nul = unsafe {
        CreateFileW(
            nul_name.as_ptr(),
            windows_sys::Win32::Foundation::GENERIC_READ,
            FILE_SHARE_READ | FILE_SHARE_WRITE,
            &windows_sys::Win32::Security::SECURITY_ATTRIBUTES {
                nLength: std::mem::size_of::<windows_sys::Win32::Security::SECURITY_ATTRIBUTES>()
                    as u32,
                lpSecurityDescriptor: ptr::null_mut(),
                bInheritHandle: 1,
            },
            OPEN_EXISTING,
            FILE_ATTRIBUTE_NORMAL,
            ptr::null_mut(),
        )
    };
    if nul.is_null() {
        return Err(format!("无法打开 NUL 输入：{}", io::Error::last_os_error()));
    }
    let nul = owned(nul);

    let mut startup = STARTUPINFOW::default();
    startup.cb = std::mem::size_of::<STARTUPINFOW>() as u32;
    startup.dwFlags = STARTF_USESTDHANDLES | STARTF_USESHOWWINDOW;
    startup.wShowWindow = 0;
    startup.hStdInput = nul.as_raw_handle() as HANDLE;
    startup.hStdOutput = stdout_write.as_raw_handle() as HANDLE;
    startup.hStdError = stderr_write.as_raw_handle() as HANDLE;
    let mut information = PROCESS_INFORMATION::default();

    let created = unsafe {
        CreateProcessAsUserW(
            token.raw(),
            application.as_ptr(),
            command_line.as_mut_ptr(),
            ptr::null(),
            ptr::null(),
            0,
            flags | CREATE_SUSPENDED,
            ptr::null(),
            ptr::null(),
            &startup,
            &mut information,
        )
    };
    if created == 0 {
        let code = unsafe { GetLastError() };
        return Err(format!(
            "无法用中等完整性启动 {}（Windows 错误 {code}）",
            exe.display()
        ));
    }
    // 读回“实际子进程”的令牌，而不是只相信传入令牌。发现不是 Medium
    // 就立即终止，调用方不会得到一个可继续运行的高完整性进程。
    let mut child_token: HANDLE = ptr::null_mut();
    if unsafe { OpenProcessToken(information.hProcess, TOKEN_QUERY, &mut child_token) } == 0 {
        let code = unsafe { GetLastError() };
        unsafe { TerminateProcess(information.hProcess, 1) };
        unsafe {
            windows_sys::Win32::Foundation::CloseHandle(information.hThread);
            windows_sys::Win32::Foundation::CloseHandle(information.hProcess);
        }
        return Err(format!("无法校验 cloudflared 完整性级别（Windows 错误 {code}）"));
    }
    let child_token = owned(child_token);
    let child_rid = token_integrity_rid(child_token.as_raw_handle() as HANDLE);
    drop(child_token);
    if child_rid != Ok(MEDIUM_INTEGRITY_RID) {
        unsafe { TerminateProcess(information.hProcess, 1) };
        unsafe {
            windows_sys::Win32::Foundation::CloseHandle(information.hThread);
            windows_sys::Win32::Foundation::CloseHandle(information.hProcess);
        }
        return Err(format!(
            "cloudflared 未以中等完整性启动，已终止（完整性 RID：{child_rid:?}）"
        ));
    }
    if unsafe { ResumeThread(information.hThread) } == 0 {
        let code = unsafe { GetLastError() };
        unsafe {
            TerminateProcess(information.hProcess, 1);
            windows_sys::Win32::Foundation::CloseHandle(information.hThread);
            windows_sys::Win32::Foundation::CloseHandle(information.hProcess);
        }
        return Err(format!("无法恢复 cloudflared 运行（Windows 错误 {code}）"));
    }
    unsafe { windows_sys::Win32::Foundation::CloseHandle(information.hThread) };
    let process = owned(information.hProcess);
    Ok(LimitedSpawned {
        child: LimitedChild {
            process,
            pid: information.dwProcessId,
        },
        stdout: File::from(stdout_read),
        stderr: File::from(stderr_read),
    })
}

pub fn capture(exe: &Path, args: &[&str], flags: PROCESS_CREATION_FLAGS) -> Result<(Vec<u8>, Vec<u8>, i32), String> {
    let mut spawned = spawn(exe, args, flags)?;
    // 两条管道并发排空，避免 stderr 写满后子进程阻塞、而主线程仍在等 stdout。
    let stdout_reader = std::thread::spawn(move || {
        let mut bytes = Vec::new();
        spawned.stdout.read_to_end(&mut bytes).map(|_| bytes)
    });
    let stderr_reader = std::thread::spawn(move || {
        let mut bytes = Vec::new();
        spawned.stderr.read_to_end(&mut bytes).map(|_| bytes)
    });
    let code = spawned.child.wait_code().map_err(|err| err.to_string())?;
    let stdout = stdout_reader
        .join()
        .map_err(|_| "读取 cloudflared 标准输出线程异常".to_string())?
        .map_err(|err| err.to_string())?;
    let stderr = stderr_reader
        .join()
        .map_err(|_| "读取 cloudflared 标准错误线程异常".to_string())?
        .map_err(|err| err.to_string())?;
    Ok((stdout, stderr, code))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn quoting_preserves_spaces_and_backslashes() {
        let mut command = String::new();
        append_quoted(&mut command, r#"C:\Program Files\Tenon\config.yml"#);
        assert_eq!(command, r#""C:\Program Files\Tenon\config.yml""#);

        let mut command = String::new();
        append_quoted(&mut command, r#"a\"b"#);
        assert_eq!(command, r#""a\\\"b""#);
    }

    #[test]
    fn medium_rid_is_not_high() {
        assert_eq!(MEDIUM_INTEGRITY_RID, 0x2000);
        assert_ne!(MEDIUM_INTEGRITY_RID, 0x3000);
    }
}
