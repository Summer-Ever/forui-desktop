/** 用途：悬停/聚焦后浮出的补充信息卡（用户概要、链接预览），鼠标移开即消失；何时可删：若信息都能放进行内且没有悬浮预览需求，可删。 */
import * as React from "react";

import { cn } from "@/lib/utils";

export interface HoverCardProps {
  trigger: React.ReactNode;
  children: React.ReactNode;
  /** "end" anchors the panel to the trigger's right edge. */
  align?: "start" | "end";
  openDelay?: number;
  closeDelay?: number;
  className?: string;
}

export function HoverCard({
  trigger,
  children,
  align = "start",
  openDelay = 120,
  closeDelay = 80,
  className,
}: HoverCardProps) {
  const [open, setOpen] = React.useState(false);
  const timer = React.useRef<number | null>(null);

  const clearTimer = React.useCallback(() => {
    if (timer.current !== null) {
      window.clearTimeout(timer.current);
      timer.current = null;
    }
  }, []);

  const schedule = React.useCallback(
    (next: boolean, delay: number) => {
      clearTimer();
      timer.current = window.setTimeout(() => {
        setOpen(next);
        timer.current = null;
      }, delay);
    },
    [clearTimer],
  );

  React.useEffect(() => clearTimer, [clearTimer]);

  React.useEffect(() => {
    if (!open) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") setOpen(false);
    };
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, [open]);

  return (
    <span
      className="relative inline-flex"
      onMouseEnter={() => schedule(true, openDelay)}
      onMouseLeave={() => schedule(false, closeDelay)}
      onFocusCapture={() => schedule(true, 0)}
      onBlurCapture={() => schedule(false, 0)}
    >
      {trigger}
      {open ? (
        <div
          role="note"
          className={cn(
            "absolute top-full z-30 mt-2 w-64 animate-in rounded-lg border border-border bg-popover p-3 text-popover-foreground shadow-md fade-in-0 duration-150",
            align === "end" ? "right-0" : "left-0",
            className,
          )}
        >
          {children}
        </div>
      ) : null}
    </span>
  );
}