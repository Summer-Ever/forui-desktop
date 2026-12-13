/**
 * Tauri 后端的 invoke 封装。
 *
 * 命令名与参数就是 Rust 侧需要实现的契约（见交付报告）：
 *   td_snapshot
 *   td_start_tunnel        { id }
 *   td_stop_tunnel         { id }
 *   td_create_tunnel       { draft }
 *   td_update_tunnel       { id, draft }
 *   td_delete_tunnel       { id, options }
 *   td_set_auto_start      { id, enabled }
 *   td_read_log            { id, limit }
 *   td_clear_log           { id }
 *   td_detect_cloudflared
 *   td_set_cloudflared_path { path }   // path: string | null
 *   td_login_cloudflare
 *   td_save_settings       { settings }
 *   td_scan_legacy_configs
 *   td_import_legacy_configs { selections, options }
 *   td_check_endpoint        { host, port, timeoutMs }
 *   td_export_logs           { id, content }
 *   td_read_config_yaml      { id }
 *   td_export_config         { id, destDir, content, fileName? }
 *
 * Tauri 2 会把 camelCase 的 JS 参数映射到 snake_case 的 Rust 参数。
 */
import { invoke } from "@tauri-apps/api/core";

import type { TunnelDeckBackend, DeleteTunnelOptions } from "./backend";
import type {
  CleanupReport,
  CloudflaredStatus,
  ConfigYaml,
  ImportCandidate,
  ImportMode,
  ImportReport,
  LogExportResult,
  RuntimeLogLine,
  TcpProbe,
  TunnelDeckSettings,
  TunnelDraft,
  TunnelInfo,
  TunnelSnapshot,
} from "./types";

export function createTauriBackend(): TunnelDeckBackend {
  return {
    snapshot: () => invoke<TunnelSnapshot>("td_snapshot"),
    startTunnel: (id) => invoke<TunnelInfo>("td_start_tunnel", { id }),
    stopTunnel: (id) => invoke<TunnelInfo>("td_stop_tunnel", { id }),
    createTunnel: (draft: TunnelDraft) =>
      invoke<TunnelInfo>("td_create_tunnel", { draft }),
    updateTunnel: (id: string, draft: TunnelDraft) =>
      invoke<TunnelInfo>("td_update_tunnel", { id, draft }),
    deleteTunnel: (id: string, options: DeleteTunnelOptions) =>
      invoke<void>("td_delete_tunnel", { id, options }),
    setAutoStart: (id: string, enabled: boolean) =>
      invoke<void>("td_set_auto_start", { id, enabled }),
    readLog: (id: string, limit: number) =>
      invoke<RuntimeLogLine[]>("td_read_log", { id, limit }),
    clearLog: (id: string) => invoke<void>("td_clear_log", { id }),
    detectCloudflared: () =>
      invoke<CloudflaredStatus>("td_detect_cloudflared"),
    setCloudflaredPath: (path: string | null) =>
      invoke<CloudflaredStatus>("td_set_cloudflared_path", { path }),
    loginCloudflare: () =>
      invoke<CloudflaredStatus>("td_login_cloudflare"),
    saveSettings: (settings: TunnelDeckSettings) =>
      invoke<void>("td_save_settings", { settings }),
    scanLegacyConfigs: () =>
      invoke<ImportCandidate[]>("td_scan_legacy_configs"),
    importLegacyConfigs: (paths: readonly string[], options: { mode: ImportMode }) =>
      invoke<ImportReport>("td_import_legacy_configs", {
        selections: paths.map((path) => ({ path })),
        options,
      }),
    checkEndpoint: (host: string, port: number, timeoutMs: number) =>
      invoke<TcpProbe>("td_check_endpoint", { host, port, timeoutMs }),
    exportLogs: (id: string, content: string) =>
      invoke<LogExportResult>("td_export_logs", { id, content }),
    readConfigYaml: (id: string) =>
      invoke<ConfigYaml>("td_read_config_yaml", { id }),
    exportConfig: (
      id: string,
      destDir: string,
      content: string,
      fileName?: string,
    ) =>
      invoke<ConfigYaml>("td_export_config", {
        id,
        destDir,
        content,
        fileName: fileName ?? null,
      }),
    cleanupLeftovers: (pids: readonly number[]) =>
      invoke<CleanupReport>("td_cleanup_leftovers", { pids: [...pids] }),
  };
}
