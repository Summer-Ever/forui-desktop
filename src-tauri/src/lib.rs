use serde::{Deserialize, Serialize};
use std::io::Write;
use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::mpsc::{self, RecvTimeoutError, Sender};
use std::sync::{Mutex, OnceLock};
use std::time::Duration;
use tauri::menu::{Menu, MenuItem};
use tauri::tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent};
use tauri::{AppHandle, LogicalPosition, LogicalSize, Manager, Theme, WebviewWindow};

mod assetvault;
pub mod instance;
mod install_location;
pub mod legionauto;
mod session_events;
mod tunneldeck;

// 窗口生命周期约定：关闭主窗口的语义由 TunnelDeck 设置 `close_to_tray` 决定。
// true（默认）保持历史行为：CloseRequested 中 prevent_close + hide，进程常驻；
// false 则关闭按钮 = 直接退出，并与托盘「退出」共用 exit_app()（先同步写窗口
// 状态，再 app.exit(0)）。命令行 `--tray` 表示启动后直接隐藏到托盘。
//
// 窗口尺寸记忆也在本文件：状态文件 app_config_dir()/window-state.json（逻辑像素），
// 启动时在 win.show() 之前恢复，Resized/Moved 事件 500ms 防抖写盘，最小化不写。
//
// 开机自启 + 静默启动设置（任务三）：自启项统一由 `tunneldeck::login_item`
// 实现（HKCU\...\Run 下值名固定为 "ForuiDesktop"，数据为 `"<exe>" --autostart`），
// 设置页与 TunnelDeck 的 td_set_auto_start 共用同一个开关；静默开关持久化在
// app_config_dir()/app-settings.json；命令为 settings_get / settings_set_autostart /
// settings_set_silent。

/// 退出已经发起时置 true，CloseRequested 不再拦截（重复退出直接忽略）。
static QUITTING: AtomicBool = AtomicBool::new(false);

// ===== 后台线程生命周期（统一停止信号） =====
// 进程内后台线程：窗口状态防抖写盘线程、AssetVault 监听线程、LegionAuto 采样线程、
// 会话事件消费线程。隐藏到托盘只「暂停轮询」，退出时才真正停止并尽量 join。
/// 统一停止信号：置 true 后所有受管后台线程自行退出。
static SHUTDOWN: AtomicBool = AtomicBool::new(false);
/// 停止信号已广播（幂等，避免 exit_app 与 RunEvent::Exit 各广播一次）。
static SHUTDOWN_SIGNALED: AtomicBool = AtomicBool::new(false);
/// 单个线程的 join 超时；超时只记日志，绝不卡死退出。
const JOIN_TIMEOUT: Duration = Duration::from_millis(1500);
/// 窗口状态防抖写盘线程的句柄，供退出路径 join。
static SAVER_HANDLE: OnceLock<Mutex<Option<std::thread::JoinHandle<()>>>> = OnceLock::new();

/// 广播统一停止信号（只置位，不阻塞）：可从 UI 线程安全调用。
fn signal_background_shutdown() {
  if SHUTDOWN_SIGNALED.swap(true, Ordering::SeqCst) {
    return;
  }
  SHUTDOWN.store(true, Ordering::SeqCst);
  assetvault::watch::stop_all();
  legionauto::sampler::stop();
  eprintln!("[forui] 后台停止信号已广播");
}

/// 带超时 join：超时只记日志，由进程退出回收，避免退出卡死。
fn join_with_timeout(handle: std::thread::JoinHandle<()>, name: &str) {
  let (tx, rx) = mpsc::channel();
  let spawned = std::thread::Builder::new()
    .name(format!("{name}-join"))
    .spawn(move || {
      let _ = tx.send(handle.join().is_ok());
    });
  if spawned.is_err() {
    eprintln!("[forui] {name}: join 线程创建失败，交由进程退出回收");
    return;
  }
  match rx.recv_timeout(JOIN_TIMEOUT) {
    Ok(true) => eprintln!("[forui] {name} 线程已停止"),
    Ok(false) => eprintln!("[forui] {name} 线程 join 时 panic"),
    Err(_) => eprintln!(
      "[forui] {name} 线程等待 {} ms 未退出，交由进程退出回收",
      JOIN_TIMEOUT.as_millis()
    ),
  }
}

/// 停止并回收后台线程；只在 RunEvent::Exit 调用（不在 UI 事件里阻塞）。
fn shutdown_background_threads() {
  signal_background_shutdown();
  session_events::shutdown();
  if let Some(slot) = SAVER_HANDLE.get() {
    if let Ok(mut guard) = slot.lock() {
      if let Some(handle) = guard.take() {
        join_with_timeout(handle, "forui-window-state");
      }
    }
  }
  legionauto::sampler::join_timeout(JOIN_TIMEOUT);
}

/// 隐藏到托盘时暂停后台轮询，窗口重新显示时恢复（线程本身保留）。
fn set_background_paused(paused: bool) {
  assetvault::watch::set_paused(paused);
  legionauto::sampler::set_paused(paused);
  eprintln!(
    "[forui] 后台轮询{}（assetvault watch / legionauto sampler）",
    if paused { "已暂停" } else { "已恢复" }
  );
}

