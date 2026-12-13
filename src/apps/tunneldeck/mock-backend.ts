/**
 * 开发/浏览器预览用的本地后端。
 *
 * 与 Rust 实现保持同一套语义：启动/停止有过渡态、日志按行追加、配置增删改会
 * 立即落到 localStorage。进程本身不存在，启动 1.2 秒后进入 running 并周期性
 * 增加连接数，以便把行状态、轮询与日志页跑通。
 */
import { newId, newUuid } from "./ids";
import { yamlFileName } from "./config-export";
import {
  loadSettings,
  loadTunnels,
  saveSettings as persistSettings,
  saveTunnels,
} from "./persistence";
import {
  MOCK_CLOUDFLARED_PATH,
  MOCK_DATA_ROOT,
  seedCloudflared,
} from "./seed";
import type {
  CleanupReport,
  CloudflaredProcess,
  CloudflaredStatus,
  ConfigYaml,
  ImportCandidate,
  ImportMode,
  ImportReport,
  LogExportResult,
  RuntimeLogLevel,
  RuntimeLogLine,
  TcpProbe,
  TunnelDeckSettings,
  TunnelDraft,
  TunnelInfo,
  TunnelRoute,
  TunnelSnapshot,
} from "./types";
import { validateRoutes, validateTunnelName } from "./validation";
import type { DeleteTunnelOptions, TunnelDeckBackend } from "./backend";

const START_DELAY_MS = 1200;
const STOP_DELAY_MS = 700;
const LOG_HEARTBEAT_MS = 12_000;
const CONNECTION_TICK_MS = 9_000;

function cloneRoute(route: TunnelRoute): TunnelRoute {
  return { ...route };
}

function cloneTunnel(tunnel: TunnelInfo): TunnelInfo {
  return { ...tunnel, routes: tunnel.routes.map(cloneRoute) };
}

