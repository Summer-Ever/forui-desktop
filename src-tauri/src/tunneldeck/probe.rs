//! 路由可达性探测：对 service 里的 `host:port` 做一次 TCP 握手。
//!
//! 只完成 TCP 连接，不发 HTTP 请求 —— 目的只是回答「这个本地端口有没有进程
//! 在监听」，与对端讲什么协议无关。超时夹在 [`MIN_TIMEOUT_MS`]..=[`MAX_TIMEOUT_MS`]：
//! 太小在冷启动的机器上会误报不可达，太大又会让界面按钮长时间转圈。

use std::net::{SocketAddr, TcpStream, ToSocketAddrs};
use std::io::{Read, Write};
use std::time::{Duration, Instant};

use super::types::TcpProbe;

pub const MIN_TIMEOUT_MS: u64 = 500;
pub const MAX_TIMEOUT_MS: u64 = 10_000;

/// 把外部传入的超时夹到安全区间。
pub fn clamp_timeout(timeout_ms: u64) -> u64 {
    timeout_ms.clamp(MIN_TIMEOUT_MS, MAX_TIMEOUT_MS)
}

/// 探测 `host:port`。
///
/// 连接失败是**正常结果**（`TcpProbe { ok: false, error }`），只有入参本身不合法
/// （空主机名 / 端口 0 / 域名解析不出来）才返回 `Err`，方便前端区分「地址写错了」
/// 与「端口没人听」。
pub fn check(host: &str, port: u16, timeout_ms: u64) -> Result<TcpProbe, String> {
    let host = host.trim();
    if host.is_empty() {
        return Err("host 不能为空".to_string());
    }
    if port == 0 {
        return Err("port 必须在 1..=65535 之间".to_string());
    }

    let timeout = Duration::from_millis(clamp_timeout(timeout_ms));
    let started = Instant::now();
    let addrs = (host, port)
        .to_socket_addrs()
        .map_err(|err| format!("解析 {host}:{port} 失败: {err}"))?;
    let addrs = order_addrs(addrs.collect());

    // `timeout` 是整次探测的预算，不是每个地址一份：localhost 同时有 ::1 和
    // 127.0.0.1 时，逐地址各给一份会让总等待翻倍。
    let deadline = started + timeout;
    let mut last_error: Option<String> = None;
    let mut tried = 0usize;
    for addr in addrs {
        tried += 1;
        let remaining = deadline.saturating_duration_since(Instant::now());
        if remaining.is_zero() {
            last_error.get_or_insert_with(|| "连接超时".to_string());
            break;
        }
        match TcpStream::connect_timeout(&addr, remaining) {
            Ok(stream) => {
                // 立刻关掉：探测只关心握手能否完成，不占用对端连接。
                drop(stream);
                return Ok(TcpProbe {
                    ok: true,
                    elapsed_ms: elapsed_ms(started),
                    error: None,
                });
            }
            Err(err) => last_error = Some(err.to_string()),
        }
    }

    if tried == 0 {
        return Err(format!("{host}:{port} 没有解析出可用地址"));
    }

    Ok(TcpProbe {
        ok: false,
        elapsed_ms: elapsed_ms(started),
        error: last_error,
    })
}

/// IPv4 排在 IPv6 前面。
///
/// Windows 解析 `localhost` 会先给出 `::1`；多数本地服务只监听 `127.0.0.1`，
/// 先试 `::1` 要等它失败（实测近 2s）才回退，按钮上就是「转两秒才变绿」。
/// IPv6-only 的主机没有 A 记录，排序后仍然只剩 v6 地址，不受影响。
fn order_addrs(mut addrs: Vec<SocketAddr>) -> Vec<SocketAddr> {
    addrs.sort_by_key(SocketAddr::is_ipv6);
    addrs
}

fn elapsed_ms(started: Instant) -> u64 {
    started.elapsed().as_millis().min(u64::MAX as u128) as u64
}

// ---------------------------------------------------------------------------
// cloudflared metrics `/ready` 探测
// ---------------------------------------------------------------------------