/// 崩溃日志固定写到 %LOCALAPPDATA%\Forui\crash.log；LOCALAPPDATA 缺失时仅 stderr。
fn crash_log_path() -> Option<std::path::PathBuf> {
  std::env::var_os("LOCALAPPDATA").map(|base| std::path::PathBuf::from(base).join("Forui").join("crash.log"))
}

/// 只保留与 forui/app_lib 相关的栈帧，最多 30 行；全无匹配则退化为前 15 行。
fn backtrace_summary() -> String {
  let text = std::backtrace::Backtrace::force_capture().to_string();
  let mut picked: Vec<&str> = text
    .lines()
    .filter(|line| line.contains("forui") || line.contains("app_lib"))
    .take(30)
    .collect();
  if picked.is_empty() {
    picked = text.lines().take(15).collect();
  }
  picked.join("\n")
}

fn append_crash_log(record: &str) {
  let Some(path) = crash_log_path() else {
    return;
  };
  if let Some(dir) = path.parent() {
    let _ = std::fs::create_dir_all(dir);
  }
  match std::fs::OpenOptions::new().create(true).append(true).open(&path) {
    Ok(mut file) => {
      let _ = file.write_all(record.as_bytes());
      let _ = file.flush();
    }
    Err(err) => eprintln!("[forui] crash log write failed ({}): {err}", path.display()),
  }
}

/// 把 panic 消息、location 和 backtrace 摘要追加到 crash.log，并在 stderr 留一份。
/// 只用 std，不引入新依赖，也不弹 MessageBox（无头场景不会卡在对话框上）。
fn install_panic_hook() {
  std::panic::set_hook(Box::new(|info| {
    let location = info
      .location()
      .map(|l| format!("{}:{}:{}", l.file(), l.line(), l.column()))
      .unwrap_or_else(|| "<unknown>".to_string());
    let payload = info
      .payload()
      .downcast_ref::<&str>()
      .map(|s| (*s).to_string())
      .or_else(|| info.payload().downcast_ref::<String>().cloned())
      .unwrap_or_else(|| "<non-string panic payload>".to_string());
    let thread = std::thread::current().name().unwrap_or("<unnamed>").to_string();
    let ts_unix = std::time::SystemTime::now()
      .duration_since(std::time::UNIX_EPOCH)
      .map(|d| d.as_millis())
      .unwrap_or(0);
    let record = format!(
      "\n===== Forui crash =====\nts_unix_ms={ts_unix}\nthread={thread}\nlocation={location}\npayload={payload}\nbacktrace:\n{}\n",
      backtrace_summary()
    );
    append_crash_log(&record);
    eprintln!("{record}");
  }));
}

/// 窗口重新显示时恢复后台轮询；退出流程中不再恢复。
/// 单实例唤醒（instance.rs）让窗口重新可见时也走这里，避免绕过 show_main_window
/// 后 assetvault watch / legionauto sampler 一直停在托盘暂停状态。
pub(crate) fn resume_background_pollers() {
  if !SHUTDOWN.load(Ordering::SeqCst) {
    set_background_paused(false);
  }
}

static SESSION_LOCKED: AtomicBool = AtomicBool::new(false);

fn render_allowed(locked: bool, visible: bool, minimized: bool) -> bool {
    !locked && visible && !minimized
}

// Only change the child controller. Never show a hidden parent on unlock.
pub(crate) fn sync_rendering(win: &tauri::WebviewWindow) {
    #[cfg(windows)]
    {
        let enabled = render_allowed(
            SESSION_LOCKED.load(Ordering::Acquire),
            win.is_visible().unwrap_or(true),
            win.is_minimized().unwrap_or(false),
        );
        if let Err(err) = win.with_webview(move |view| unsafe {
            if let Err(err) = view.controller().SetIsVisible(enabled) {
                eprintln!("[render] SetIsVisible: {err}");
            }
        }) {
            eprintln!("[render] {err}");
        }
    }
}

#[test]
fn render_only_in_visible_unlocked_window() {
    for bits in 0..8 {
        assert_eq!(render_allowed(bits & 1 != 0, bits & 2 != 0, bits & 4 != 0), bits == 2);
    }
}

/// 显示并聚焦主窗口；托盘左键与菜单「打开主界面」共用。
fn show_main_window(app: &tauri::AppHandle) {
  if let Some(win) = app.get_webview_window("main") {
    let _ = win.unminimize();
    let _ = win.show();
    sync_rendering(&win);
    let _ = win.set_focus();
  }
  // 窗口重新显示：恢复被隐藏到托盘时暂停的后台轮询（退出流程中不再恢复）。
  resume_background_pollers();
}

