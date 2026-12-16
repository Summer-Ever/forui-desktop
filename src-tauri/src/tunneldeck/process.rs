//! cloudflared 子进程生命周期：启动、重定向、停止。

use std::io::{BufRead, BufReader, Read};
use std::path::Path;
use std::process::{Command, Stdio};
use std::thread;
use std::time::{Duration, Instant};

#[cfg(windows)]
use super::limited;
use super::logs::{append_line, StreamKind};
use super::store::CREATE_NO_WINDOW;

/// 运行一个短命命令并读取 stdout，**带硬超时**。
///
/// `taskkill` / `tasklist` / PowerShell 这类系统工具在进程状态异常时可能
/// 长时间不返回；调用方（快照、清理、存活探测）都在 UI 路径上，绝不能被
/// 一个卡死的子进程无限阻塞。超时后杀掉子进程并返回 `None`。
pub fn run_capture(mut command: Command, timeout: Duration) -> Option<String> {
    command
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::null());
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        command.creation_flags(CREATE_NO_WINDOW);
    }
    let mut child = command.spawn().ok()?;
    let started = Instant::now();
    loop {
        match child.try_wait() {
            Ok(Some(_)) => break,
            Ok(None) => {
                if started.elapsed() >= timeout {
                    let _ = child.kill();
                    let _ = child.wait();
                    eprintln!(
                        "[forui] tunneldeck: 外部命令超时（{}ms），已终止",
                        timeout.as_millis()
                    );
                    return None;
                }
                thread::sleep(Duration::from_millis(40));
            }
            Err(_) => return None,
        }
    }
    let mut text = String::new();
    if let Some(mut out) = child.stdout.take() {
        out.read_to_string(&mut text).ok()?;
    }
    Some(text)
}

pub struct Spawned {
    pub pid: u32,
    pub child: super::store::ManagedChild,
}

/// `cloudflared tunnel --config <config> run`，输出逐行追加到 log。
pub fn spawn_cloudflared(
    exe: &Path,
    config: &Path,
    log: &Path,
) -> Result<Spawned, String> {
    #[cfg(windows)]
    if crate::legionauto::win::is_elevated() {
        let config = config.to_string_lossy();
        let spawned = limited::spawn(
            exe,
            &["tunnel", "--config", config.as_ref(), "run"],
            CREATE_NO_WINDOW | 0x0000_0200,
        )?;
        let pid = spawned.child.id();
        spawn_reader(spawned.stdout, log.to_path_buf(), StreamKind::Stdout);
        spawn_reader(spawned.stderr, log.to_path_buf(), StreamKind::Stderr);
        return Ok(Spawned {
            pid,
            child: super::store::ManagedChild::Limited(spawned.child),
        });
    }
    let mut command = Command::new(exe);
    command.args([
        "tunnel".to_string(),
        "--config".to_string(),
        config.display().to_string(),
        "run".to_string(),
    ]);
    command.stdin(Stdio::null());
    command.stdout(Stdio::piped());
    command.stderr(Stdio::piped());
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        command.creation_flags(CREATE_NO_WINDOW | 0x0000_0200 /* CREATE_NEW_PROCESS_GROUP */);
    }
    let mut child = command.spawn().map_err(|err| {
        format!(
            "启动 cloudflared 失败：{err}（请确认可执行文件存在，或在设置中指定路径）"
        )
    })?;
    let pid = child.id();

    if let Some(stdout) = child.stdout.take() {
        spawn_reader(stdout, log.to_path_buf(), StreamKind::Stdout);
    }
    if let Some(stderr) = child.stderr.take() {
        spawn_reader(stderr, log.to_path_buf(), StreamKind::Stderr);
    }

    // 子进程句柄由调用方放进状态表，用于 try_wait 判断存活。
    #[cfg(windows)]
    let managed_child = super::store::ManagedChild::Normal(child);
    #[cfg(not(windows))]
    let managed_child = child;
    Ok(Spawned {
        pid,
        child: managed_child,
    })
}