/// cloudflared metrics 端口 `/ready` 的探测结果。
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ReadyProbe {
    pub status: u16,
    pub ready_connections: u32,
    pub connector_id: Option<String>,
}

/// 探测本机 cloudflared metrics 端口的 `/ready`。
///
/// 只连 `127.0.0.1`，手写一条 HTTP/1.1 GET，不引入 HTTP 客户端依赖。
/// 连接失败、超时、响应不是 JSON 一律返回 `Err` —— 调用方必须把 `Err` 当成
/// 「这次探测不到」，**不能**当成「隧道不健康」，否则会把正在启动的进程误杀。
pub fn check_ready(port: u16, timeout_ms: u64) -> Result<ReadyProbe, String> {
    if port == 0 {
        return Err("metrics 端口无效".to_string());
    }
    let timeout = Duration::from_millis(clamp_timeout(timeout_ms));
    let addr = SocketAddr::from(([127, 0, 0, 1], port));
    let mut stream = TcpStream::connect_timeout(&addr, timeout)
        .map_err(|err| format!("连接 metrics 端口 127.0.0.1:{port} 失败: {err}"))?;
    stream.set_read_timeout(Some(timeout)).ok();
    stream.set_write_timeout(Some(timeout)).ok();
    let request = "GET /ready HTTP/1.1\r\nHost: 127.0.0.1\r\nAccept: application/json\r\nConnection: close\r\n\r\n";
    stream
        .write_all(request.as_bytes())
        .map_err(|err| format!("发送 /ready 请求失败: {err}"))?;
    let deadline = Instant::now() + timeout;
    let mut raw: Vec<u8> = Vec::with_capacity(512);
    let mut chunk = [0u8; 512];
    loop {
        if Instant::now() >= deadline || raw.len() >= 64 * 1024 {
            break;
        }
        match stream.read(&mut chunk) {
            Ok(0) => break,
            Ok(n) => raw.extend_from_slice(&chunk[..n]),
            Err(err) => {
                if raw.is_empty() {
                    return Err(format!("读取 /ready 响应失败: {err}"));
                }
                break;
            }
        }
    }
    parse_ready_response(&String::from_utf8_lossy(&raw))
}

/// 解析 `/ready` 的原始 HTTP 响应：状态码 + JSON 正文。
///
/// Go 的 metrics 服务可能回 chunked 正文，也可能是 HTTP/1.0（只有 `\n\n` 分隔、
/// 没有 Content-Length），所以这里两种分隔符都认，chunked 会先解码。
pub fn parse_ready_response(raw: &str) -> Result<ReadyProbe, String> {
    let (head, body) =
        split_head_body(raw).ok_or_else(|| "响应里没有 HTTP 头与正文的分隔".to_string())?;
    let status = head
        .lines()
        .next()
        .and_then(|line| line.split_whitespace().nth(1))
        .and_then(|code| code.parse::<u16>().ok())
        .ok_or_else(|| "响应状态行无法解析".to_string())?;
    let body = if head.to_ascii_lowercase().contains("transfer-encoding: chunked") {
        decode_chunked(body).ok_or_else(|| "chunked 正文不完整".to_string())?
    } else {
        body.to_string()
    };
    let value: serde_json::Value = serde_json::from_str(body.trim())
        .map_err(|err| format!("/ready 正文不是 JSON: {err}"))?;
    let ready_connections = value
        .get("readyConnections")
        .and_then(serde_json::Value::as_u64)
        .ok_or_else(|| "/ready 正文缺少 readyConnections".to_string())? as u32;
    let connector_id = value
        .get("connectorId")
        .and_then(serde_json::Value::as_str)
        .map(str::to_string);
    Ok(ReadyProbe {
        status,
        ready_connections,
        connector_id,
    })
}

fn split_head_body(raw: &str) -> Option<(&str, &str)> {
    if let Some((head, body)) = raw.split_once("\r\n\r\n") {
        return Some((head, body));
    }
    raw.split_once("\n\n")
}

