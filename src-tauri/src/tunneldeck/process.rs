//! cloudflared 子进程生命周期：启动、重定向、停止。

use std::io::{BufRead, BufReader};
use std::path::Path;
use std::process::{Command, Stdio};
use std::thread;
use std::time::{Duration, Instant};

use super::logs::{append_line, StreamKind};
use super::store::CREATE_NO_WINDOW;

pub struct Spawned {
    pub pid: u32,
    pub child: std::process::Child,
}

/// `cloudflared tunnel --config <config> run`，输出逐行追加到 log。
pub fn spawn_cloudflared(
    exe: &Path,
    config: &Path,
    log: &Path,
) -> Result<Spawned, String> {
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
    Ok(Spawned { pid, child })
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

/// 先温和结束（`taskkill /T`），超时再 `/F`；返回进程是否已消失。
pub fn terminate(pid: u32) -> Result<bool, String> {
    let _ = kill(pid, false);
    if wait_gone(pid, Duration::from_secs(3)) {
        return Ok(true);
    }
    let _ = kill(pid, true);
    Ok(wait_gone(pid, Duration::from_secs(3)))
}

fn kill(pid: u32, force: bool) -> Result<(), String> {
    let mut command = Command::new("taskkill");
    if force {
        command.args(["/F", "/T", "/PID", &pid.to_string()]);
    } else {
        command.args(["/T", "/PID", &pid.to_string()]);
    }
    command.stdin(Stdio::null()).stdout(Stdio::null()).stderr(Stdio::null());
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        command.creation_flags(CREATE_NO_WINDOW);
    }
    command
        .status()
        .map(|_| ())
        .map_err(|err| format!("taskkill 调用失败: {err}"))
}

pub fn is_alive(pid: u32) -> bool {
    if pid == 0 {
        return false;
    }
    let mut command = Command::new("tasklist");
    command.args(["/FI", &format!("PID eq {pid}"), "/FO", "CSV", "/NH"]);
    command.stdin(Stdio::null()).stderr(Stdio::null());
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        command.creation_flags(CREATE_NO_WINDOW);
    }
    match command.output() {
        Ok(output) => {
            let text = String::from_utf8_lossy(&output.stdout);
            text.contains(&format!("\"{pid}\""))
        }
        Err(_) => false,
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
