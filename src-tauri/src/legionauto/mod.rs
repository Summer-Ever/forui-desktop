//! LegionAuto：真实电源/电量读数、真实事件流与日志、规则执行。
//!
//! 设计约束（与 `assetvault` 一致）：不新增除 `windows-sys` 之外的依赖、
//! 不启动 PowerShell/WMI 子进程来读数、做不到的能力如实报 false。
//!
//! 模块分工：
//! - `types`：与前端 `src/apps/legion/types.ts` 对应的 serde 契约
//! - `win`：Win32 原生读数（电池/前台窗口/注册表/时间/静默子进程）
//! - `power`：电源模式解析（厂商注册表优先，Windows 叠加层回退）
//! - `store`：`%APPDATA%\com.forui.tauri\legionauto` 持久化
//! - `rules`：规则命中与动作执行
//! - `sampler`：后台采样线程（真实变化才落盘）
//! - `commands`：16 个 Tauri 命令

pub mod commands;
pub mod kbd;
pub mod power;
pub mod rules;
pub mod sampler;
pub mod store;
pub mod types;
pub mod win;
pub mod vendor;