/// 解码 chunked 正文；长度不完整时返回 `None`（按「探测失败」处理，不会误判）。
fn decode_chunked(body: &str) -> Option<String> {
    let mut rest = body.as_bytes();
    let mut out: Vec<u8> = Vec::new();
    loop {
        let newline = rest.iter().position(|byte| *byte == b'\n')?;
        let size_line = std::str::from_utf8(&rest[..newline]).ok()?;
        let size_text = size_line.split(';').next()?.trim();
        let size = usize::from_str_radix(size_text, 16).ok()?;
        rest = &rest[newline + 1..];
        if size == 0 {
            return Some(String::from_utf8_lossy(&out).into_owned());
        }
        if rest.len() < size {
            return None;
        }
        out.extend_from_slice(&rest[..size]);
        rest = &rest[size..];
        if rest.first() == Some(&b'\r') {
            rest = &rest[1..];
        }
        if rest.first() == Some(&b'\n') {
            rest = &rest[1..];
        } else {
            return None;
        }
    }
}


#[cfg(test)]
mod tests {
    use super::*;
    use std::net::TcpListener;

    #[test]
    fn clamps_timeout_to_safe_range() {
        assert_eq!(clamp_timeout(0), MIN_TIMEOUT_MS);
        assert_eq!(clamp_timeout(1), MIN_TIMEOUT_MS);
        assert_eq!(clamp_timeout(3_000), 3_000);
        assert_eq!(clamp_timeout(u64::MAX), MAX_TIMEOUT_MS);
    }

    #[test]
    fn rejects_empty_host_and_zero_port() {
        assert!(check("   ", 8080, 1_000).is_err());
        assert_eq!(
            check("127.0.0.1", 0, 1_000).unwrap_err(),
            "port 必须在 1..=65535 之间"
        );
    }

    #[test]
    fn connects_to_listening_socket() {
        // 只 bind 不 accept：TCP 握手在 backlog 里就能完成，正好验证成功路径。
        let listener = TcpListener::bind(("127.0.0.1", 0)).expect("bind listener");
        let port = listener.local_addr().expect("listener addr").port();

        let probe = check("127.0.0.1", port, 2_000).expect("probe result");
        assert!(probe.ok, "监听中的端口应该可达: {probe:?}");
        assert!(probe.error.is_none(), "可达时不应带 error: {probe:?}");
        drop(listener);
    }

    #[test]
    fn reports_closed_port_as_unreachable() {
        // 先占一个端口再释放，保证这个端口上确实没有监听者。
        let listener = TcpListener::bind(("127.0.0.1", 0)).expect("bind listener");
        let port = listener.local_addr().expect("listener addr").port();
        drop(listener);

        let probe = check("127.0.0.1", port, 1_000).expect("probe result");
        assert!(!probe.ok, "没有监听的端口不应可达: {probe:?}");
        assert!(probe.error.is_some(), "不可达时应带 error: {probe:?}");
    }

    #[test]
    fn ipv4_addresses_are_tried_first() {
        let v6: SocketAddr = "[::1]:6185".parse().expect("v6 addr");
        let v4: SocketAddr = "127.0.0.1:6185".parse().expect("v4 addr");
        let ordered = order_addrs(vec![v6, v4]);
        assert!(ordered[0].is_ipv4(), "第一个应尝试 IPv4: {ordered:?}");
        assert!(ordered[1].is_ipv6());
    }

    #[test]
    fn localhost_reaches_ipv4_only_listener() {
        // 只监听 127.0.0.1 的端口，用 localhost 也应可达（依赖上面的排序）。
        let listener = TcpListener::bind(("127.0.0.1", 0)).expect("bind listener");
        let port = listener.local_addr().expect("listener addr").port();

        let probe = check("localhost", port, 2_000).expect("probe result");
        assert!(probe.ok, "localhost 应能连上只监听 IPv4 的端口: {probe:?}");
        drop(listener);
    }

    #[test]
    fn trimmed_host_is_accepted() {
        let listener = TcpListener::bind(("127.0.0.1", 0)).expect("bind listener");
        let port = listener.local_addr().expect("listener addr").port();

        let probe = check("  127.0.0.1 ", port, 2_000).expect("probe result");
        assert!(probe.ok, "两侧空白应被 trim: {probe:?}");
    }