/// 统一退出路径：托盘「退出」与 `close_to_tray=false` 的关窗都走这里。
///
/// 顺序按规格固定：先同步写一次窗口状态，再 app.exit(0)；`QUITTING` 做幂等，
/// 防止关闭窗口与托盘退出在同一瞬间各退一次。cloudflared 子进程用“强制、
/// 不等待”的方式收掉（`shutdown_all_processes_now`）：退出时窗口已经在关，
/// 再等优雅关闭 2-3 秒就是用户感知到的“托盘退出慢”。`RunEvent::Exit` 里
/// 还会用原 `shutdown_all_processes` 兜一次（那时进程表已空，是无害的）。
fn exit_app(app: &tauri::AppHandle) {
  if QUITTING.swap(true, Ordering::SeqCst) {
    return;
  }
  let started = std::time::Instant::now();
  eprintln!("[forui] exit_app -> 同步写窗口状态并 app.exit(0)");
  if let Some(win) = app.get_webview_window("main") {
    write_window_state(app, &win);
  }
  tunneldeck::commands::shutdown_all_processes_now();
  // 广播统一停止信号（只置位，不阻塞 UI 线程）；真正的 join 在 RunEvent::Exit。
  // 必须在写完窗口状态之后广播，避免防抖写盘线程与本次同步写盘竞争。
  signal_background_shutdown();
  eprintln!(
    "[forui] exit_app: 强制结束 cloudflared 用时 {} ms",
    started.elapsed().as_millis()
  );
  app.exit(0);
}

// ===== 窗口尺寸/位置记忆（任务一） =====
// 状态文件：app_config_dir()/window-state.json，逻辑像素。
// 启动时在 win.show() 之前恢复（最大化：先 set_size 再 maximize），
// Resized/Moved 事件 500ms 防抖写盘，CloseRequested 同步写一次，最小化跳过。

#[derive(Debug, Clone, Copy, Serialize, Deserialize)]
struct WindowState {
  width: f64,
  height: f64,
  x: i32,
  y: i32,
  #[serde(default)]
  maximized: bool,
}

/// 最近一次“非最大化”的窗口几何（逻辑像素）。最大化时也用它写盘，
/// 这样下次还原成小窗口时不会拿到最大化后的尺寸。
#[derive(Debug, Clone, Copy)]
struct NormalGeometry {
  width: f64,
  height: f64,
  x: i32,
  y: i32,
}

static LAST_NORMAL: Mutex<Option<NormalGeometry>> = Mutex::new(None);
/// 防抖写盘：Resized/Moved 只投递信号，后台线程在最后一次事件 500ms 后落盘。
static SAVE_TX: OnceLock<Sender<()>> = OnceLock::new();
const SAVE_DEBOUNCE: Duration = Duration::from_millis(500);

fn window_state_path(app: &AppHandle) -> Option<PathBuf> {
  match app.path().app_config_dir() {
    Ok(dir) => Some(dir.join("window-state.json")),
    Err(err) => {
      eprintln!("[forui] window-state: app_config_dir unavailable: {err}");
      None
    }
  }
}

/// 当前窗口几何换算成逻辑像素；尺寸非法（0 等）返回 None，避免写坏状态文件。
fn logical_geometry(win: &WebviewWindow<tauri::Wry>) -> Option<NormalGeometry> {
  let scale = win.scale_factor().ok()?;
  if !(scale > 0.0) {
    return None;
  }
  let size = win.inner_size().ok()?.to_logical::<f64>(scale);
  let pos = win.outer_position().ok()?.to_logical::<i32>(scale);
  if size.width < 1.0 || size.height < 1.0 {
    return None;
  }
  Some(NormalGeometry {
    width: size.width,
    height: size.height,
    x: pos.x,
    y: pos.y,
  })
}

/// 判断几何是否“铺满当前显示器工作区”（最大化窗口在无边框实现下 inner_size 恰好等于工作区）。
/// 这是 is_maximized() 之外的第二道防线：绝不把最大化尺寸当成“上次小窗尺寸”写盘。
fn geometry_fills_work_area(win: &WebviewWindow<tauri::Wry>, geo: &NormalGeometry) -> bool {
  let Ok(Some(monitor)) = win.current_monitor() else {
    return false;
  };
  let scale = monitor.scale_factor();
  if !(scale > 0.0) {
    return false;
  }
  let work = monitor.work_area();
  let work_w = work.size.width as f64 / scale;
  let work_h = work.size.height as f64 / scale;
  geo.width >= work_w - 2.0 && geo.height >= work_h - 2.0
}

/// 读状态文件。文件不存在返回 None（保持 tauri.conf 的默认尺寸与 center:true）。
fn read_window_state(app: &AppHandle) -> Option<WindowState> {
  let path = window_state_path(app)?;
  let raw = match std::fs::read_to_string(&path) {
    Ok(raw) => raw,
    Err(err) => {
      if err.kind() != std::io::ErrorKind::NotFound {
        eprintln!("[forui] window-state read failed ({}): {err}", path.display());
      }
      return None;
    }
  };
  match serde_json::from_str::<WindowState>(&raw) {
    Ok(state) if state.width >= 1.0 && state.height >= 1.0 => Some(state),
    Ok(state) => {
      eprintln!(
        "[forui] window-state ignored: non-positive size {}x{}",
        state.width, state.height
      );
      None
    }
    Err(err) => {
      eprintln!("[forui] window-state parse failed ({}): {err}", path.display());
      None
    }
  }
}

