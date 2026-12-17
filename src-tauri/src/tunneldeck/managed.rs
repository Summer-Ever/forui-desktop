//! 受管 cloudflared 进程的账本、主机进程扫描与「受管 / 遗留 / 第三方」分级。
//!
//! 历史问题：`Child` 句柄只活在内存里，应用重启后就丢了；旧实现只按
//! `tasklist` 数总数再减去内存里的进程数，于是自己上次拉起的 cloudflared
//! 会被当成「外部进程」报警，而同一份配置又可以被反复启动、叠加出十几个
//! 孤儿进程（实测同一 `td_*.yml` 同时跑了 7 个）。这里补上三件事：
//!
//! 1. 每次 spawn / 接管都把 `{pid, tunnelId, configPath, startedAt}` 写进
//!    `%APPDATA%\TunnelDeck\managed-processes.json`（[`ManagedRecord`]），
//!    应用重启后仍能认出「这是我上次启动的」；
//! 2. 用 `Get-CimInstance Win32_Process` 读出每个 cloudflared 的命令行与启动
//!    时间，按「当前会话持有 → managed」「账本 / 数据目录 → leftover」「其它 →
//!    external」分级（[`classify`]），UI 据此分级提示，不再把遗留进程说成外部进程；
//! 3. 启动前按 configPath 找活进程（[`find_reusable`]），有就复用/接管，
//!    绝不叠加第二个。
//!
//! 扫描结果缓存 [`SCAN_TTL`]：`td_snapshot` 每 2s 轮询，不能每次都起 PowerShell；
//! 扫描失败时返回 `None`，调用方按「未知」处理（不误报、不清账本）。

use std::path::PathBuf;
use std::process::Command;
use std::sync::{Mutex, OnceLock};
use std::time::{Duration, Instant};

use serde::Deserialize;

use super::process;
use super::store::{expand_env, write_json_atomic, DeckPaths, DeckState};
use super::types::{DetectedProcess, ManagedRecord, ProcessClass};

/// 受管进程账本文件名（与 `tunnels.json` 同目录）。
pub const LEDGER_FILE: &str = "managed-processes.json";
/// 主机进程扫描缓存：快照 2s 一次，PowerShell 扫描放慢到 5s。
pub const SCAN_TTL: Duration = Duration::from_secs(5);
/// 接管进程（没有 `Child` 句柄）的存活检查间隔。
pub const ADOPTED_CHECK_INTERVAL: Duration = Duration::from_secs(2);

/// 一个真实的 cloudflared 主机进程（来自 WMI，不是本进程的 `Child`）。
#[derive(Clone, Debug)]
pub struct HostProcess {
    pub pid: u32,
    /// 原始命令行，保留给诊断/日志（分类只看解析后的字段）。
    #[allow(dead_code)]
    pub command_line: String,
    pub started_at: Option<String>,
    pub config_path: Option<String>,
    /// `cloudflared service ...` 一律归为第三方，绝不结束。
    pub service: bool,
}

// ---------------------------------------------------------------------------
// 账本
// ---------------------------------------------------------------------------

pub fn ledger_path(paths: &DeckPaths) -> PathBuf {
    paths.managed_file()
}

/// 读账本；文件缺失按空账本继续。
///
/// 解析失败**不再按空账本继续**（那会让后续 [`save`] 覆盖用户数据）：原文件先被隔离为
/// `<原名>.corrupt-<unix秒>`，并登记「损坏待修复」标记，本次进程内 [`save`] 一律拒绝写该路径。
/// 与 [`super::store::read_json_optional`] 的行为保持一致。
pub fn load(paths: &DeckPaths) -> Result<Vec<ManagedRecord>, String> {
    let path = ledger_path(paths);
    match std::fs::read_to_string(&path) {
        Ok(raw) => match serde_json::from_str::<Vec<ManagedRecord>>(&raw) {
            Ok(records) => Ok(records),
            Err(err) => Err(super::store::quarantine_corrupt(&path, &err.to_string())),
        },
        Err(err) if err.kind() == std::io::ErrorKind::NotFound => Ok(Vec::new()),
        Err(err) => Err(format!("读取 {} 失败: {err}", path.display())),
    }
}