/** 内存后端：所有读写都通过一个实例，保证页面间数据一致。 */
export function createMockBackend(): TunnelDeckBackend {
  let tunnels: TunnelInfo[] = loadTunnels();
  let settings: TunnelDeckSettings = loadSettings();
  let cloudflared: CloudflaredStatus = seedCloudflared();

  /** 正在启动/停止的隧道 → 完成时刻。 */
  const pending = new Map<string, number>();
  const logs = new Map<string, RuntimeLogLine[]>();
  const lastHeartbeat = new Map<string, number>();
  const lastConnectionTick = new Map<string, number>();

  function appendLog(
    tunnelId: string,
    level: RuntimeLogLevel,
    message: string,
    at: number = Date.now(),
    stream: RuntimeLogLine["stream"] = level === "error" || level === "warn"
      ? "stderr"
      : "stdout",
  ): void {
    const line: RuntimeLogLine = {
      id: newId("log"),
      at: new Date(at).toISOString(),
      level,
      stream,
      message,
    };
    const limit = Math.max(100, settings.logBufferLines);
    const list = [...(logs.get(tunnelId) ?? []), line].slice(-limit);
    logs.set(tunnelId, list);
  }

  function seedLogs(): void {
    const now = Date.now();
    for (const tunnel of tunnels) {
      appendLog(tunnel.id, "info", `INF 使用配置 ${tunnel.configPath}`, now - 90_000);
      if (tunnel.state === "running") {
        appendLog(
          tunnel.id,
          "info",
          `INF 隧道已启动 name=${tunnel.name} pid=${tunnel.pid ?? 0}`,
          now - 60_000,
        );
        appendLog(
          tunnel.id,
          "info",
          `INF 已建立 ${tunnel.remoteConnections} 条连接 (edge)`,
          now - 45_000,
        );
      }
      if (tunnel.state === "error" && tunnel.lastError) {
        appendLog(tunnel.id, "error", `ERR ${tunnel.lastError}`, now - 30_000);
      }
      lastHeartbeat.set(tunnel.id, now - LOG_HEARTBEAT_MS);
      lastConnectionTick.set(tunnel.id, now - CONNECTION_TICK_MS);
    }
  }

  function detect(): CloudflaredStatus {
    const configured = settings.cloudflaredPath.trim();
    const path = configured || MOCK_CLOUDFLARED_PATH;
    cloudflared = {
      ...cloudflared,
      path: path || null,
      ready: Boolean(path),
      source: configured ? "custom" : "path",
      version: path ? cloudflared.version ?? "2025.2.1" : null,
    };
    return { ...cloudflared };
  }

  /**
   * mock 的清理：只结束分级为 leftover 的进程，第三方/当前会话管理的进程保留并
   * 进 skipped。真实后端会重新扫描命令行校验，这里只能按 snapshot 的分级模拟。
   */
  function cleanupLeftovers(pids: readonly number[]): Promise<CleanupReport> {
    const wanted = new Set(pids);
    const terminated: number[] = [];
    const skipped: CleanupReport["skipped"] = [];
    const remaining: CloudflaredProcess[] = [];
    for (const item of cloudflared.processes) {
      if (!wanted.has(item.pid)) {
        remaining.push(item);
        continue;
      }
      if (item.class === "leftover") {
        terminated.push(item.pid);
        continue;
      }
      skipped.push({
        pid: item.pid,
        reason:
          item.class === "managed"
            ? "该进程由当前会话管理，请用「停止隧道」结束"
            : "第三方 cloudflared 进程，TunnelDeck 不会结束它",
      });
      remaining.push(item);
    }
    for (const pid of wanted) {
      if (!cloudflared.processes.some((item) => item.pid === pid)) {
        skipped.push({ pid, reason: "进程已不存在" });
      }
    }
    cloudflared = {
      ...cloudflared,
      processes: remaining,
      managedProcesses: remaining.filter((item) => item.class === "managed").length,
      leftoverProcesses: remaining.filter((item) => item.class === "leftover").length,
      externalProcesses: remaining.filter((item) => item.class === "external").length,
    };
    return Promise.resolve({ terminated, skipped });
  }

  function persist(): void {
    saveTunnels(tunnels);
    persistSettings(settings);
  }

  function findTunnel(id: string): TunnelInfo | null {
    return tunnels.find((tunnel) => tunnel.id === id) ?? null;
  }

  function advance(): void {
    const now = Date.now();
    for (const tunnel of tunnels) {
      const deadline = pending.get(tunnel.id);
      if (deadline !== undefined && now >= deadline) {
        pending.delete(tunnel.id);
        if (tunnel.state === "starting") {
          tunnel.state = "running";
          tunnel.startedAt = new Date(now).toISOString();
          tunnel.pid = 12_000 + Math.floor(Math.random() * 12_000);
          tunnel.remoteConnections = 1;
          tunnel.lastError = null;
          lastHeartbeat.set(tunnel.id, now);
          lastConnectionTick.set(tunnel.id, now);
          appendLog(
            tunnel.id,
            "info",
            `INF 隧道已启动 pid=${tunnel.pid}，开始建立连接`,
            now,
          );
        } else if (tunnel.state === "stopping") {
          tunnel.state = "stopped";
          tunnel.startedAt = null;
          tunnel.pid = null;
          tunnel.remoteConnections = 0;
          appendLog(tunnel.id, "info", "INF 隧道已停止", now);
        }
      }

      if (tunnel.state !== "running") continue;

      const lastLog = lastHeartbeat.get(tunnel.id) ?? 0;
      if (now - lastLog >= LOG_HEARTBEAT_MS) {
        lastHeartbeat.set(tunnel.id, now);
        const connection = Math.max(1, tunnel.remoteConnections);
        appendLog(
          tunnel.id,
          "info",
          `INF 连接健康 connIndex=${connection - 1} edge=${newId("edge").slice(-5)}`,
          now,
        );
      }

      const lastTick = lastConnectionTick.get(tunnel.id) ?? 0;
      if (now - lastTick >= CONNECTION_TICK_MS) {
        lastConnectionTick.set(tunnel.id, now);
        if (tunnel.remoteConnections < 6) {
          tunnel.remoteConnections += 1;
          appendLog(
            tunnel.id,
            "info",
            `INF 注册新连接 connIndex=${tunnel.remoteConnections - 1}`,
            now,
          );
        } else {
          appendLog(tunnel.id, "warn", "WRN 连接数已达上限，等待边缘节点回收", now);
        }
      }
    }
  }

  function snapshot(): TunnelSnapshot {
    advance();
    return {
      tunnels: tunnels.map(cloneTunnel),
      settings: { ...settings },
      cloudflared: { ...cloudflared },
    };
  }

  function requireTunnel(id: string): TunnelInfo {
    const tunnel = findTunnel(id);
    if (!tunnel) throw new Error("隧道不存在或已被删除");
    return tunnel;
  }

  function startTunnel(id: string): Promise<TunnelInfo> {
    advance();
    const tunnel = requireTunnel(id);
    if (tunnel.credentialsExists === false) {
      throw new Error(
        `凭据文件不存在：${tunnel.credentialsFile ?? "(未配置)"}。请把隧道凭据放到该路径后重试。`,
      );
    }
    if (tunnel.state === "running" || tunnel.state === "starting") {
      return Promise.resolve(cloneTunnel(tunnel));
    }
    appendLog(
      tunnel.id,
      "info",
      `INF cloudflared tunnel --config ${tunnel.configPath} run`,
      Date.now(),
    );
    tunnel.state = "starting";
    tunnel.lastError = null;
    tunnel.startedAt = null;
    tunnel.pid = null;
    pending.set(tunnel.id, Date.now() + START_DELAY_MS);
    return Promise.resolve(cloneTunnel(tunnel));
  }

  function stopTunnel(id: string): Promise<TunnelInfo> {
    advance();
    const tunnel = requireTunnel(id);
    if (tunnel.state === "stopped" || tunnel.state === "stopping") {
      return Promise.resolve(cloneTunnel(tunnel));
    }
    if (tunnel.state === "starting" || tunnel.state === "error") {
      tunnel.state = "stopped";
      tunnel.startedAt = null;
      tunnel.pid = null;
      tunnel.remoteConnections = 0;
      appendLog(tunnel.id, "info", "INF 已取消本次启动", Date.now());
      return Promise.resolve(cloneTunnel(tunnel));
    }
    appendLog(tunnel.id, "info", "INF 正在停止隧道（SIGTERM）", Date.now());
    tunnel.state = "stopping";
    pending.set(tunnel.id, Date.now() + STOP_DELAY_MS);
    return Promise.resolve(cloneTunnel(tunnel));
  }

  function createTunnel(draft: TunnelDraft): Promise<TunnelInfo> {
    const nameError = validateTunnelName(draft.name);
    if (nameError) throw new Error(nameError);
    const catchAll = draft.catchAll?.trim() || null;
    const routeError = validateRoutes(draft.routes, {
      allowEmpty: Boolean(catchAll),
    });
    if (routeError) throw new Error(routeError);
    const name = draft.name.trim();
    if (
      tunnels.some(
        (tunnel) => tunnel.name.toLowerCase() === name.toLowerCase(),
      )
    ) {
      throw new Error(`隧道名「${name}」已存在`);
    }

    const createdAt = new Date().toISOString();
    const uuid = draft.uuid?.trim() || newUuid();
    const credentialsFile =
      draft.credentialsFile?.trim() ||
      `%USERPROFILE%\\.cloudflared\\${uuid}.json`;
    const tunnel: TunnelInfo = {
      id: newId("td"),
      name,
      uuid,
      managed: true,
      configPath: `${MOCK_DATA_ROOT}\\tunnels\\${name}.yml`,
      credentialsFile,
      catchAll,
      importedFrom: null,
      importedAt: null,
      importFingerprint: null,
      credentialsExists: true,
      routes: draft.routes.map((route) => ({
        ...route,
        id: route.id || newId("rt"),
        hostname: route.hostname.trim().toLowerCase(),
        service: route.service.trim(),
        ...(route.path?.trim() ? { path: route.path.trim() } : {}),
      })),
      autoStart: draft.autoStart,
      startedAt: null,
      lastError: null,
      pid: null,
      remoteConnections: 0,
      state: "stopped",
      createdAt,
      logPath: `${MOCK_DATA_ROOT}\\logs\\${name}.log`,
    };
    tunnels = [...tunnels, tunnel];
    persist();
    appendLog(tunnel.id, "info", `INF 已创建隧道配置 ${tunnel.configPath}`);
    if (draft.autoDns) {
      appendLog(
        tunnel.id,
        "info",
        "INF 已请求创建 DNS CNAME（由 Cloudflare 侧异步生效）",
      );
    }
    return Promise.resolve(cloneTunnel(tunnel));
  }

  function updateTunnel(id: string, draft: TunnelDraft): Promise<TunnelInfo> {
    advance();
    const tunnel = requireTunnel(id);
    if (!tunnel.managed) {
      throw new Error(
        "该隧道以「引用」模式导入，配置文件归 cloudflared 所有，只能在原文件中修改",
      );
    }
    const nameError = validateTunnelName(draft.name);
    if (nameError) throw new Error(nameError);
    const catchAll = draft.catchAll?.trim() || null;
    const routeError = validateRoutes(draft.routes, {
      allowEmpty: Boolean(catchAll),
    });
    if (routeError) throw new Error(routeError);
    const name = draft.name.trim();
    if (
      tunnels.some(
        (other) =>
          other.id !== id && other.name.toLowerCase() === name.toLowerCase(),
      )
    ) {
      throw new Error(`隧道名「${name}」已存在`);
    }

    tunnel.name = name;
    tunnel.autoStart = draft.autoStart;
    tunnel.catchAll = catchAll;
    tunnel.routes = draft.routes.map((route) => ({
      ...route,
      id: route.id || newId("rt"),
      hostname: route.hostname.trim().toLowerCase(),
      service: route.service.trim(),
      ...(route.path?.trim() ? { path: route.path.trim() } : {}),
    }));

    if (tunnel.state === "running") {
      appendLog(tunnel.id, "info", "INF 配置已更新，正在重启隧道", Date.now());
      tunnel.state = "starting";
      tunnel.startedAt = null;
      tunnel.pid = null;
      tunnel.remoteConnections = 0;
      pending.set(tunnel.id, Date.now() + START_DELAY_MS);
    } else {
      appendLog(tunnel.id, "info", "INF 配置已更新", Date.now());
    }
    persist();
    return Promise.resolve(cloneTunnel(tunnel));
  }

  function deleteTunnel(
    id: string,
    options: DeleteTunnelOptions,
  ): Promise<void> {
    advance();
    requireTunnel(id);
    if (options.removeRemote) {
      throw new Error(
        "「同时删除 Cloudflare 侧隧道」尚未实现；请取消该勾选后重试。",
      );
    }
    tunnels = tunnels.filter((item) => item.id !== id);
    pending.delete(id);
    logs.delete(id);
    lastHeartbeat.delete(id);
    lastConnectionTick.delete(id);
    persist();
    return Promise.resolve();
  }

  function setAutoStart(id: string, enabled: boolean): Promise<void> {
    const tunnel = requireTunnel(id);
    if (!tunnel.managed) {
      throw new Error("默认配置不支持开机自启");
    }
    tunnel.autoStart = enabled;
    persist();
    return Promise.resolve();
  }

  function readLog(id: string, limit: number): Promise<RuntimeLogLine[]> {
    requireTunnel(id);
    advance();
    const bounded = Math.max(1, Math.min(5000, Math.round(limit)));
    return Promise.resolve((logs.get(id) ?? []).slice(-bounded));
  }

  function clearLog(id: string): Promise<void> {
    requireTunnel(id);
    logs.set(id, []);
    return Promise.resolve();
  }

  function detectCloudflared(): Promise<CloudflaredStatus> {
    return Promise.resolve(detect());
  }

  function setCloudflaredPath(path: string | null): Promise<CloudflaredStatus> {
    settings = { ...settings, cloudflaredPath: path?.trim() ?? "" };
    persistSettings(settings);
    return Promise.resolve(detect());
  }

  function loginCloudflare(): Promise<CloudflaredStatus> {
    cloudflared = {
      ...detect(),
      loginState: "logged-in",
      certExists: true,
      version: cloudflared.version ?? "2025.2.1",
      ready: Boolean(cloudflared.path),
    };
    return Promise.resolve({ ...cloudflared });
  }

  function saveSettings(next: TunnelDeckSettings): Promise<void> {
    settings = {
      ...next,
      reconnectDelaySec: Math.min(120, Math.max(3, next.reconnectDelaySec)),
      logBufferLines: Math.min(5000, Math.max(100, next.logBufferLines)),
    };
    persistSettings(settings);
    for (const [id, list] of logs.entries()) {
      if (list.length > settings.logBufferLines) {
        logs.set(id, list.slice(-settings.logBufferLines));
      }
    }
    return Promise.resolve();
  }

  /** 浏览器预览用的固定旧配置样本（与 Rust 扫描结果形状一致）。 */
  const LEGACY_MAIN = "%USERPROFILE%\\.cloudflared\\config.yml";
  const LEGACY_BACKUP = "%USERPROFILE%\\.cloudflared\\config.yml.bak-20251102";
  const LEGACY_UUID = "0f3f8e7a-2c4d-4f61-9a3b-7d51c2e8b904";

  function legacyCandidates(): ImportCandidate[] {
    const mainRoutes: TunnelRoute[] = [
      { id: "rt-legacy-1", hostname: "app.example.com", service: "http://localhost:3000" },
      {
        id: "rt-legacy-2",
        hostname: "api.example.com",
        path: "/v1",
        service: "https://api.internal:8443",
      },
    ];
    const imported = (path: string) =>
      tunnels.some((tunnel) => tunnel.importedFrom === path);
    return [
      {
        path: LEGACY_MAIN,
        kind: "main",
        size: 512,
        modifiedMs: Date.now() - 3 * 86_400_000,
        tunnel: LEGACY_UUID,
        name: "默认配置",
        uuid: LEGACY_UUID,
        credentialsFile: `%USERPROFILE%\\.cloudflared\\${LEGACY_UUID}.json`,
        credentialsExists: true,
        routes: mainRoutes,
        routeCount: mainRoutes.length,
        catchAll: "http_status:404",
        warnings: ["未知键 originRequest 已忽略（第 21 行）"],
        alreadyImported: imported(LEGACY_MAIN),
        parseError: null,
        defaultSelected: true,
      },
      {
        path: LEGACY_BACKUP,
        kind: "backup",
        size: 221,
        modifiedMs: Date.now() - 26 * 86_400_000,
        tunnel: null,
        name: "config-20251102",
        uuid: null,
        credentialsFile: null,
        credentialsExists: true,
        routes: [
          {
            id: "rt-legacy-3",
            hostname: "old.example.com",
            service: "http://localhost:8080",
          },
        ],
        routeCount: 1,
        catchAll: "http_status:502",
        warnings: [],
        alreadyImported: imported(LEGACY_BACKUP),
        parseError: null,
        defaultSelected: false,
      },
    ];
  }

  function scanLegacyConfigs(): Promise<ImportCandidate[]> {
    advance();
    return Promise.resolve(legacyCandidates());
  }

  function importLegacyConfigs(
    paths: readonly string[],
    options: { mode: ImportMode },
  ): Promise<ImportReport> {
    advance();
    const report: ImportReport = {
      created: 0,
      updated: 0,
      skipped: 0,
      failed: 0,
      tunnels: [],
      warnings: [],
      backupPath: null,
      cloudflaredPath: cloudflared.path,
      credentialsMissing: [],
    };
    const candidates = legacyCandidates();
    for (const path of paths) {
      const candidate = candidates.find((item) => item.path === path);
      if (!candidate) {
        report.failed += 1;
        report.warnings.push(`${path}：源文件已不存在，已跳过`);
        continue;
      }
      reportsWarnings(candidate.warnings, report.warnings);
      if (!candidate.credentialsExists) {
        report.credentialsMissing.push(candidate.credentialsFile ?? path);
      }
      const existing = tunnels.find((tunnel) => tunnel.importedFrom === path);
      const base = tunnelNameFor(path);
      const name = existing
        ? existing.name
        : uniqueSuffix(
            base,
            tunnels.map((tunnel) => tunnel.name),
          );
      if (existing && options.mode === "copy" && existing.managed) {
        existing.routes = candidate.routes.map((route) => ({ ...route }));
        existing.catchAll = candidate.catchAll;
        existing.credentialsExists = candidate.credentialsExists;
        report.updated += 1;
        report.tunnels.push(cloneTunnel(existing));
        continue;
      }
      if (existing) {
        report.skipped += 1;
        report.warnings.push(`${path}：已导入且无需更新，跳过`);
        continue;
      }
      const now = new Date().toISOString();
      const tunnel: TunnelInfo = {
        id: newId("td"),
        name,
        uuid: candidate.tunnel ?? newUuid(),
        managed: options.mode === "copy",
        configPath:
          options.mode === "copy"
            ? `${MOCK_DATA_ROOT}\\tunnels\\${name}.yml`
            : path,
        credentialsFile: candidate.credentialsFile,
        routes: candidate.routes.map((route) => ({ ...route })),
        catchAll: candidate.catchAll,
        importedFrom: path,
        importedAt: now,
        importFingerprint: `${candidate.size}:${candidate.modifiedMs}`,
        credentialsExists: candidate.credentialsExists,
        autoStart: false,
        startedAt: null,
        lastError: null,
        pid: null,
        remoteConnections: 0,
        state: "stopped",
        createdAt: now,
        logPath: `${MOCK_DATA_ROOT}\\logs\\${name}.log`,
      };
      tunnels = [...tunnels, tunnel];
      report.created += 1;
      report.tunnels.push(cloneTunnel(tunnel));
    }
    persist();
    return Promise.resolve(report);
  }

  function tunnelNameFor(path: string): string {
    const file = path.split(/[\\/]/).pop() ?? "config.yml";
    const base = file.replace(/\.(ya?ml)(\..*)?$/i, "");
    return base === "config" ? "默认配置" : base || "导入配置";
  }

  function uniqueSuffix(base: string, taken: readonly string[]): string {
    const used = new Set(taken.map((name) => name.toLowerCase()));
    if (!used.has(base.toLowerCase())) return base;
    for (let index = 2; index < 100; index += 1) {
      const next = `${base}-${index}`;
      if (!used.has(next.toLowerCase())) return next;
    }
    return `${base}-${Date.now().toString(36)}`;
  }

  function reportsWarnings(source: readonly string[], target: string[]): void {
    for (const warning of source) if (!target.includes(warning)) target.push(warning);
  }

  /**
   * 浏览器预览里没有真实网络栈，如实返回「探测不了」而不是伪造成可达。
   * 桌面版走 Rust 的 `td_check_endpoint`。
   */
  function checkEndpoint(
    host: string,
    port: number,
    timeoutMs: number,
  ): Promise<TcpProbe> {
    void host;
    void port;
    void timeoutMs;
    return Promise.resolve({
      ok: false,
      elapsedMs: 0,
      error: "浏览器预览没有真实网络，请在桌面版里测试",
    });
  }

  function exportLogs(id: string, content: string): Promise<LogExportResult> {
    const tunnel = tunnels.find((item) => item.id === id);
    if (!tunnel) return Promise.reject(new Error("隧道不存在或已被删除"));
    const stamp = new Date()
      .toISOString()
      .replace(/\D/g, "")
      .slice(0, 14);
    return Promise.resolve({
      path: `${MOCK_DATA_ROOT}\\logs\\exports\\${tunnel.name}-${stamp}.log`,
      bytes: new TextEncoder().encode(content).length,
      lines: content.length === 0 ? 0 : content.split("\n").length,
    });
  }

  /** 浏览器预览没有真实 YAML 文件：按隧道状态现渲染一份等价的托管配置。 */
  function mockYaml(tunnel: TunnelInfo): string {
    const lines = [
      `# TunnelDeck 浏览器预览用配置（非磁盘原文）· ${tunnel.name}`,
      `tunnel: ${tunnel.uuid}`,
    ];
    if (tunnel.credentialsFile) {
      lines.push(`credentials-file: ${tunnel.credentialsFile}`);
    }
    lines.push("ingress:");
    for (const route of tunnel.routes) {
      lines.push(`  - hostname: ${route.hostname || route.service}`);
      if (route.path) lines.push(`    path: ${route.path}`);
      lines.push(`    service: ${route.service}`);
    }
    lines.push(`  - service: ${tunnel.catchAll?.trim() || "http_status:404"}`);
    return `${lines.join("\n")}\n`;
  }

  function countConfigLines(content: string): number {
    const trimmed = content.replace(/(?:\r?\n)+$/, "");
    return trimmed.length === 0 ? 0 : trimmed.split(/\r?\n/).length;
  }

  function readConfigYaml(id: string): Promise<ConfigYaml> {
    advance();
    const tunnel = tunnels.find((item) => item.id === id);
    if (!tunnel) return Promise.reject(new Error("隧道不存在或已被删除"));
    const content = mockYaml(tunnel);
    return Promise.resolve({
      path: tunnel.configPath,
      content,
      lines: countConfigLines(content),
      exportedPath: null,
    });
  }

  function exportConfig(
    id: string,
    destDir: string,
    content: string,
    fileName?: string,
  ): Promise<ConfigYaml> {
    advance();
    const tunnel = tunnels.find((item) => item.id === id);
    if (!tunnel) return Promise.reject(new Error("隧道不存在或已被删除"));
    const body = content.trim().length > 0 ? content : mockYaml(tunnel);
    const name = fileName?.trim() || yamlFileName(tunnel.name);
    const dir = destDir.replace(/[\\/]+$/, "");
    return Promise.resolve({
      path: tunnel.configPath,
      content: body,
      lines: countConfigLines(body),
      exportedPath: `${dir}\\${name}`,
    });
  }

  seedLogs();

  return {
    snapshot: () => Promise.resolve(snapshot()),
    startTunnel,
    stopTunnel,
    createTunnel,
    updateTunnel,
    deleteTunnel,
    setAutoStart,
    readLog,
    clearLog,
    detectCloudflared,
    setCloudflaredPath,
    loginCloudflare,
    saveSettings,
    scanLegacyConfigs,
    importLegacyConfigs,
    checkEndpoint,
    exportLogs,
    readConfigYaml,
    exportConfig,
    cleanupLeftovers,
  };
}