/// 记录的位置（逻辑像素）是否落在某个显示器工作区内。
/// 工作区是物理像素，按该屏缩放因子换算；同时接受“值本来就是物理像素”的情况。
fn position_is_on_screen(app: &AppHandle, x: i32, y: i32) -> bool {
  let monitors = match app.available_monitors() {
    Ok(monitors) => monitors,
    Err(err) => {
      eprintln!("[forui] window-state: available_monitors failed: {err}");
      return false;
    }
  };
  for monitor in &monitors {
    let work = monitor.work_area();
    let left = work.position.x as f64;
    let top = work.position.y as f64;
    let right = left + work.size.width as f64;
    let bottom = top + work.size.height as f64;
    for scale in [monitor.scale_factor(), 1.0] {
      let px = x as f64 * scale;
      let py = y as f64 * scale;
      if px >= left && px <= right && py >= top && py <= bottom {
        return true;
      }
    }
  }
  false
}

/// 启动时恢复窗口尺寸/位置/最大化状态；必须在 win.show() 之前调用。
fn restore_window_state(win: &WebviewWindow<tauri::Wry>, app: &AppHandle) {
  let Some(state) = read_window_state(app) else {
    return;
  };
  if let Err(err) = win.set_size(LogicalSize::new(state.width, state.height)) {
    eprintln!("[forui] window-state set_size failed: {err}");
  }
  if let Ok(mut slot) = LAST_NORMAL.lock() {
    *slot = Some(NormalGeometry {
      width: state.width,
      height: state.height,
      x: state.x,
      y: state.y,
    });
  }
  if position_is_on_screen(app, state.x, state.y) {
    if let Err(err) = win.set_position(LogicalPosition::new(state.x, state.y)) {
      eprintln!("[forui] window-state set_position failed: {err}");
    }
  } else {
    eprintln!(
      "[forui] window-state position ({}, {}) is off-screen -> keep centered",
      state.x, state.y
    );
  }
  if state.maximized {
    if let Err(err) = win.maximize() {
      eprintln!("[forui] window-state maximize failed: {err}");
    }
  }
  eprintln!(
    "[forui] window-state restored: {}x{} at ({}, {}) maximized={}",
    state.width, state.height, state.x, state.y, state.maximized
  );
}

/// 同步写盘：最小化时直接跳过（几何不可信，别用 0×0 覆盖好值）。
fn write_window_state(app: &AppHandle, win: &WebviewWindow<tauri::Wry>) {
  if win.is_minimized().unwrap_or(false) {
    return;
  }
  let maximized = win.is_maximized().unwrap_or(false);
  if !maximized {
    let Some(geo) = logical_geometry(win) else {
      eprintln!("[forui] window-state skipped: empty geometry");
      return;
    };
    if geometry_fills_work_area(win, &geo) {
      // 兜底：保留上一次真正的非最大化尺寸，不把铺满工作区的尺寸写进“上次小窗”。
      eprintln!(
        "[forui] window-state: {}x{} fills work area, keeping previous normal size",
        geo.width, geo.height
      );
    } else if let Ok(mut slot) = LAST_NORMAL.lock() {
      *slot = Some(geo);
    }
  }
  let remembered = LAST_NORMAL.lock().ok().and_then(|slot| *slot);
  let Some(geo) = remembered.or_else(|| logical_geometry(win)) else {
    eprintln!("[forui] window-state skipped: no usable geometry");
    return;
  };
  let state = WindowState {
    width: geo.width,
    height: geo.height,
    x: geo.x,
    y: geo.y,
    maximized,
  };
  let Some(path) = window_state_path(app) else {
    return;
  };
  if let Some(dir) = path.parent() {
    if let Err(err) = std::fs::create_dir_all(dir) {
      eprintln!("[forui] window-state mkdir failed ({}): {err}", dir.display());
      return;
    }
  }
  let Ok(json) = serde_json::to_string_pretty(&state) else {
    eprintln!("[forui] window-state serialize failed");
    return;
  };
  match std::fs::write(&path, json.as_bytes()) {
    Ok(()) => eprintln!(
      "[forui] window-state saved: {}x{} at ({}, {}) maximized={} -> {}",
      state.width, state.height, state.x, state.y, state.maximized, path.display()
    ),
    Err(err) => eprintln!("[forui] window-state write failed ({}): {err}", path.display()),
  }
}

