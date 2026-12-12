/** 用途：固定高度的纵向滚动容器（细滚动条、不撑破卡片），用于日志/候选列表；何时可删：若全站只有页面级滚动、没有局部滚动区，可删。 */
import * as React from "react";

import { cn } from "@/lib/utils";

export interface ScrollAreaProps extends React.HTMLAttributes<HTMLDivElement> {
  /** Height cap of the scroll viewport in px; defaults to 240. */
  maxHeight?: number;
  /** Extra classes for the inner scroll viewport (not the frame). */
  viewportClassName?: string;
}

export function ScrollArea({
  maxHeight = 240,
  viewportClassName,
  className,
  children,
  ...props
}: ScrollAreaProps) {
  return (
    <div
      className={cn(
        "relative overflow-hidden rounded-lg border border-border bg-background",
        className,
      )}
      {...props}
    >
      <div
        tabIndex={0}
        className={cn(
          "overflow-y-auto overflow-x-hidden p-1 focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring",
          viewportClassName,
        )}
        style={{ maxHeight }}
      >
        {children}
      </div>
    </div>
  );
}