    #[test]
    fn parses_ready_response_with_connections() {
        let raw = "HTTP/1.1 200 OK\r\nContent-Type: application/json\r\n\r\n{\"status\":200,\"readyConnections\":4,\"connectorId\":\"ded00709-2549-4932-b795-b086ae9fd4c0\"}";
        let probe = parse_ready_response(raw).expect("parse");
        assert_eq!(probe.status, 200);
        assert_eq!(probe.ready_connections, 4);
        assert_eq!(
            probe.connector_id.as_deref(),
            Some("ded00709-2549-4932-b795-b086ae9fd4c0")
        );
    }

    #[test]
    fn parses_ready_response_without_connections() {
        // 卡死现场的真实响应：进程活着、metrics 在听，但边缘连接数为 0。
        let raw = "HTTP/1.1 503 Service Unavailable\r\n\r\n{\"status\":503,\"readyConnections\":0,\"connectorId\":\"798df9a7-1111-2222-3333-444455556666\"}";
        let probe = parse_ready_response(raw).expect("parse");
        assert_eq!(probe.status, 503);
        assert_eq!(probe.ready_connections, 0);
    }

    #[test]
    fn rejects_ready_response_without_json_body() {
        assert!(parse_ready_response("HTTP/1.1 200 OK\r\n\r\nnot json").is_err());
        assert!(parse_ready_response("HTTP/1.1 200 OK\r\n\r\n{\"status\":200}").is_err());
        assert!(parse_ready_response("garbage").is_err());
    }

    #[test]
    fn check_ready_errors_on_closed_port() {
        let listener = TcpListener::bind(("127.0.0.1", 0)).expect("bind listener");
        let port = listener.local_addr().expect("addr").port();
        drop(listener);
        // 端口没人听 = 探测不到，绝不能被当成「不健康」。
        assert!(check_ready(port, 500).is_err());
        assert!(check_ready(0, 500).is_err());
    }

    #[test]
    fn check_ready_reads_live_response() {
        let listener = TcpListener::bind(("127.0.0.1", 0)).expect("bind listener");
        let port = listener.local_addr().expect("addr").port();
        let handle = std::thread::spawn(move || {
            let (mut stream, _) = listener.accept().expect("accept");
            let mut buf = [0u8; 256];
            let _ = stream.read(&mut buf);
            let body = "{\"status\":200,\"readyConnections\":2,\"connectorId\":\"abc\"}";
            let response = format!(
                "HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{}",
                body.len(),
                body
            );
            let _ = stream.write_all(response.as_bytes());
        });
        let probe = check_ready(port, 2_000).expect("probe");
        assert_eq!(probe.ready_connections, 2);
        assert_eq!(probe.connector_id.as_deref(), Some("abc"));
        handle.join().expect("server thread");
    }

    #[test]
    fn parses_chunked_ready_response() {
        let raw = "HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nTransfer-Encoding: chunked\r\n\r\n37\r\n{\"status\":200,\"readyConnections\":4,\"connectorId\":\"abc\"}\r\n0\r\n\r\n";
        let probe = parse_ready_response(raw).expect("parse");
        assert_eq!(probe.status, 200);
        assert_eq!(probe.ready_connections, 4);
        assert_eq!(probe.connector_id.as_deref(), Some("abc"));
    }

    #[test]
    fn rejects_incomplete_chunked_body() {
        let raw = "HTTP/1.1 200 OK\r\nTransfer-Encoding: chunked\r\n\r\n4a\r\n{\"status\":200";
        assert!(parse_ready_response(raw).is_err());
    }

    #[test]
    fn parses_http10_style_response_without_crlf_separator() {
        let raw = "HTTP/1.0 503 Service Unavailable\nContent-Type: application/json\n\n{\"status\":503,\"readyConnections\":0,\"connectorId\":\"abc\"}";
        let probe = parse_ready_response(raw).expect("parse");
        assert_eq!(probe.status, 503);
        assert_eq!(probe.ready_connections, 0);
    }
}