/// 后台防抖写盘线程：事件停止 500ms 后才真正写文件。
fn spawn_window_state_saver(app: AppHandle) {
  let (tx, rx) = mpsc::channel::<()>();
  if SAVE_TX.set(tx).is_err() {
    return; // setup 只跑一次
  }
  let spawned = std::thread::Builder::new()
    .name("forui-window-state".to_string())
    .spawn(move || {
      // 每 250ms 醒一次检查统一停止信号；停止后不再写盘并退出线程。
      while !SHUTDOWN.load(Ordering::SeqCst) {
        match rx.recv_timeout(Duration::from_millis(250)) {
          Ok(()) => {}
          Err(RecvTimeoutError::Timeout) => continue,
          Err(RecvTimeoutError::Disconnected) => return,
        }
        loop {
          match rx.recv_timeout(SAVE_DEBOUNCE) {
            Ok(()) => continue,
            Err(RecvTimeoutError::Timeout) => break,
            Err(RecvTimeoutError::Disconnected) => return,
          }
        }
        if SHUTDOWN.load(Ordering::SeqCst) {
          return;
        }
        if let Some(win) = app.get_webview_window("main") {
          write_window_state(&app, &win);
        }
      }
    });
  match spawned {
    Ok(handle) => {
      let slot = SAVER_HANDLE.get_or_init(|| Mutex::new(None));
      if let Ok(mut guard) = slot.lock() {
        *guard = Some(handle);
      }
    }
    Err(err) => eprintln!("[forui] window-state saver thread spawn failed: {err}"),
  }
}

fn schedule_window_state_save() {
  if let Some(tx) = SAVE_TX.get() {
    let _ = tx.send(());
  }
}

// ===== 设置：开机自启 + 静默启动（任务三） =====
// 自启开关以注册表 HKCU\...\Run 为准（settings_get 每次实时读，不做内存缓存）；
// 静默启动开关持久化在 app_config_dir()/app-settings.json（{"silentStart":bool}），
// 与 window-state.json 分开存放，互不影响。所有写盘失败只 eprintln!，不 panic。

#[derive(Debug, Clone, Copy, Default, Serialize, Deserialize)]
struct AppSettings {
  #[serde(rename = "silentStart", default)]
  silent_start: bool,
}

#[derive(Debug, Clone, Copy, Serialize)]
struct SettingsSnapshot {
  autostart: bool,
  #[serde(rename = "silentStart")]
  silent_start: bool,
}

fn app_settings_path(app: &AppHandle) -> Option<PathBuf> {
  match app.path().app_config_dir() {
    Ok(dir) => Some(dir.join("app-settings.json")),
    Err(err) => {
      eprintln!("[forui] app-settings: app_config_dir unavailable: {err}");
      None
    }
  }
}

fn read_app_settings(app: &AppHandle) -> AppSettings {
  let Some(path) = app_settings_path(app) else {
    return AppSettings::default();
  };
  let raw = match std::fs::read_to_string(&path) {
    Ok(raw) => raw,
    Err(err) => {
      if err.kind() != std::io::ErrorKind::NotFound {
        eprintln!("[forui] app-settings read failed ({}): {err}", path.display());
      }
      return AppSettings::default();
    }
  };
  match serde_json::from_str::<AppSettings>(&raw) {
    Ok(settings) => settings,
    Err(err) => {
      eprintln!("[forui] app-settings parse failed ({}): {err}", path.display());
      AppSettings::default()
    }
  }
}

fn save_app_settings(app: &AppHandle, settings: AppSettings) {
  let Some(path) = app_settings_path(app) else {
    return;
  };
  if let Some(dir) = path.parent() {
    if let Err(err) = std::fs::create_dir_all(dir) {
      eprintln!("[forui] app-settings mkdir failed ({}): {err}", dir.display());
      return;
    }
  }
  let Ok(json) = serde_json::to_string_pretty(&settings) else {
    eprintln!("[forui] app-settings serialize failed");
    return;
  };
  match std::fs::write(&path, json.as_bytes()) {
    Ok(()) => eprintln!(
      "[forui] app-settings saved: silentStart={} -> {}",
      settings.silent_start,
      path.display()
    ),
    Err(err) => eprintln!("[forui] app-settings write failed ({}): {err}", path.display()),
  }
}

/// 实时读注册表（唯一实现见 `tunneldeck::login_item`，值名固定 ForuiDesktop）。
fn autostart_enabled() -> bool {
  tunneldeck::login_item::enabled()
}

/// 写/删注册表自启项，统一委托 `tunneldeck::login_item`。
/// debug 构建拒绝写入，避免把 target\debug\forui_tauri.exe 塞进用户注册表。
fn set_autostart_reg(enabled: bool) -> Result<(), String> {
  #[cfg(debug_assertions)]
  {
    let _ = enabled;
    return Err("开发模式不支持开机自启（请用 release 安装包验证）".to_string());
  }
  #[cfg(not(debug_assertions))]
  {
    tunneldeck::login_item::apply(enabled)
  }
}

#[tauri::command]
fn settings_get(app: AppHandle) -> SettingsSnapshot {
  SettingsSnapshot {
    autostart: autostart_enabled(),
    silent_start: read_app_settings(&app).silent_start,
  }
}

