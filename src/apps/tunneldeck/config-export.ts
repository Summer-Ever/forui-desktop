/**
 * 配置 YAML 的复制/导出辅助。
 *
 * 详情页的「导出 YAML…」需要用户挑一个目录再交给 Rust 写盘。项目没有
 * `tauri-plugin-dialog`，所以复用已有的 `assetvault_pick_directory`
 * （PowerShell + WinForms 目录选择框，取消返回 null），避免为了一个对话框
 * 新增依赖。浏览器预览（Vite 页面）没有原生选择器，退化成 Blob 下载，
 * 与 `src/apps/impose/export-pdf.ts` 的 downloadBytes 同一套做法。
 */
import { isTauriHost } from "@/lib/tauri-host";

export type ExportTarget =
  | { kind: "dir"; dir: string }
  | { kind: "download" }
  | { kind: "cancelled" };

/** 让用户选导出目录；浏览器预览返回 download，取消返回 cancelled。 */
export async function chooseExportTarget(): Promise<ExportTarget> {
  if (!isTauriHost()) return { kind: "download" };
  const { invoke } = await import("@tauri-apps/api/core");
  const picked = await invoke<string | null>("assetvault_pick_directory");
  return picked ? { kind: "dir", dir: picked } : { kind: "cancelled" };
}

/** Windows 文件名里不允许出现的字符（与 Rust `sanitize_file_name` 对齐）。 */
const UNSAFE_FILE_CHARS = /[<>:"/\\|?*\u0000-\u001f]/g;

/**
 * 本地时间戳 `yyyyMMdd-HHmm`。
 *
 * 导出文件名按**本地时区**命名：Rust 侧只有 UTC（`iso_now()`），北京时间
 * 凌晨 0–8 点会让 UTC 日期停在昨天，导出文件名就和用户看到的日期对不上。
 * 所以时间戳由前端生成后随命令传给 Rust。
 */
export function localFileNameStamp(date: Date = new Date()): string {
  const pad = (value: number) => String(value).padStart(2, "0");
  const day = `${date.getFullYear()}${pad(date.getMonth() + 1)}${pad(date.getDate())}`;
  return `${day}-${pad(date.getHours())}${pad(date.getMinutes())}`;
}

/**
 * `<隧道名>-<本地 yyyyMMdd-HHmm>.yml`。
 *
 * Rust `td_export_config` 收到 fileName 后会再清洗非法字符并去重（同名追加
 * `-1`、`-2`）；这里是给用户看的名字，浏览器的下载分支也走它，避免两边规则漂移。
 */
export function yamlFileName(tunnelName: string): string {
  const safe =
    tunnelName.replace(UNSAFE_FILE_CHARS, "-").trim().replace(/[. ]+$/, "") ||
    "tunnel";
  return `${safe}-${localFileNameStamp()}.yml`;
}

/** 浏览器预览里把 YAML 当文件下载（Tauri 宿主不走这条路）。 */
export function downloadText(filename: string, content: string): void {
  const blob = new Blob([content], { type: "application/yaml;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = filename;
  anchor.rel = "noopener";
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}