pub fn save(paths: &DeckPaths, records: &[ManagedRecord]) -> Result<(), String> {
    write_json_atomic(&ledger_path(paths), &records.to_vec())
}

fn persist(state: &DeckState) {
    if let Err(err) = save(&state.paths, &state.ledger) {
        eprintln!("[forui] tunneldeck: 写入受管进程账本失败: {err}");
    }
}

/// 记下/更新一条受管进程；同 tunnelId 或同 PID 的旧记录会被替换。
pub fn record(state: &mut DeckState, entry: ManagedRecord) {
    state
        .ledger
        .retain(|item| item.tunnel_id != entry.tunnel_id && item.pid != entry.pid);
    state.ledger.push(entry);
    persist(state);
}

pub fn forget_tunnel(state: &mut DeckState, tunnel_id: &str) {
    let before = state.ledger.len();
    state.ledger.retain(|item| item.tunnel_id != tunnel_id);
    if state.ledger.len() != before {
        persist(state);
    }
}

pub fn forget_pid(state: &mut DeckState, pid: u32) {
    let before = state.ledger.len();
    state.ledger.retain(|item| item.pid != pid);
    if state.ledger.len() != before {
        persist(state);
    }
}

/// 退出清理：本进程拉起的子进程都已结束，账本不再代表存活进程。
pub fn clear(state: &mut DeckState) {
    if state.ledger.is_empty() {
        return;
    }
    state.ledger.clear();
    persist(state);
}

/// 账本自愈：丢掉「PID 已不存在」或「同 PID 的命令行配置对不上」（PID 被复用）的记录。
pub fn prune(state: &mut DeckState, hosts: &[HostProcess]) {
    let before = state.ledger.len();
    state.ledger.retain(|record| {
        let key = normalize_path(&record.config_path);
        hosts.iter().any(|host| {
            if host.pid != record.pid {
                return false;
            }
            match host.config_path.as_deref() {
                Some(config) => normalize_path(config) == key,
                // 命令行读不到（权限/竞态）时按「还是它」处理，宁可多留一轮。
                None => true,
            }
        })
    });
    if state.ledger.len() != before {
        persist(state);
    }
}

// ---------------------------------------------------------------------------
// 主机进程扫描
// ---------------------------------------------------------------------------

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct RawHost {
    pid: u32,
    #[serde(default)]
    command_line: String,
    #[serde(default)]
    started_at: Option<String>,
}

const SCAN_SCRIPT: &str = r#"
$ErrorActionPreference='SilentlyContinue';
[Console]::OutputEncoding=[System.Text.Encoding]::UTF8;
$items=@(Get-CimInstance Win32_Process -Filter "Name='cloudflared.exe'" | ForEach-Object { [pscustomobject]@{ pid=[int]$_.ProcessId; commandLine=[string]$_.CommandLine; startedAt=$(if ($_.CreationDate) { $_.CreationDate.ToString('yyyy-MM-ddTHH:mm:sszzz') } else { $null }) } });
if ($items.Count -eq 0) { '[]' } else { ConvertTo-Json -InputObject $items -Compress -Depth 4 }
"#;

/// 直接扫描一次（不缓存）。返回 `None` 表示扫描本身失败（不是「没有进程」）。
pub fn scan_host() -> Option<Vec<HostProcess>> {
    // tasklist 是廉价快路径：一个 cloudflared 都没有时不必起 PowerShell。
    if count_cloudflared()? == 0 {
        return Some(Vec::new());
    }
    let mut command = Command::new("powershell");
    command.args([
        "-NoProfile",
        "-NonInteractive",
        "-ExecutionPolicy",
        "Bypass",
        "-Command",
        SCAN_SCRIPT,
    ]);
    // 8s 硬超时：WMI/ PowerShell 偶尔会卡住，不能让它拖死快照轮询。
    let text = process::run_capture(command, Duration::from_secs(8))?;
    parse_scan(&text)
}

fn count_cloudflared() -> Option<u32> {
    let mut command = Command::new("tasklist");
    command.args([
        "/FI",
        "IMAGENAME eq cloudflared.exe",
        "/FO",
        "CSV",
        "/NH",
    ]);
    let text = process::run_capture(command, Duration::from_secs(2))?;
    Some(
        text.lines()
            .filter(|line| line.contains("cloudflared.exe"))
            .count() as u32,
    )
}

