import * as React from "react";

import { entryKey, type NavEntry, type NavPosition } from "@/lib/nav-order";

/**
 * Reordering the sidebar with a real pointer drag.
 *
 * The previous implementation used HTML5 drag & drop (`draggable` +
 * dragover/drop). It worked in a browser but not in the WebView2 window: the
 * drop never landed on a `[data-nav-row]` because the drag image and the drop
 * target are composited differently, and starting the drag on the expand
 * chevron hit the button instead (`draggable` is inherited by children).
 *
 * This hook drives the interaction with pointer events instead:
 *
 * - a 4 px movement threshold separates a click (still navigates) from a drag;
 * - while dragging, the drop slot is resolved from `elementFromPoint`, so the
 *   native drag image / dataTransfer never matters;
 * - the row's own handlers are attached by the shell to `[data-nav-row]`;
 *   control buttons opt out with `[data-nav-app-toggle]` / `[data-nav-no-drag]`;
 * - the click that follows a completed drag is swallowed once, so releasing
 *   the row does not navigate.
 *
 * Ordering itself stays in `src/lib/nav-order.ts` (`moveEntryAt`); the hook
 * only reports `onMove(from, to)`.
 */

const DRAG_THRESHOLD = 4;
const EDGE_SCROLL = 28;
const EDGE_STEP = 16;

interface ActiveDrag {
  key: string;
  from: NavPosition;
  /** Pointer moved past the threshold: this is a drag, not a click. */
  active: boolean;
  startX: number;
  startY: number;
}

export interface NavDragResult {
  /** Key of the entry being dragged, or null. */
  dragging: { key: string; from: NavPosition } | null;
  /** Insertion slot under the pointer, or null. */
  dropTarget: NavPosition | null;
  /** Pointer handlers a row must spread when `rail` is false. */
  rowProps: (
    entry: NavEntry,
    from: NavPosition,
  ) => { onPointerDown: (event: React.PointerEvent<HTMLElement>) => void };
}

function positionsEqual(a: NavPosition | null, b: NavPosition | null): boolean {
  return Boolean(a && b && a.group === b.group && a.index === b.index);
}

/** Insertion slot under (x, y); null when the pointer is outside the nav. */
function hitTest(x: number, y: number): NavPosition | null {
  if (typeof document === "undefined") return null;
  const element = document.elementFromPoint(x, y);
  if (!element) return null;

  const row = element.closest<HTMLElement>("[data-nav-row]");
  if (row) {
    const group = row.closest<HTMLElement>("[data-nav-group]")?.dataset
      .navGroup;
    const index = Number(row.dataset.navIndex);
    if (!group || !Number.isFinite(index)) return null;
    const rect = row.getBoundingClientRect();
    // Upper half inserts before the row, lower half after it.
    const after = y > rect.top + rect.height / 2;
    return { group: group as NavPosition["group"], index: index + (after ? 1 : 0) };
  }

  // Pointer is inside a section but not over a row (padding / empty section):
  // append at the end of that section.
  const section = element.closest<HTMLElement>("[data-nav-group]");
  const group = section?.dataset.navGroup;
  if (section && group) {
    return {
      group: group as NavPosition["group"],
      index: section.querySelectorAll("[data-nav-row]").length,
    };
  }
  return null;
}

/** Scroll the nav column when the pointer reaches its top/bottom edge. */
function edgeScroll(y: number): void {
  const nav = document.querySelector<HTMLElement>("[data-sidebar-nav]");
  if (!nav) return;
  const rect = nav.getBoundingClientRect();
  if (y < rect.top + EDGE_SCROLL) nav.scrollTop -= EDGE_STEP;
  else if (y > rect.bottom - EDGE_SCROLL) nav.scrollTop += EDGE_STEP;
}

