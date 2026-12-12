import * as React from "react";
import { getCurrentWindow } from "@tauri-apps/api/window";

import { isTauriHost } from "@/components/window-controls";

/**
 * Same union as `@tauri-apps/api/window`'s (unexported) `ResizeDirection`.
 */
type ResizeDirection =
  | "East"
  | "North"
  | "NorthEast"
  | "NorthWest"
  | "South"
  | "SouthEast"
  | "SouthWest"
  | "West";

/**
 * Invisible resize borders for the frameless window.
 *
 * With `decorations: false` the OS frame is gone, so the window has to offer
 * its own edge hit-boxes. Each 5px strip (10px corners) starts a native resize
 * loop through `startResizeDragging`, which behaves exactly like dragging a
 * real window border (including the 125% DPI snapping).
 *
 * Rendered *outside* `.ui-scale-root` on purpose: `zoom` would otherwise scale
 * the hit-boxes along with the UI.
 */
const THICKNESS = 5;

type Zone = {
  direction: ResizeDirection;
  className: string;
  style: React.CSSProperties;
};

const ZONES: Zone[] = [
  {
    direction: "North",
    className: "cursor-ns-resize",
    style: { left: 0, right: 0, top: 0, height: THICKNESS },
  },
  {
    direction: "South",
    className: "cursor-ns-resize",
    style: { left: 0, right: 0, bottom: 0, height: THICKNESS },
  },
  {
    direction: "West",
    className: "cursor-ew-resize",
    style: { top: 0, bottom: 0, left: 0, width: THICKNESS },
  },
  {
    direction: "East",
    className: "cursor-ew-resize",
    style: { top: 0, bottom: 0, right: 0, width: THICKNESS },
  },
  {
    direction: "NorthWest",
    className: "cursor-nwse-resize",
    style: { top: 0, left: 0, width: THICKNESS * 2, height: THICKNESS * 2 },
  },
  {
    direction: "NorthEast",
    className: "cursor-nesw-resize",
    style: { top: 0, right: 0, width: THICKNESS * 2, height: THICKNESS * 2 },
  },
  {
    direction: "SouthWest",
    className: "cursor-nwse-resize",
    style: {
      bottom: 0,
      left: 0,
      width: THICKNESS * 2,
      height: THICKNESS * 2,
    },
  },
  {
    direction: "SouthEast",
    className: "cursor-nesw-resize",
    style: {
      bottom: 0,
      right: 0,
      width: THICKNESS * 2,
      height: THICKNESS * 2,
    },
  },
];

export function ResizeEdges() {
  return (
    <div aria-hidden className="pointer-events-none fixed inset-0 z-[9999]">
      {ZONES.map((zone) => (
        <div
          key={zone.direction}
          className={`pointer-events-auto absolute ${zone.className}`}
          style={zone.style}
          onPointerDown={(event) => {
            event.preventDefault();
            if (!isTauriHost()) return;
            void getCurrentWindow()
              .startResizeDragging(zone.direction)
              .catch(() => {
                /* not resizeable right now */
              });
          }}
        />
      ))}
    </div>
  );
}