fn parse_scan(text: &str) -> Option<Vec<HostProcess>> {
    let trimmed = text.trim();
    if trimmed.is_empty() {
        return Some(Vec::new());
    }
    let raws: Vec<RawHost> = if trimmed.starts_with('[') {
        serde_json::from_str(trimmed).ok()?
    } else if trimmed.starts_with('{') {
        vec![serde_json::from_str(trimmed).ok()?]
    } else {
        let head: String = trimmed.chars().take(200).collect();
        eprintln!("[forui] tunneldeck: 无法解析进程扫描输出: {head}");
        return None;
    };
    Some(
        raws.into_iter()
            .map(|raw| {
                let tokens = split_command_line(&raw.command_line);
                HostProcess {
                    pid: raw.pid,
                    config_path: parse_config_arg(&raw.command_line),
                    service: tokens.iter().skip(1).any(|token| token == "service"),
                    command_line: raw.command_line,
                    started_at: raw
                        .started_at
                        .filter(|value| !value.trim().is_empty()),
                }
            })
            .collect(),
    )
}

type ScanSlot = Option<(Instant, Option<Vec<HostProcess>>)>;

fn scan_slot() -> &'static Mutex<ScanSlot> {
    static SLOT: OnceLock<Mutex<ScanSlot>> = OnceLock::new();
    SLOT.get_or_init(|| Mutex::new(None))
}

/// 带缓存的扫描；`None` = 扫描失败（未知），调用方不要据此清账本或断言没有进程。
pub fn scan_cached() -> Option<Vec<HostProcess>> {
    if let Ok(guard) = scan_slot().lock() {
        if let Some((at, hosts)) = guard.as_ref() {
            if at.elapsed() < SCAN_TTL {
                return hosts.clone();
            }
        }
    }
    let hosts = scan_host();
    if let Ok(mut guard) = scan_slot().lock() {
        *guard = Some((Instant::now(), hosts.clone()));
    }
    hosts
}

pub fn invalidate_scan() {
    if let Ok(mut guard) = scan_slot().lock() {
        *guard = None;
    }
}

// ---------------------------------------------------------------------------
// 命令行解析 / 路径归一化
// ---------------------------------------------------------------------------

/// 按 Windows 命令行规则粗分 token（只处理双引号，足够解析 `--config`）。
fn split_command_line(command_line: &str) -> Vec<String> {
    let mut tokens = Vec::new();
    let mut current = String::new();
    let mut quoted = false;
    for ch in command_line.chars() {
        match ch {
            '"' => quoted = !quoted,
            ch if ch.is_whitespace() && !quoted => {
                if !current.is_empty() {
                    tokens.push(std::mem::take(&mut current));
                }
            }
            ch => current.push(ch),
        }
    }
    if !current.is_empty() {
        tokens.push(current);
    }
    tokens
}

/// 从 `cloudflared tunnel --config <path> run` 里取 `--config` 的值。
pub fn parse_config_arg(command_line: &str) -> Option<String> {
    let tokens = split_command_line(command_line);
    let mut iter = tokens.iter();
    while let Some(token) = iter.next() {
        if token == "--config" {
            return iter.next().cloned();
        }
        if let Some(value) = token.strip_prefix("--config=") {
            return Some(value.to_string());
        }
    }
    None
}

/// 比较用路径：展开环境变量、统一反斜杠、去掉尾部斜杠、小写。
pub fn normalize_path(raw: &str) -> String {
    let expanded = expand_env(raw.trim().trim_matches('"'));
    let mut path = expanded.replace('/', "\\");
    while path.len() > 3 && path.ends_with('\\') {
        path.pop();
    }
    path.to_ascii_lowercase()
}

fn is_deck_config(state: &DeckState, key: &str) -> bool {
    let dir = normalize_path(&state.paths.tunnels_dir().to_string_lossy());
    key.starts_with(&format!("{dir}\\"))
}

// ---------------------------------------------------------------------------
// 分级
// ---------------------------------------------------------------------------

