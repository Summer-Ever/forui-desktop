//! TunnelDeck 后端（Cloudflare Tunnel 管理）。
//!
//! 设计约束（与交付报告一致）：
//! - `td_snapshot` 是便宜操作：进程状态 / cloudflared 探测 / 日志尾部均带 2s 缓存，
//!   不做目录扫描，不每次起进程。
//! - 隧道数据落 `%APPDATA%\TunnelDeck\{tunnels.json, settings.json}`，
//!   cloudflared 配置写 `%APPDATA%\TunnelDeck\tunnels\<name>.yml`，日志写
//!   `%APPDATA%\TunnelDeck\logs\<name>.log`。
//! - cloudflared 子进程带 CREATE_NO_WINDOW；stdout/stderr 由两条读取线程按行
//!   追加到日志文件（带 ISO 时间戳 + stream 前缀），`td_read_log` 只读尾部。
//! - `td_login_cloudflare` 按契约返回「未实现」，不起子进程、不伪造成功。
//! - `runtime` 负责启动自启 / 自动重连 / 关闭到托盘策略；`login_item` 负责
//!   `launch_at_login` 的 HKCU Run 项（reg.exe 子进程，不新增依赖）。

pub mod commands;
pub mod detect;
pub mod import;
#[cfg(windows)]
pub mod limited;
pub mod login_item;
pub mod logs;
pub mod managed;
pub mod probe;
pub mod process;
pub mod runtime;
pub mod store;
pub mod types;
