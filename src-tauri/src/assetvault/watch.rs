//! 库目录监听（对应源 `folder_watcher.dart`）。
//!
//! 不引入 `notify`（Windows 上会带 watcher 线程/句柄与重依赖负担）：
//! 每个 watch 一个轮询线程（1s 一次），对比「路径 -> (size, mtime)」快照，
//! 通过 `app.emit("assetvault://watch", WatchEvent)` 把增量推给前端。
//! 轮询/比对逻辑与 `scan.rs` 共用同一套忽略规则与符号链接策略。

use std::collections::HashMap;
use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::{Arc, Mutex, OnceLock};
use std::time::Duration;

use tauri::{AppHandle, Emitter};

use crate::assetvault::scan::walk_files;
use crate::assetvault::types::WatchEvent;

const POLL_INTERVAL: Duration = Duration::from_millis(1000);

static NEXT_WATCH_ID: AtomicU64 = AtomicU64::new(1);
static WATCHERS: OnceLock<Mutex<HashMap<u64, Arc<AtomicBool>>>> = OnceLock::new();

fn watchers() -> &'static Mutex<HashMap<u64, Arc<AtomicBool>>> {
    WATCHERS.get_or_init(|| Mutex::new(HashMap::new()))
}

/// `assetvault_watch_library(roots, ignore) -> u64`：立即返回 watchId，事件异步推送。
#[tauri::command]
pub fn assetvault_watch_library(
    app: AppHandle,
    roots: Vec<String>,
    ignore: Vec<String>,
) -> Result<u64, String> {
    if roots.is_empty() {
        return Err("roots 不能为空".to_string());
    }
    let watch_id = NEXT_WATCH_ID.fetch_add(1, Ordering::Relaxed);
    let stop = Arc::new(AtomicBool::new(false));
    {
        let mut map = watchers()
            .lock()
            .map_err(|_| "watcher registry poisoned".to_string())?;
        map.insert(watch_id, Arc::clone(&stop));
    }

    let thread_stop = Arc::clone(&stop);
    let spawn_result = std::thread::Builder::new()
        .name(format!("assetvault-watch-{watch_id}"))
        .spawn(move || watch_loop(app, roots, ignore, thread_stop));
    if let Err(err) = spawn_result {
        if let Ok(mut map) = watchers().lock() {
            map.remove(&watch_id);
        }
        return Err(format!("启动监听线程失败: {err}"));
    }
    eprintln!("[forui] assetvault watch started: id={watch_id}");
    Ok(watch_id)
}

/// `assetvault_unwatch_library(watchId)`：置停止位并移除登记；线程 1s 内自行退出。
#[tauri::command]
pub fn assetvault_unwatch_library(watch_id: u64) -> Result<(), String> {
    let removed = watchers()
        .lock()
        .map_err(|_| "watcher registry poisoned".to_string())?
        .remove(&watch_id);
    match removed {
        Some(stop) => {
            stop.store(true, Ordering::Relaxed);
            eprintln!("[forui] assetvault watch stopped: id={watch_id}");
            Ok(())
        }
        None => Err(format!("未知的 watchId: {watch_id}")),
    }
}

fn watch_loop(app: AppHandle, roots: Vec<String>, ignore: Vec<String>, stop: Arc<AtomicBool>) {
    let mut previous = snapshot(&roots, &ignore);
    loop {
        if stop.load(Ordering::Relaxed) {
            return;
        }
        std::thread::sleep(POLL_INTERVAL);
        if stop.load(Ordering::Relaxed) {
            return;
        }
        let current = snapshot(&roots, &ignore);
        for (path, (size, modified_at)) in &current {
            match previous.get(path) {
                None => emit(&app, WatchEvent::Added { path: path.clone() }),
                Some((old_size, old_modified)) if old_size != size || old_modified != modified_at => {
                    emit(
                        &app,
                        WatchEvent::Modified {
                            path: path.clone(),
                            size: *size,
                            modified_at: *modified_at,
                        },
                    )
                }
                Some(_) => {}
            }
        }
        for path in previous.keys() {
            if !current.contains_key(path) {
                emit(&app, WatchEvent::Removed { path: path.clone() });
            }
        }
        previous = current;
    }
}

fn emit(app: &AppHandle, event: WatchEvent) {
    if let Err(err) = app.emit("assetvault://watch", event) {
        eprintln!("[forui] assetvault watch emit failed: {err}");
    }
}

/// 全库快照：路径 -> (size, mtime ms)。根目录读不到时该根贡献空集，不 panic。
fn snapshot(roots: &[String], ignore: &[String]) -> HashMap<String, (u64, i64)> {
    let mut entries = Vec::new();
    for root in roots {
        let root_path = PathBuf::from(root);
        walk_files(&root_path, true, ignore, 0, &mut entries);
    }
    entries
        .into_iter()
        .map(|entry| (entry.path, (entry.size, entry.modified_at)))
        .collect()
}