pub fn classify(state: &DeckState, hosts: &[HostProcess]) -> Vec<DetectedProcess> {
    hosts
        .iter()
        .map(|host| classify_one(state, host))
        .collect()
}

/// 单个进程的归属判定：
/// - `processes` 里有同 PID → 当前会话真正管理着它（managed）；
/// - 账本里有同 PID，或配置属于 TunnelDeck → 上次运行遗留（leftover）；
/// - 其余（含 `cloudflared service`）→ 第三方（external）。
pub fn classify_one(state: &DeckState, host: &HostProcess) -> DetectedProcess {
    let config_path = host.config_path.clone();
    if host.service {
        return DetectedProcess {
            pid: host.pid,
            class: ProcessClass::External,
            tunnel_id: None,
            tunnel_name: None,
            config_path,
            started_at: host.started_at.clone(),
            reason: "cloudflared Windows 服务，不归 TunnelDeck 管理".to_string(),
        };
    }
    if let Some((tunnel_id, _)) = state.processes.iter().find(|(_, item)| item.pid == host.pid) {
        let tunnel_name = state
            .tunnels
            .iter()
            .find(|tunnel| &tunnel.id == tunnel_id)
            .map(|tunnel| tunnel.name.clone());
        return DetectedProcess {
            pid: host.pid,
            class: ProcessClass::Managed,
            tunnel_id: Some(tunnel_id.clone()),
            tunnel_name,
            config_path,
            started_at: host.started_at.clone(),
            reason: "由当前 TunnelDeck 会话启动并持有".to_string(),
        };
    }
    if let Some(record) = state.ledger.iter().find(|record| record.pid == host.pid) {
        let tunnel_name = state
            .tunnels
            .iter()
            .find(|tunnel| tunnel.id == record.tunnel_id)
            .map(|tunnel| tunnel.name.clone())
            .or_else(|| {
                Some(record.tunnel_name.clone()).filter(|name| !name.trim().is_empty())
            });
        return DetectedProcess {
            pid: host.pid,
            class: ProcessClass::Leftover,
            tunnel_id: Some(record.tunnel_id.clone()),
            tunnel_name,
            config_path,
            started_at: host
                .started_at
                .clone()
                .or_else(|| record.started_at.clone()),
            reason: "TunnelDeck 上次运行遗留（重启后丢失了进程句柄）".to_string(),
        };
    }
    if let Some(config) = &config_path {
        let key = normalize_path(config);
        if let Some(tunnel) = state
            .tunnels
            .iter()
            .find(|tunnel| normalize_path(&tunnel.config_path) == key)
        {
            return DetectedProcess {
                pid: host.pid,
                class: ProcessClass::Leftover,
                tunnel_id: Some(tunnel.id.clone()),
                tunnel_name: Some(tunnel.name.clone()),
                config_path,
                started_at: host.started_at.clone(),
                reason: "配置属于 TunnelDeck 隧道，但没有 PID 记录（旧版本遗留）".to_string(),
            };
        }
        if is_deck_config(state, &key) {
            return DetectedProcess {
                pid: host.pid,
                class: ProcessClass::Leftover,
                tunnel_id: None,
                tunnel_name: None,
                config_path,
                started_at: host.started_at.clone(),
                reason: "配置位于 TunnelDeck 数据目录，但没有 PID 记录（旧版本遗留）".to_string(),
            };
        }
    }
    DetectedProcess {
        pid: host.pid,
        class: ProcessClass::External,
        tunnel_id: None,
        tunnel_name: None,
        config_path,
        started_at: host.started_at.clone(),
        reason: "第三方 cloudflared，不是 TunnelDeck 启动的".to_string(),
    }
}

/// 启动前去重：同一 configPath 已经有活进程时返回它（复用/接管，不再 spawn）。
///
/// 扫描不可用时退化为「账本 + 存活探测」：宁可复用旧进程，也不叠加第二个。
pub fn find_reusable(state: &DeckState, config_path: &str) -> Option<HostProcess> {
    let key = normalize_path(config_path);
    if key.is_empty() {
        return None;
    }
    match scan_cached() {
        Some(hosts) => hosts.into_iter().find(|host| {
            !host.service
                && host
                    .config_path
                    .as_deref()
                    .map(normalize_path)
                    .is_some_and(|host_key| host_key == key)
        }),
        None => state
            .ledger
            .iter()
            .find(|record| normalize_path(&record.config_path) == key && process::is_alive(record.pid))
            .map(|record| HostProcess {
                pid: record.pid,
                command_line: format!(
                    "cloudflared tunnel --config {} run",
                    record.config_path
                ),
                started_at: record.started_at.clone(),
                config_path: Some(record.config_path.clone()),
                service: false,
            }),
    }
}