#[tauri::command]
fn settings_set_autostart(app: AppHandle, enabled: bool) -> Result<SettingsSnapshot, String> {
  set_autostart_reg(enabled)?;
  let settings = read_app_settings(&app);
  save_app_settings(&app, settings);
  Ok(SettingsSnapshot {
    autostart: autostart_enabled(),
    silent_start: settings.silent_start,
  })
}

#[tauri::command]
fn settings_set_silent(app: AppHandle, enabled: bool) -> Result<SettingsSnapshot, String> {
  let mut settings = read_app_settings(&app);
  settings.silent_start = enabled;
  save_app_settings(&app, settings);
  Ok(SettingsSnapshot {
    autostart: autostart_enabled(),
    silent_start: settings.silent_start,
  })
}

/// 托盘图标按任务栏明暗切换：浅色任务栏用墨色，深色任务栏用纸色。
/// 32px PNG 在 100%/150%/200% 缩放下由 Windows 托盘统一缩放。
const TRAY_ICON_INK_PNG: &[u8] = include_bytes!("../icons/tray/tenon-tab-ink-32.png");
const TRAY_ICON_PAPER_PNG: &[u8] = include_bytes!("../icons/tray/tenon-tab-paper-32.png");

fn tray_icon_for_theme(theme: Theme) -> Option<tauri::image::Image<'static>> {
  let bytes = match theme {
    Theme::Dark => TRAY_ICON_PAPER_PNG,
    _ => TRAY_ICON_INK_PNG,
  };
  match tauri::image::Image::from_bytes(bytes) {
    Ok(icon) => Some(icon),
    Err(err) => {
      eprintln!("[forui] tray icon decode failed: {err}");
      None
    }
  }
}

