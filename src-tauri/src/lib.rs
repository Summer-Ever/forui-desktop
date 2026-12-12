use std::io::Write;
use std::sync::atomic::{AtomicBool, Ordering};
use tauri::menu::{Menu, MenuItem};
use tauri::tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent};
use tauri::Manager;

// 窗口生命周期约定：关闭主窗口 = 隐藏到托盘（CloseRequested 中 prevent_close + hide），
// 进程继续常驻；只有托盘菜单「退出」会把 QUITTING 置 true 后 app.exit(0)。
// 若将来移除托盘，需要改回“关闭最后一个窗口即进程退出”的 Tauri 默认行为。

/// 托盘「退出」已经发起时置 true，CloseRequested 不再拦截。
static QUITTING: AtomicBool = AtomicBool::new(false);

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

/// 显示并聚焦主窗口；托盘左键与菜单「打开主界面」共用。
fn show_main_window(app: &tauri::AppHandle) {
  if let Some(win) = app.get_webview_window("main") {
    let _ = win.unminimize();
    let _ = win.show();
    let _ = win.set_focus();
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
  let quit_item = match MenuItem::with_id(app, "tray-quit", "退出", true, None::<&str>) {
    Ok(item) => item,
    Err(err) => {
      eprintln!("[forui] tray menu item 'tray-quit' create failed: {err}");
      return;
    }
  };
  let menu = match Menu::with_items(app, &[&open_item, &quit_item]) {
    Ok(menu) => menu,
    Err(err) => {
      eprintln!("[forui] tray menu create failed: {err}");
      return;
    }
  };
  let Some(icon) = app.default_window_icon().cloned() else {
    eprintln!("[forui] tray icon skipped: default window icon is missing");
    return;
  };

  let tray = TrayIconBuilder::with_id("main-tray")
    .icon(icon)
    .tooltip("Forui Desktop")
    .menu(&menu)
    .show_menu_on_left_click(false)
    .on_menu_event(|app, event| match event.id.as_ref() {
      "tray-open" => show_main_window(app),
      "tray-quit" => {
        eprintln!("[forui] tray menu 'tray-quit' clicked -> app.exit(0)");
        QUITTING.store(true, Ordering::SeqCst);
        app.exit(0);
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

  tauri::Builder::default()
    // 单实例必须是第一个注册的插件：第二次启动直接退出（ExitCode 0），
    // 并让已存在的实例聚焦，而不是再开一个 WebView2 窗口（旧行为会在
    // app.rs:1534 因 HRESULT 0x8007139F panic，exit 101）。
    .plugin(tauri_plugin_single_instance::init(|app, _argv, _cwd| {
      if let Some(win) = app.get_webview_window("main") {
        let _ = win.unminimize();
        // FORUI_HIDDEN=1 是无头校验模式：绝不能在这里 show()，否则屏幕上会弹窗。
        let hidden = std::env::var("FORUI_HIDDEN").map(|v| v == "1").unwrap_or(false);
        if !hidden {
          let _ = win.show();
        }
        let _ = win.set_focus();
      }
    }))
    // 关闭主窗口只隐藏到托盘；托盘「退出」才是真正的进程退出。
    .on_window_event(|window, event| {
      if let tauri::WindowEvent::CloseRequested { api, .. } = event {
        if !QUITTING.load(Ordering::SeqCst) {
          api.prevent_close();
          let _ = window.hide();
        }
      }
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
      // FORUI_HIDDEN=1 时完全不显示窗口（供无头视觉校验用，用户屏幕上不弹任何东西），
      // 渲染与布局照常进行，配合 WebView2 的 --remote-debugging-port 取 CDP 截图。
      let hidden = std::env::var("FORUI_HIDDEN").map(|v| v == "1").unwrap_or(false);
      if let Some(win) = app.get_webview_window("main") {
        if !hidden {
          let _ = win.show();
          let _ = win.set_focus();
        } else {
          eprintln!("[forui] FORUI_HIDDEN=1 -> window stays hidden");
        }
      }

      setup_tray(app);

      Ok(())
    })
    .run(tauri::generate_context!())
    .expect("error while building tauri application");
}