#[cfg(test)]
mod tests {
    use std::collections::{HashMap, HashSet};

    use super::*;
    use crate::tunneldeck::store::{DeckPaths, ManagedProcess};
    use crate::tunneldeck::types::TunnelDeckSettings;

    const REAL_COMMAND: &str = r#""C:\Users\32166\.cloudflared\cloudflared.exe" tunnel --config C:\Users\32166\AppData\Roaming\TunnelDeck\tunnels\td_2a234565-1e11-4b75-a087-7eaca54fb8c1.yml run"#;

    fn state_with(root: &str) -> DeckState {
        DeckState {
            paths: DeckPaths {
                root: PathBuf::from(root),
            },
            tunnels: Vec::new(),
            settings: TunnelDeckSettings::default(),
            processes: HashMap::new(),
            user_stopped: HashSet::new(),
            reconnects: HashMap::new(),
            health: HashMap::new(),
            force_http2: HashSet::new(),
            loaded: true,
            detect_cache: None,
            ledger: Vec::new(),
        }
    }

    fn host(pid: u32, config: &str) -> HostProcess {
        HostProcess {
            pid,
            command_line: format!(r#""cloudflared.exe" tunnel --config {config} run"#),
            started_at: Some("2026-12-13T12:15:52+08:00".to_string()),
            config_path: Some(config.to_string()),
            service: false,
        }
    }

    #[test]
    fn parses_config_argument_from_real_command_line() {
        assert_eq!(
            parse_config_arg(REAL_COMMAND).as_deref(),
            Some(r"C:\Users\32166\AppData\Roaming\TunnelDeck\tunnels\td_2a234565-1e11-4b75-a087-7eaca54fb8c1.yml")
        );
        assert_eq!(
            parse_config_arg(r#""cloudflared.exe" tunnel --config=C:\tmp\x.yml run"#).as_deref(),
            Some(r"C:\tmp\x.yml")
        );
        assert_eq!(
            parse_config_arg(r#""cloudflared.exe" tunnel --config "C:\a b\c.yml" run"#).as_deref(),
            Some(r"C:\a b\c.yml")
        );
        assert!(parse_config_arg("cloudflared.exe --version").is_none());
    }

    #[test]
    fn normalizes_paths_for_comparison() {
        assert_eq!(
            normalize_path(r"C:\Users\X\AppData\Roaming\TunnelDeck\tunnels\TD_A.YML"),
            r"c:\users\x\appdata\roaming\tunneldeck\tunnels\td_a.yml"
        );
        assert_eq!(
            normalize_path(r"C:/Users/X/AppData/Roaming/TunnelDeck/tunnels/"),
            r"c:\users\x\appdata\roaming\tunneldeck\tunnels"
        );
    }

    #[test]
    fn splits_quoted_command_line() {
        assert_eq!(
            split_command_line(REAL_COMMAND),
            vec![
                r"C:\Users\32166\.cloudflared\cloudflared.exe",
                "tunnel",
                "--config",
                r"C:\Users\32166\AppData\Roaming\TunnelDeck\tunnels\td_2a234565-1e11-4b75-a087-7eaca54fb8c1.yml",
                "run",
            ]
        );
    }

    #[test]
    fn parses_scan_json_array_and_single_object() {
        let array = r#"[{"pid":1,"commandLine":"\"cloudflared.exe\" tunnel --config C:\\a.yml run","startedAt":"2026-12-13T12:15:52+08:00"}]"#;
        let hosts = parse_scan(array).unwrap();
        assert_eq!(hosts.len(), 1);
        assert_eq!(hosts[0].pid, 1);
        assert_eq!(hosts[0].config_path.as_deref(), Some(r"C:\a.yml"));
        assert!(!hosts[0].service);

        let single = r#"{"pid":2,"commandLine":"\"cloudflared.exe\" service run","startedAt":null}"#;
        let hosts = parse_scan(single).unwrap();
        assert_eq!(hosts.len(), 1);
        assert!(hosts[0].service);
        assert_eq!(hosts[0].started_at, None);

        assert_eq!(parse_scan("[]").unwrap().len(), 0);
        assert!(parse_scan("not json").is_none());
    }

    #[test]
    fn classifies_managed_leftover_and_external() {
        // root 必须与 host 的配置目录一致，`is_deck_config` 才能把 td_ghost 判成遗留。
        let state_root = r"C:\Users\X\AppData\Roaming\TunnelDeck";
        let mut state = state_with(state_root);
        state.ledger.push(ManagedRecord {
            tunnel_id: "td_old".into(),
            tunnel_name: "旧隧道".into(),
            pid: 200,
            config_path: r"C:\Users\X\AppData\Roaming\TunnelDeck\tunnels\td_old.yml".into(),
            started_at: Some("2026-12-13T12:15:52+08:00".into()),
        });
        state.processes.insert(
            "td_live".into(),
            ManagedProcess {
                pid: 100,
                child: None,
                checked_at: Instant::now(),
                metrics_port: None,
                connector_id: None,
            },
        );

        let hosts = vec![
            host(100, r"C:\Users\X\AppData\Roaming\TunnelDeck\tunnels\td_live.yml"),
            host(200, r"C:\Users\X\AppData\Roaming\TunnelDeck\tunnels\td_old.yml"),
            host(300, r"C:\Users\X\AppData\Roaming\TunnelDeck\tunnels\td_ghost.yml"),
            host(400, r"C:\Users\X\.cloudflared\my-own.yml"),
        ];
        let detected = classify(&state, &hosts);
        assert_eq!(detected[0].class, ProcessClass::Managed);
        assert_eq!(detected[1].class, ProcessClass::Leftover);
        assert_eq!(detected[1].tunnel_name.as_deref(), Some("旧隧道"));
        // 数据目录下、没有账本记录 → 仍是 TunnelDeck 遗留，而不是「外部」。
        assert_eq!(detected[2].class, ProcessClass::Leftover);
        assert_eq!(detected[3].class, ProcessClass::External);
    }

    #[test]
    fn service_process_is_never_leftover() {
        let state = state_with("C:\\tmp\\td-svc");
        let service = HostProcess {
            pid: 500,
            command_line: r#""cloudflared.exe" service run"#.to_string(),
            started_at: None,
            config_path: None,
            service: true,
        };
        let detected = classify_one(&state, &service);
        assert_eq!(detected.class, ProcessClass::External);
        assert!(detected.reason.contains("服务"));
    }

    #[test]
    fn ledger_roundtrip_and_prune_drops_dead_pids() {
        let dir = std::env::temp_dir().join(format!("forui-td-ledger-{}", std::process::id()));
        let paths = DeckPaths { root: dir.clone() };
        let records = vec![
            ManagedRecord {
                tunnel_id: "td_a".into(),
                tunnel_name: "a".into(),
                pid: 11,
                config_path: r"C:\t\td_a.yml".into(),
                started_at: None,
            },
            ManagedRecord {
                tunnel_id: "td_b".into(),
                tunnel_name: "b".into(),
                pid: 22,
                config_path: r"C:\t\td_b.yml".into(),
                started_at: None,
            },
        ];
        save(&paths, &records).unwrap();
        assert_eq!(load(&paths).unwrap(), records);
        assert_eq!(
            ledger_path(&paths),
            dir.join("managed-processes.json")
        );

        let mut state = state_with(&dir.to_string_lossy());
        state.ledger = records;
        prune(&mut state, &[host(11, r"C:\t\td_a.yml")]);
        assert_eq!(state.ledger.len(), 1);
        assert_eq!(state.ledger[0].pid, 11);
        // prune 已落盘：重新读盘只剩活着的 PID。
        assert_eq!(load(&paths).unwrap().len(), 1);
        let _ = std::fs::remove_dir_all(&dir);
    }
}