/// 托盘失败只打日志，绝不 panic（托盘不是启动的必要条件）。
fn setup_tray(app: &tauri::App) {
  let open_item = match MenuItem::with_id(app, "tray-open", "打开主界面", true, None::<&str>) {
    Ok(item) => item,
    Err(err) => {
      eprintln!("[forui] tray menu item 'tray-open' create failed: {err}");
      return;
    }
  };
  let elevate_item = match MenuItem::with_id(app, "tray-elevate", "以管理员身份重启", true, None::<&str>) {
    Ok(item) => item,
    Err(err) => {
      eprintln!("[forui] tray menu item 'tray-elevate' create failed: {err}");
      return;
    }
  };
  let quit_item = match MenuItem::with_id(app, "tray-quit", "退出", true, None::<&str>) {
    Ok(item) => item,
    Err(err) => {
      eprintln!("[forui] tray menu item 'tray-quit' create failed: {err}");
      return;
    }
  };
  let menu = match Menu::with_items(app, &[&open_item, &elevate_item, &quit_item]) {
    Ok(menu) => menu,
    Err(err) => {
      eprintln!("[forui] tray menu create failed: {err}");
      return;
    }
  };
  // 跟随窗口（系统）主题：深色任务栏配纸色图标，浅色任务栏配墨色图标。
  let theme = app
    .get_webview_window("main")
    .and_then(|win| win.theme().ok())
    .unwrap_or(Theme::Light);
  let Some(icon) = tray_icon_for_theme(theme) else {
    eprintln!("[forui] tray icon skipped: bundled tray PNG is missing");
    return;
  };

  let tray = TrayIconBuilder::with_id("main-tray")
    .icon(icon)
    .tooltip(app.package_info().name.clone())
    .menu(&menu)
    .show_menu_on_left_click(false)
    .on_menu_event(|app, event| match event.id.as_ref() {
      "tray-open" => show_main_window(app),
      "tray-elevate" => {
        // 复用启动时的同一条握手（READY 事件 + 30s 等待）；只请求一次，
        // 拒绝 UAC / 握手超时都保留当前实例继续运行，不重试、不循环弹窗。
        #[cfg(windows)]
        {
          if legionauto::win::is_elevated() {
            eprintln!("[forui] tray menu 'tray-elevate': 当前已是管理员身份运行，无需重启");
          } else {
            let handle = app.clone();
            match instance::request_elevated_restart(Duration::from_secs(30), move || exit_app(&handle))
            {
              Ok(()) => eprintln!("[forui] tray menu 'tray-elevate' -> 已请求管理员权限，新实例就绪后交接"),
              Err(err) => eprintln!("[forui] tray menu 'tray-elevate' 请求失败，继续以普通权限运行：{err}"),
            }
          }
        }
      }
      "tray-quit" => {
        eprintln!("[forui] tray menu 'tray-quit' clicked -> exit_app");
        // 与 close_to_tray=false 的关窗路径共用 exit_app（同步写状态 + app.exit(0)）。
        exit_app(app);
      }
      _ => {}
    })
    .on_tray_icon_event(|tray, event| {
      if let TrayIconEvent::Click {
        button: MouseButton::Left,
        button_state: MouseButtonState::Up,
        ..
      } = event
      {
        show_main_window(tray.app_handle());
      }
    })
    .build(app);

  match tray {
    Ok(_) => eprintln!("[forui] tray icon ready (id=main-tray)"),
    Err(err) => eprintln!("[forui] tray icon init failed: {err}"),
  }
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
  install_panic_hook();

  let built = tauri::Builder::default()
    .invoke_handler(tauri::generate_handler![
      settings_get,
      settings_set_autostart,
      settings_set_silent,
      // 安装位置：新素材库默认根跟随安装盘（src/apps/assetvault/install-root.ts）
      install_location::install_location,
      assetvault::pick::assetvault_pick_directory,
      assetvault::pick::assetvault_pick_files,
      assetvault::scan::assetvault_scan_directory,
      assetvault::meta::assetvault_read_file_metadata,
      assetvault::thumb::assetvault_generate_thumbnail,
      assetvault::watch::assetvault_watch_library,
      assetvault::watch::assetvault_unwatch_library,
      assetvault::ops::assetvault_open_path,
      assetvault::ops::assetvault_reveal_path,
      // AssetVault Phase 1：库索引落盘 / 真实导入 / 缩略图 data URL / 回收站与删除
      assetvault::store::assetvault_load_library,
      assetvault::store::assetvault_save_library,
      assetvault::ingest::assetvault_import_paths,
      assetvault::thumb::assetvault_thumb_data_url,
      assetvault::thumb::assetvault_media_data_url,
      assetvault::ops::assetvault_trash_paths,
      assetvault::ops::assetvault_delete_paths,
      assetvault::ops::assetvault_move_path,
      // AssetVault Phase 2：重复项检测/清理 + 整库导出/导入（spec 3.1/3.2）
      assetvault::dedupe::assetvault_find_duplicates,
      assetvault::dedupe::assetvault_delete_duplicates,
      assetvault::library::assetvault_export_library,
      assetvault::library::assetvault_import_library,
      // AssetVault Phase 3：全库缩略图重建（spec 3.3）
      assetvault::thumb::assetvault_rebuild_thumbnails,
      // TunnelDeck（15 个命令；契约见 src/apps/tunneldeck/tauri-backend.ts）
      tunneldeck::commands::td_snapshot,
      tunneldeck::commands::td_start_tunnel,
      tunneldeck::commands::td_stop_tunnel,
      tunneldeck::commands::td_create_tunnel,
      tunneldeck::commands::td_update_tunnel,
      tunneldeck::commands::td_delete_tunnel,
      tunneldeck::commands::td_set_auto_start,
      tunneldeck::commands::td_read_log,
      tunneldeck::commands::td_clear_log,
      tunneldeck::commands::td_detect_cloudflared,
      tunneldeck::commands::td_set_cloudflared_path,
      tunneldeck::commands::td_login_cloudflare,
      tunneldeck::commands::td_save_settings,
      tunneldeck::commands::td_scan_legacy_configs,
      tunneldeck::commands::td_import_legacy_configs,
      // TunnelDeck Phase 3：路由可达性探测 + 筛选日志导出
      tunneldeck::commands::td_check_endpoint,
      // TunnelDeck Phase 4：配置原文读取 + YAML 导出
      tunneldeck::commands::td_read_config_yaml,
      tunneldeck::commands::td_export_config,
      tunneldeck::commands::td_export_logs,
      // TunnelDeck Phase 5：遗留 cloudflared 进程分级与清理
      tunneldeck::commands::td_cleanup_leftovers,
      // LegionAuto（16 个命令；契约见 src/apps/legion/api.ts）
      legionauto::commands::legion_status,
      legionauto::commands::legion_relaunch_elevated,
      legionauto::commands::legion_rules,
      legionauto::commands::legion_rule_save,
      legionauto::commands::legion_rule_delete,
      legionauto::commands::legion_rule_set_enabled,
      legionauto::commands::legion_rule_run,
      legionauto::commands::legion_pause_set,
      legionauto::commands::legion_power_set,
      legionauto::commands::legion_kbd_set,
      legionauto::commands::legion_settings,
      legionauto::commands::legion_settings_save,
      legionauto::commands::legion_history_day,
      legionauto::commands::legion_log_tail,
      legionauto::commands::legion_history_prune,
      legionauto::commands::legion_tasks_register,
      legionauto::commands::legion_tasks_unregister
    ])
    // 关闭主窗口只隐藏到托盘；托盘「退出」才是真正的进程退出。
    // 尺寸/位置变化交给防抖线程，关闭前同步写一次，保证 hide 前状态已落盘。
    .on_window_event(|window, event| match event {
      tauri::WindowEvent::Resized(_) | tauri::WindowEvent::Moved(_) => {
        if matches!(event, tauri::WindowEvent::Resized(_)) && window.label() == "main" {
          if let Some(win) = window.app_handle().get_webview_window("main") {
            sync_rendering(&win);
          }
        }
        if window.label() == "main" {
          // 只投递信号；几何在 500ms 后的写盘线程里采样（那时 is_maximized 已经稳定，
          // 不会像在事件回调里那样把最大化尺寸误记为“上次小窗尺寸”）。
          schedule_window_state_save();
        }
      }
      tauri::WindowEvent::ThemeChanged(theme) => {
        if window.label() == "main" {
          if let Some(tray) = window.app_handle().tray_by_id("main-tray") {
            if let Some(icon) = tray_icon_for_theme(*theme) {
              if let Err(err) = tray.set_icon(Some(icon)) {
                eprintln!("[forui] tray icon theme update failed: {err}");
              }
            }
          }
        }
      }
      tauri::WindowEvent::CloseRequested { api, .. } => {
        if QUITTING.load(Ordering::SeqCst) {
          return;
        }
        // close_to_tray=false：关闭按钮就是退出应用（读盘失败按 true 处理 = 隐藏）。
        if window.label() == "main" && !tunneldeck::runtime::close_to_tray_enabled() {
          eprintln!("[forui] close_to_tray=false -> 关闭窗口即退出应用");
          exit_app(window.app_handle());
          return;
        }
        api.prevent_close();
        if let Some(win) = window.app_handle().get_webview_window(window.label()) {
          write_window_state(&window.app_handle(), &win);
        }
        let _ = window.hide();
        if let Some(win) = window.app_handle().get_webview_window("main") {
          sync_rendering(&win);
        }
        // 隐藏到托盘（默认行为不变）：只暂停后台轮询，线程保留，进程常驻。
        set_background_paused(true);
      }
      _ => {}
    })
    .setup(|app| {
      if cfg!(debug_assertions) {
        app.handle().plugin(
          tauri_plugin_log::Builder::default()
            .level(log::LevelFilter::Info)
            .build(),
        )?;
      }

      // 窗口在 conf 里默认 visible=false，避免首帧白闪。
      // 静默启动：无头校验环境变量、命令行 --silent / --tray、或用户设置 silentStart=true。
      // 渲染与布局照常进行，配合 WebView2 的 --remote-debugging-port 取 CDP 截图。
      let tray_only = std::env::args().any(|arg| arg == "--tray" || arg == "--autostart");
      let hidden = std::env::var("FORUI_HIDDEN").map(|v| v == "1").unwrap_or(false)
        || std::env::args().any(|arg| arg == "--silent")
        || tray_only
        || read_app_settings(app.handle()).silent_start;
      if let Some(win) = app.get_webview_window("main") {
        // 尺寸/位置记忆必须在 show() 之前恢复，否则会先按 conf 默认尺寸闪一下。
        restore_window_state(&win, app.handle());
        spawn_window_state_saver(app.handle().clone());
        if !hidden {
          let _ = win.show();
          sync_rendering(&win);
          let _ = win.set_focus();
        } else {
          // 恢复最大化时 Windows 的 ShowWindow(SW_MAXIMIZE) 可能把隐藏窗口显示出来，
          // 无头模式再藏一次，保证屏幕上不弹窗（最大化状态本身不受影响）。
          let _ = win.hide();
          if std::env::var("FORUI_HIDDEN").as_deref() != Ok("1") {
            sync_rendering(&win);
          }
          // 静默/托盘启动时窗口不可见：后台轮询先暂停，等窗口显示时恢复。
          set_background_paused(true);
          eprintln!("[forui] hidden start (--tray/--silent/FORUI_HIDDEN) -> window stays hidden");
        }
      }

      setup_tray(app);

      // 主实例在 main() 中已创建并持有命名激活事件；第二实例只发固定信号，
      // 由这里在 UI 主线程恢复/聚焦已有窗口（验证模式 FORUI_HIDDEN=1 不显示）。
      #[cfg(windows)]
      instance::install_watcher(app.handle().clone());

      // TunnelDeck：1.5s 后按 start_tunnels_on_launch 自动拉起隧道，并常驻自动重连监管。
      tunneldeck::commands::autostart_tunnels(app.handle());

      // LegionAuto：后台采样线程（真实电源模式/电量/AC 变化 → 事件流与日志）。
      legionauto::sampler::start();
      if let Some(win) = app.get_webview_window("main") {
        match session_events::install(&win) {
          Ok(()) => legionauto::store::log(legionauto::types::LegionLogLevel::Info, "会话", "已注册当前 Windows 会话的锁屏和解锁通知"),
          Err(error) => legionauto::store::log_error("会话", &format!("锁屏和解锁监听启动失败：{error}")),
        }
      }

      Ok(())
    })
    .build(tauri::generate_context!());

  // 构建失败不再 panic（启动即崩、无日志）：记录到 stderr 与 crash.log 后以非零码退出。
  let app = match built {
    Ok(app) => app,
    Err(err) => {
      let message = format!("[forui] tauri application build failed: {err}");
      eprintln!("{message}");
      append_crash_log(&format!("\n===== Forui build failure =====\n{message}\n"));
      std::process::exit(1);
    }
  };

  app.run(|_app, event| {
    // 进程退出前收尾：停止并尽量 join 后台线程（带超时，绝不卡死退出），
    // 再杀掉由本进程拉起的 cloudflared 子进程，避免孤儿隧道。
    if let tauri::RunEvent::Exit = event {
      shutdown_background_threads();
      tunneldeck::commands::shutdown_all_processes();
    }
  });
}