/// 以当前用户的权限运行 cloudflared 并收集输出。
pub fn capture_cloudflared(exe: &Path, args: &[&str]) -> Result<(Vec<u8>, Vec<u8>, i32), String> {
    #[cfg(windows)]
    if crate::legionauto::win::is_elevated() {
        return limited::capture(exe, args, CREATE_NO_WINDOW);
    }
    let mut command = Command::new(exe);
    command
        .args(args)
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped());
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        command.creation_flags(CREATE_NO_WINDOW);
    }
    let output = command.output().map_err(|err| err.to_string())?;
    Ok((
        output.stdout,
        output.stderr,
        output.status.code().unwrap_or(-1),
    ))
}

fn spawn_reader<R: std::io::Read + Send + 'static>(reader: R, log: std::path::PathBuf, stream: StreamKind) {
    thread::Builder::new()
        .name("forui-cloudflared-log".to_string())
        .spawn(move || {
            let buffered = BufReader::new(reader);
            for line in buffered.lines() {
                match line {
                    Ok(line) => {
                        if let Err(err) = append_line(&log, stream, &line) {
                            eprintln!("[forui] tunneldeck: {err}");
                        }
                    }
                    Err(err) => {
                        eprintln!("[forui] tunneldeck: 读取 cloudflared 输出失败: {err}");
                        break;
                    }
                }
            }
        })
        .ok();
}

/// 应用退出专用：强制结束整棵进程树并**立即返回**，不等进程真正消失。
///
/// `terminate()` 那套“先温和、3 秒后再强杀、再等 3 秒”是给「停止隧道」用的：
/// 用户还在界面前，值得给它优雅关闭的机会。应用退出时窗口已经在关，多等这
/// 2-3 秒就是用户感知到的“托盘退出慢”，所以这里只把 `taskkill /F /T` 发出去，
/// 收尾交给操作系统。语义与 `terminate` 明确分开，别用来停常规隧道。
pub fn terminate_now(pid: u32) {
    if pid == 0 {
        return;
    }
    let mut command = Command::new("taskkill");
    command.args(["/F", "/T", "/PID", &pid.to_string()]);
    command
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null());
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        command.creation_flags(CREATE_NO_WINDOW);
    }
    // Deliberately `spawn` + drop: no `status()`/`wait`, no `wait_gone`. The
    // taskkill process finishes the kill after we have already exited.
    match command.spawn() {
        Ok(child) => {
            eprintln!(
                "[forui] terminate_now: taskkill /F /T /PID {pid} 已发出（pid={}，不等待）",
                child.id()
            );
        }
        Err(err) => eprintln!("[forui] terminate_now: taskkill 启动失败 pid={pid}: {err}"),
    }
}

/// 先温和结束（`taskkill /T`），超时再 `/F`；返回进程是否已消失。
pub fn terminate(pid: u32) -> Result<bool, String> {
    let _ = kill(pid, false);
    if wait_gone(pid, Duration::from_secs(3)) {
        return Ok(true);
    }
    let _ = kill(pid, true);
    Ok(wait_gone(pid, Duration::from_secs(3)))
}

const TASKKILL_TIMEOUT: Duration = Duration::from_secs(4);

fn kill(pid: u32, force: bool) -> Result<(), String> {
    let mut command = Command::new("taskkill");
    if force {
        command.args(["/F", "/T", "/PID", &pid.to_string()]);
    } else {
        command.args(["/T", "/PID", &pid.to_string()]);
    }
    match run_capture(command, TASKKILL_TIMEOUT) {
        Some(_) => Ok(()),
        None => Err(format!("taskkill 调用超时或失败（pid={pid}）")),
    }
}

pub fn is_alive(pid: u32) -> bool {
    if pid == 0 {
        return false;
    }
    let mut command = Command::new("tasklist");
    command.args(["/FI", &format!("PID eq {pid}"), "/FO", "CSV", "/NH"]);
    match run_capture(command, Duration::from_secs(2)) {
        Some(text) => text.contains(&format!("\"{pid}\"")),
        None => false,
    }
}

fn wait_gone(pid: u32, timeout: Duration) -> bool {
    let started = Instant::now();
    while started.elapsed() < timeout {
        if !is_alive(pid) {
            return true;
        }
        thread::sleep(Duration::from_millis(200));
    }
    !is_alive(pid)
}
