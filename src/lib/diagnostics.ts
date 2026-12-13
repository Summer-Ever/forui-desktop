import { getName, getTauriVersion, getVersion } from "@tauri-apps/api/app";
import { getCurrentWindow } from "@tauri-apps/api/window";

import { APP_TITLE } from "@/lib/edition";
import { APP_VERSION } from "@/lib/navigation";
import type { Preferences } from "@/lib/preferences";

/** Everything the 关于 / 诊断 pages and the "复制诊断信息" action report. */
export interface DiagnosticsSnapshot {
  product: string;
  version: string;
  tauriVersion: string;
  builtAt: string;
  runtime: string;
  webview: string;
  os: string;
  windowSize: string;
  scale: {
    dpr: number;
    zoom: number;
    deviceFactor: number;
    fontScale: number;
    uiScale: number;
    followSystemFontSize: boolean;
  };
  theme: string;
  density: string;
  viewport: string;
  userAgent: string;
}

interface CrispBridge {
  pixelRatio?: number;
  nativeScale?: number | null;
  systemTextScale?: number;
  zoom?: number;
  deviceFactor?: number;
  fontScale?: number;
  followSystemFontSize?: boolean;
}

/** `2026-12-12 20:00` — build stamp injected by Vite (`__BUILD_TIME__`). */
export const BUILD_TIME: string =
  typeof __BUILD_TIME__ === "string" ? __BUILD_TIME__ : "—";

function readWebViewVersion(): string {
  const ua = navigator.userAgent;
  const edge = ua.match(/Edg\/([\d.]+)/);
  if (edge) return `WebView2 ${edge[1]}`;
  const chrome = ua.match(/Chrome\/([\d.]+)/);
  if (chrome) return `Chromium ${chrome[1]}`;
  return "未知内核";
}

function readOsVersion(): string {
  // `navigator.userAgentData` is present in Chromium 90+; the platformVersion
  // is the Windows build number without the "10.0." prefix.
  const nav = navigator as Navigator & {
    userAgentData?: {
      platform?: string;
      platformVersion?: string;
    };
  };
  const data = nav.userAgentData;
  if (data?.platform) {
    const version = data.platformVersion?.trim();
    if (/Windows/i.test(data.platform)) {
      // Edge reports the Windows build as "0.1.0" (Win10) / "13..15" (Win11);
      // an empty string is common on older WebView2 builds.
      if (!version) return "Windows 10/11";
      const major = Number.parseInt(version, 10);
      return major >= 13 ? `Windows 11 · ${version}` : `Windows 10 · ${version}`;
    }
    return version ? `${data.platform} ${version}` : data.platform;
  }
  if (/Windows NT 10\.0/.test(navigator.userAgent)) return "Windows 10/11";
  return navigator.platform || "未知系统";
}

function readViewport(): string {
  return `${window.innerWidth}×${window.innerHeight}`;
}

export async function collectDiagnostics(
  prefs: Preferences,
): Promise<DiagnosticsSnapshot> {
  const crisp = (window as Window & { __crisp?: CrispBridge }).__crisp ?? {};

  let product = APP_TITLE;
  // `package.json` version via Vite define — the browser preview fallback.
  let version = APP_VERSION;
  let tauriVersion = "—";
  let windowSize = `${window.outerWidth}×${window.outerHeight}`;

  try {
    product = await getName();
    version = await getVersion();
  } catch {
    /* running in the browser preview — keep the defaults */
  }
  try {
    tauriVersion = await getTauriVersion();
  } catch {
    tauriVersion = "—";
  }
  try {
    const size = await getCurrentWindow().innerSize();
    windowSize = `${size.width}×${size.height}`;
  } catch {
    /* browser preview: the CSS viewport is the only truth */
  }

  return {
    product,
    version,
    tauriVersion,
    builtAt: BUILD_TIME,
    runtime: `Tauri ${tauriVersion}`,
    webview: readWebViewVersion(),
    os: readOsVersion(),
    windowSize,
    scale: {
      dpr: crisp.pixelRatio ?? window.devicePixelRatio ?? 1,
      zoom: crisp.zoom ?? 1,
      deviceFactor: crisp.deviceFactor ?? 1,
      fontScale: prefs.fontScale,
      uiScale: prefs.uiScale,
      followSystemFontSize: prefs.followSystemFontSize,
    },
    theme: prefs.themeMode,
    density: prefs.density,
    viewport: readViewport(),
    userAgent: navigator.userAgent,
  };
}

/** Flat `key: value` rendering — what the clipboard and the 关于 page show. */
export function formatDiagnostics(snapshot: DiagnosticsSnapshot): string {
  const lines = [
    `${snapshot.product} ${snapshot.version}`,
    `Tauri:        ${snapshot.tauriVersion}`,
    `构建时间:     ${snapshot.builtAt}`,
    `内核:         ${snapshot.webview}`,
    `系统:         ${snapshot.os}`,
    `窗口:         ${snapshot.windowSize}  (CSS 视口 ${snapshot.viewport})`,
    `DPI:          ${snapshot.scale.dpr}×  (缩放 ${snapshot.scale.zoom.toFixed(4)})`,
    `设备系数:     ${snapshot.scale.deviceFactor}`,
    `字体缩放:     ${Math.round(snapshot.scale.fontScale * 100)}%` +
      (snapshot.scale.followSystemFontSize ? "（跟随系统）" : ""),
    `界面缩放:     ${Math.round(snapshot.scale.uiScale * 100)}%`,
    `主题 / 密度:  ${snapshot.theme} / ${snapshot.density}`,
    "",
    `UA: ${snapshot.userAgent}`,
  ];
  return lines.join("\n");
}

/** Clipboard helper that never throws — the caller decides what to show. */
export async function copyDiagnostics(prefs: Preferences): Promise<boolean> {
  try {
    const snapshot = await collectDiagnostics(prefs);
    await navigator.clipboard.writeText(formatDiagnostics(snapshot));
    return true;
  } catch {
    return false;
  }
}