export function useNavDrag({
  onMove,
}: {
  onMove: (from: NavPosition, to: NavPosition) => void;
}): NavDragResult {
  const [dragging, setDragging] = React.useState<{
    key: string;
    from: NavPosition;
  } | null>(null);
  const [dropTarget, setDropTarget] = React.useState<NavPosition | null>(null);

  const pending = React.useRef<ActiveDrag | null>(null);
  const dropTargetRef = React.useRef<NavPosition | null>(null);
  const cleanupRef = React.useRef<(() => void) | null>(null);
  const onMoveRef = React.useRef(onMove);

  React.useEffect(() => {
    onMoveRef.current = onMove;
  }, [onMove]);

  const finish = React.useCallback((commit: boolean) => {
    cleanupRef.current?.();
    cleanupRef.current = null;
    const current = pending.current;
    pending.current = null;
    const to = dropTargetRef.current;
    dropTargetRef.current = null;
    document.body.style.userSelect = "";
    document.body.style.cursor = "";
    setDragging(null);
    setDropTarget(null);
    if (commit && current?.active && to) {
      onMoveRef.current(current.from, to);
    }
  }, []);

  /** Swallow the click emitted right after a drag release (once). */
  const swallowClick = React.useCallback(() => {
    const onClick = (event: MouseEvent) => {
      event.preventDefault();
      event.stopPropagation();
      window.removeEventListener("click", onClick, true);
    };
    window.addEventListener("click", onClick, true);
    window.setTimeout(
      () => window.removeEventListener("click", onClick, true),
      400,
    );
  }, []);

  const begin = React.useCallback(
    (
      event: React.PointerEvent<HTMLElement>,
      entry: NavEntry,
      from: NavPosition,
    ) => {
      if (event.button !== 0 || pending.current) return;
      const target = event.target as HTMLElement | null;
      // Chevron button / any explicit opt-out starts no drag.
      if (target?.closest("[data-nav-app-toggle]")) return;
      if (target?.closest("[data-nav-no-drag]")) return;

      pending.current = {
        key: entryKey(entry),
        from,
        active: false,
        startX: event.clientX,
        startY: event.clientY,
      };

      const onPointerMove = (move: PointerEvent) => {
        const current = pending.current;
        if (!current) return;
        const dx = move.clientX - current.startX;
        const dy = move.clientY - current.startY;
        if (!current.active) {
          if (Math.abs(dx) < DRAG_THRESHOLD && Math.abs(dy) < DRAG_THRESHOLD) {
            return;
          }
          current.active = true;
          setDragging({ key: current.key, from: current.from });
          document.body.style.userSelect = "none";
          document.body.style.cursor = "grabbing";
        }
        // No native drag: keep the pointer from selecting text or scrolling.
        move.preventDefault();
        edgeScroll(move.clientY);
        const target = hitTest(move.clientX, move.clientY);
        if (!positionsEqual(dropTargetRef.current, target)) {
          dropTargetRef.current = target;
          setDropTarget(target);
        }
      };

      const onPointerUp = () => {
        const active = Boolean(pending.current?.active);
        if (active) swallowClick();
        finish(active);
      };

      const onPointerCancel = () => finish(false);

      const onKeyDown = (key: KeyboardEvent) => {
        if (key.key === "Escape") finish(false);
      };

      window.addEventListener("pointermove", onPointerMove, { passive: false });
      window.addEventListener("pointerup", onPointerUp);
      window.addEventListener("pointercancel", onPointerCancel);
      window.addEventListener("keydown", onKeyDown);
      cleanupRef.current = () => {
        window.removeEventListener("pointermove", onPointerMove);
        window.removeEventListener("pointerup", onPointerUp);
        window.removeEventListener("pointercancel", onPointerCancel);
        window.removeEventListener("keydown", onKeyDown);
      };
    },
    [finish, swallowClick],
  );

  React.useEffect(
    () => () => {
      // Unmount mid-drag (route change, edition swap): drop listeners.
      cleanupRef.current?.();
      cleanupRef.current = null;
      pending.current = null;
      document.body.style.userSelect = "";
      document.body.style.cursor = "";
    },
    [],
  );

  const rowProps = React.useCallback(
    (entry: NavEntry, from: NavPosition) => ({
      onPointerDown: (event: React.PointerEvent<HTMLElement>) =>
        begin(event, entry, from),
    }),
    [begin],
  );

  return { dragging, dropTarget, rowProps };
}
