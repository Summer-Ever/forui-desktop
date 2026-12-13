/**
 * 窗口级拖放接线（spec C）。
 *
 * `tauri.conf.json` 里 `dragDropEnabled: true` 之后，Windows WebView2 不再把
 * 系统拖放变成 HTML5 `drop` 事件（页面只能拿到文件名），绝对路径必须从 Tauri 的
 * `onDragDropEvent` 读。浏览器预览环境没有这条通道，保留页面自己的 HTML5 `onDrop`。
 */

import * as React from "react";

import { hasOpenOverlay, useOverlayLayer } from "@/components/page-overlay";
import { bridgeAvailable } from "./tauri-bridge";

export interface HostDropOptions {
  /** 拖放落地时回调绝对路径（目录与文件都可能出现，由调用方决定是否递归）。 */
  onPaths: (paths: readonly string[]) => void;
  /** 可选：进入/离开窗口时的视觉反馈。 */
  onActiveChange?: (active: boolean) => void;
}

interface DragDropPayload {
  type: "enter" | "over" | "drop" | "leave";
  paths?: string[];
  position?: { x: number; y: number };
}

/**
 * 订阅宿主窗口的拖放事件；非桌面宿主时什么都不做（页面继续用 HTML5 拖放）。
 */
export function useHostDrop({ onPaths, onActiveChange }: HostDropOptions): void {
  const handlersRef = React.useRef({ onPaths, onActiveChange });
  handlersRef.current = { onPaths, onActiveChange };

  // A page below an open overlay stays mounted (requirement 5/6), so it keeps
  // its window-level drop subscription. Only the topmost layer may react: the
  // base page forwards nothing while an overlay is mounted.
  const layer = useOverlayLayer();
  const layerRef = React.useRef(layer);
  layerRef.current = layer;

  React.useEffect(() => {
    if (!bridgeAvailable()) return;
    let disposed = false;
    let unlisten: (() => void) | undefined;

    void (async () => {
      try {
        const { getCurrentWebview } = await import("@tauri-apps/api/webview");
        const off = await getCurrentWebview().onDragDropEvent((event) => {
          const payload = event.payload as DragDropPayload;
          const forwarded = !(layerRef.current === "base" && hasOpenOverlay());
          // Diagnostic trail (read by the CDP round checks): base pages must
          // report forwarded:false while an overlay owns the drop.
          console.debug("[host-drop]", {
            layer: layerRef.current,
            type: payload.type,
            forwarded,
          });
          if (!forwarded) return;
          if (payload.type === "drop") {
            handlersRef.current.onActiveChange?.(false);
            handlersRef.current.onPaths(payload.paths ?? []);
            return;
          }
          handlersRef.current.onActiveChange?.(
            payload.type === "enter" || payload.type === "over",
          );
        });
        if (disposed) off();
        else unlisten = off;
      } catch {
        // 老版本宿主没有 webview 拖放 API：静默退回 HTML5 路径。
      }
    })();

    return () => {
      disposed = true;
      unlisten?.();
    };
  }, []);
}
