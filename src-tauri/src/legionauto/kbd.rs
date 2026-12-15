//! KbdLightService reports controller state, not a physical brightness measurement.
use serde_json::{Value, json};
use std::{io::{Read, Write}, net::TcpStream, sync::Mutex, time::{Duration, Instant}};

fn request(patch: Option<Value>) -> Result<Value, String> {
    let timeout = Duration::from_millis(if patch.is_some() { 5000 } else { 650 });
    let deadline = Instant::now() + timeout;
    let mut socket = TcpStream::connect_timeout(&([127, 0, 0, 1], 3820).into(), timeout)
        .map_err(|_| "无法连接本机 KbdLightService")?;
    let (method, body) = match patch {
        Some(value) => ("POST /api/set", value.to_string()),
        None => ("GET /api/state", String::new()),
    };
    // HTTP/1.0 asks the local Node service for a close-delimited response.
    socket.set_write_timeout(Some(timeout)).map_err(|e| e.to_string())?;
    write!(socket, "{method} HTTP/1.0\r\nHost: 127.0.0.1:3820\r\nConnection: close\r\nContent-Type: application/json\r\nContent-Length: {}\r\n\r\n{body}", body.len()).map_err(|e| e.to_string())?;
    let mut bytes = Vec::new();
    let mut buf = [0; 2048];
    loop {
        let remaining = deadline.checked_duration_since(Instant::now()).ok_or("键盘服务超时")?;
        socket.set_read_timeout(Some(remaining)).map_err(|e| e.to_string())?;
        let count = socket.read(&mut buf).map_err(|e| e.to_string())?;
        if count == 0 { break; }
        if bytes.len() + count > 65536 { return Err("键盘服务响应过大".into()); }
        bytes.extend_from_slice(&buf[..count]);
    }
    let raw = std::str::from_utf8(&bytes).map_err(|_| "键盘服务编码错误")?;
    let (head, body) = raw.split_once("\r\n\r\n").ok_or("键盘服务响应不完整")?;
    let value: Value = serde_json::from_str(body).map_err(|_| "键盘服务响应无效")?;
    if head.split_whitespace().nth(1) != Some("200") || value["ok"] != true {
        return Err(value["error"].as_str().unwrap_or("键盘服务拒绝请求").to_string());
    }
    Ok(value)
}

pub fn status() -> Result<(bool, u32, Option<String>), String> {
    let v = request(None)?;
    let state = &v["state"];
    let level = state["brightness"].as_u64().filter(|n| *n <= 4).ok_or("键盘服务亮度无效")?;
    let effect = state["effectId"].as_u64().ok_or("键盘服务灯效无效")?;
    Ok((effect != 0 && level > 0, level as u32, v["lastError"].as_str().map(String::from)))
}

fn verify(v: &Value, level: u32) -> Result<String, String> {
    let (effect, report) = if level == 0 {
        (0, "07 00 05 00 07 00 00 00".to_string())
    } else {
        (1, format!("07 01 05 {level:02x} 08 f8 e7 1c"))
    };
    if v["ok"] != true || v["state"]["effectId"] != effect || v["state"]["brightness"] != level
        || v["report"].as_str() != Some(report.as_str()) {
        return Err("键盘服务未确认目标灯效或亮度".into());
    }
    Ok(format!("键盘服务已确认亮度 {level}"))
}

pub fn set(on: bool, brightness: u32) -> Result<String, String> {
    static WRITE: Mutex<()> = Mutex::new(());
    let _guard = WRITE.lock().map_err(|_| "键盘服务写入异常")?;
    let level = if on { brightness.clamp(1, 4) } else { 0 };
    let effect = if on { "常亮" } else { "关闭" };
    let result = request(Some(json!({"effect":effect,"brightness":level,"speed":5})))?;
    verify(&result, level)
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn require_confirmed_report() {
        let mut v = json!({"ok":true,"state":{"effectId":1,"brightness":4}});
        assert!(verify(&v, 4).is_err());
        v["report"] = json!("07 01 05 04 08 f8 e7 1c");
        assert!(verify(&v, 4).is_ok());
        assert!(verify(&v, 2).is_err());
        v["ok"] = json!(false);
        assert!(verify(&v, 4).is_err());
        assert!(verify(&json!({"ok":true,"state":{"effectId":0,"brightness":0},"report":"07 00 05 00 07 00 00 00"}), 0).is_ok());
    }
    #[test]
    #[ignore = "read-only local service check"]
    fn local_service_snapshot() { println!("{:?}", status().unwrap()); }
}
