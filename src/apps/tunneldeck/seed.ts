/**
 * 首次启动时写入本地存储的演示数据。
 *
 * 真实数据由后端命令返回；这里的数据只用于在没有 Rust 侧的开发环境里把
 * 列表、详情、日志与设置页跑通（与源应用导入 `~/.cloudflared/*.yml` 后的
 * 形态保持一致：一个运行中、一个自启、一个异常、一个只读的默认配置）。
 */
import type { CloudflaredStatus, TunnelInfo, TunnelRoute } from "./types";

export const MOCK_DATA_ROOT = "%APPDATA%\\TunnelDeck";
export const MOCK_CLOUDFLARED_PATH =
  "C:\\Program Files\\cloudflared\\cloudflared.exe";

function route(
  id: string,
  hostname: string,
  service: string,
  path?: string,
): TunnelRoute {
  return { id, hostname, service, ...(path ? { path } : {}) };
}

export function seedTunnels(now: number = Date.now()): TunnelInfo[] {
  const startedAt = new Date(now - 2 * 60 * 60 * 1000 - 37 * 60 * 1000);
  return [
    {
      id: "td_home_lab",
      name: "home-lab",
      uuid: "6f1c2a9e-3b47-4d1a-9c62-8b0e5a7d4f21",
      managed: true,
      configPath: `${MOCK_DATA_ROOT}\\tunnels\\home-lab.yml`,
      credentialsFile:
        "%USERPROFILE%\\.cloudflared\\6f1c2a9e-3b47-4d1a-9c62-8b0e5a7d4f21.json",
      routes: [
        route("rt_home_app", "app.home-lab.dev", "http://localhost:3000"),
        route("rt_home_nas", "nas.home-lab.dev", "https://192.168.1.10:5001"),
      ],
      autoStart: true,
      startedAt: startedAt.toISOString(),
      lastError: null,
      pid: 18244,
      remoteConnections: 4,
      state: "running",
      createdAt: new Date(now - 1000 * 60 * 60 * 24 * 42).toISOString(),
      logPath: `${MOCK_DATA_ROOT}\\logs\\home-lab.log`,
    },
    {
      id: "td_media_stack",
      name: "media-stack",
      uuid: "b83d7c14-90af-4e5b-a6d2-1f3c9e7a2b58",
      managed: true,
      configPath: `${MOCK_DATA_ROOT}\\tunnels\\media-stack.yml`,
      credentialsFile:
        "%USERPROFILE%\\.cloudflared\\b83d7c14-90af-4e5b-a6d2-1f3c9e7a2b58.json",
      routes: [
        route("rt_media_jellyfin", "jellyfin.example.com", "http://localhost:8096"),
        route("rt_media_requests", "requests.example.com", "http://localhost:5055"),
        route("rt_media_status", "status.example.com", "http://localhost:3001"),
      ],
      autoStart: true,
      startedAt: null,
      lastError: null,
      pid: null,
      remoteConnections: 0,
      state: "stopped",
      createdAt: new Date(now - 1000 * 60 * 60 * 24 * 18).toISOString(),
      logPath: `${MOCK_DATA_ROOT}\\logs\\media-stack.log`,
    },
    {
      id: "td_api_gateway",
      name: "api-gateway",
      uuid: "d4a06f52-7c19-4b8e-9a31-5e2d8c6f0b73",
      managed: true,
      configPath: `${MOCK_DATA_ROOT}\\tunnels\\api-gateway.yml`,
      credentialsFile:
        "%USERPROFILE%\\.cloudflared\\d4a06f52-7c19-4b8e-9a31-5e2d8c6f0b73.json",
      routes: [
        route("rt_api_main", "api.example.com", "http://localhost:8787"),
        route("rt_api_ws", "ws.example.com", "http://localhost:8787", "/ws"),
      ],
      autoStart: false,
      startedAt: null,
      lastError:
        "cloudflared 退出码 1：dial tcp 127.0.0.1:8787: connect: connection refused",
      pid: null,
      remoteConnections: 0,
      state: "error",
      createdAt: new Date(now - 1000 * 60 * 60 * 24 * 6).toISOString(),
      logPath: `${MOCK_DATA_ROOT}\\logs\\api-gateway.log`,
    },
    {
      id: "td_default_config",
      name: "默认配置",
      uuid: "",
      managed: false,
      configPath: "%USERPROFILE%\\.cloudflared\\config.yml",
      credentialsFile: null,
      routes: [
        route("rt_legacy_config", "config.example.com", "http://localhost:8080"),
      ],
      autoStart: false,
      startedAt: null,
      lastError: null,
      pid: null,
      remoteConnections: 0,
      state: "stopped",
      createdAt: new Date(now - 1000 * 60 * 60 * 24 * 90).toISOString(),
      logPath: `${MOCK_DATA_ROOT}\\logs\\default-config.log`,
    },
  ];
}

export function seedCloudflared(): CloudflaredStatus {
  return {
    path: MOCK_CLOUDFLARED_PATH,
    version: "2025.2.1",
    source: "path",
    ready: true,
    certExists: true,
    loginState: "logged-in",
    externalProcesses: 1,
    managedProcesses: 0,
    leftoverProcesses: 0,
    // mock 里放一个第三方进程，方便在没有真实 cloudflared 的浏览器里看到分级文案。
    processes: [
      {
        pid: 4242,
        class: "external",
        tunnelId: null,
        tunnelName: null,
        configPath: "%USERPROFILE%\\.cloudflared\\config.yml",
        startedAt: new Date().toISOString(),
        reason: "第三方 cloudflared，不是 TunnelDeck 启动的",
      },
    ],
  };
}
