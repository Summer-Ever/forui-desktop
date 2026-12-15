//! 库目录监听（对应源 `folder_watcher.dart`）。
//!
//! 不引入 `notify`（Windows 上会带 watcher 线程/句柄与重依赖负担）：
//! 每个 watch 一个轮询线程（1s 一次），对比「路径 -> (size, mtime)」快照，
//! 通过 `app.emit("assetvault://watch", WatchEvent)` 把增量推给前端。
//! 轮询/比对逻辑与 `scan.rs` 共用同一套忽略规则与符号链接策略。
//!
//! 加固（生命周期审查）：
//! - 每轮变更先防抖 300ms 再取一次快照，突发写入合并成一轮；
//! - 单轮事件上限 500，超出部分丢弃并记日志（避免一次全库变更刷爆前端）；
//! - 监听根上限 16，超出直接拒绝；
//! - `stop_all()` / `set_paused()` 供退出与隐藏到托盘路径调用。
//!
//! 注意：本模块的命令目前仍没有任何生产调用点（前端未接线），属于死代码，
//! 这里只做加固，不主动接入生产路径。

use std::collections::HashMap;
use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::{Arc, Mutex, OnceLock};
use std::time::Duration;

use tauri::{AppHandle, Emitter};

use crate::assetvault::scan::walk_files;
use crate::assetvault::types::WatchEvent;

const POLL_INTERVAL: Duration = Duration::from_millis(1000);
/// 检测到变更后等待这段时间再取最终快照，把连续写入合并成一轮。
const DEBOUNCE: Duration = Duration::from_millis(300);
/// 单轮最多推送的事件数；超出部分丢弃并记日志。
const MAX_EVENTS_PER_ROUND: usize = 500;
/// 单个 watch 允许的监听根数量上限。
const MAX_ROOTS: usize = 16;
/// 停止/暂停检查的睡眠切片，保证线程在 100ms 内响应停止信号。
const TICK: Duration = Duration::from_millis(100);

static NEXT_WATCH_ID: AtomicU64 = AtomicU64::new(1);
static WATCHERS: OnceLock<Mutex<HashMap<u64, Arc<AtomicBool>>>> = OnceLock::new();
/// 全局暂停位：窗口隐藏到托盘时置 true，轮询线程暂停取快照（线程本身保留）。
static PAUSED: AtomicBool = AtomicBool::new(false);

fn watchers() -> &'static Mutex<HashMap<u64, Arc<AtomicBool>>> {
    WATCHERS.get_or_init(|| Mutex::new(HashMap::new()))
}

/// 隐藏到托盘时暂停全部 watch 的轮询；窗口重新显示时恢复。
pub fn set_paused(paused: bool) {
    PAUSED.store(paused, Ordering::Relaxed);
}

/// 退出路径调用：置全部 watch 的停止位并清空登记。线程在 100ms 内自行退出。
pub fn stop_all() {
    if let Ok(mut map) = watchers().lock() {
        for (_, stop) in map.drain() {
            stop.store(true, Ordering::Relaxed);
        }
    }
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
    if roots.len() > MAX_ROOTS {
        return Err(format!("roots 数量超过上限 {MAX_ROOTS}（收到 {}）", roots.len()));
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

/// 可被停止位打断的睡眠；返回 true 表示应当继续运行。
fn sleep_interruptible(total: Duration, stop: &AtomicBool) -> bool {
    let mut waited = Duration::ZERO;
    while waited < total {
        if stop.load(Ordering::Relaxed) {
            return false;
        }
        std::thread::sleep(TICK.min(total - waited));
        waited += TICK;
    }
    !stop.load(Ordering::Relaxed)
}

fn watch_loop(app: AppHandle, roots: Vec<String>, ignore: Vec<String>, stop: Arc<AtomicBool>) {
    let mut previous = snapshot(&roots, &ignore);
    loop {
        if !sleep_interruptible(POLL_INTERVAL, &stop) {
            return;
        }
        if PAUSED.load(Ordering::Relaxed) {
            // 暂停期间不取快照，也不补发事件；恢复后以当前快照为基线。
            continue;
        }
        let mut current = snapshot(&roots, &ignore);
        if current != previous {
            // 防抖：再等 300ms 取最终快照，把连续写入合并成一轮。
            if !sleep_interruptible(DEBOUNCE, &stop) {
                return;
            }
            current = snapshot(&roots, &ignore);
        }

        let mut budget = MAX_EVENTS_PER_ROUND;
        let mut dropped = 0usize;
        for (path, (size, modified_at)) in &current {
            match previous.get(path) {
                None => {
                    if budget == 0 {
                        dropped += 1;
                        continue;
                    }
                    budget -= 1;
                    emit(&app, WatchEvent::Added { path: path.clone() });
                }
                Some((old_size, old_modified)) if old_size != size || old_modified != modified_at => {
                    if budget == 0 {
                        dropped += 1;
                        continue;
                    }
                    budget -= 1;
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
                if budget == 0 {
                    dropped += 1;
                    continue;
                }
                budget -= 1;
                emit(&app, WatchEvent::Removed { path: path.clone() });
            }
        }
        if dropped > 0 {
            eprintln!(
                "[forui] assetvault watch: 本轮丢弃 {dropped} 个事件（超过单轮上限 {MAX_EVENTS_PER_ROUND}）"
            );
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
