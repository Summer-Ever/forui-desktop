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

/**
 * `<隧道名>-<yyyymmdd>.yml`，与 Rust `td_export_config` 的命名保持一致；
 * 浏览器预览的下载文件名也走这里，避免两边规则漂移。
 */
export function yamlFileName(tunnelName: string): string {
  const stamp = new Date().toISOString().slice(0, 10).replace(/-/g, "");
  const safe = tunnelName.replace(/[\\/:*?"<>|]/g, "-").trim() || "tunnel";
  return `${safe}-${stamp}.yml`;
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
