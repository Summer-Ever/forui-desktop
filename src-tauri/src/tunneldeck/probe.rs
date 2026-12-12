//! 路由可达性探测：对 service 里的 `host:port` 做一次 TCP 握手。
//!
//! 只完成 TCP 连接，不发 HTTP 请求 —— 目的只是回答「这个本地端口有没有进程
//! 在监听」，与对端讲什么协议无关。超时夹在 [`MIN_TIMEOUT_MS`]..=[`MAX_TIMEOUT_MS`]：
//! 太小在冷启动的机器上会误报不可达，太大又会让界面按钮长时间转圈。

use std::net::{SocketAddr, TcpStream, ToSocketAddrs};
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
}
