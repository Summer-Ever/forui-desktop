/** 用途：可拖拽的两栏分隔布局（列表/详情、代码/预览），支持双击复位与方向键微调；何时可删：若页面布局都是固定 grid、没有可调分栏需求，可删。 */
import * as React from "react";
import { GripVertical } from "lucide-react";

import { cn } from "@/lib/utils";

export interface ResizableProps {
  start: React.ReactNode;
  end: React.ReactNode;
  /** Initial size of the start pane in percent. Defaults to 50. */
  defaultSize?: number;
  minSize?: number;
  maxSize?: number;
  className?: string;
  /** Height of the demo surface in px; the panes fill it. */
  height?: number;
  startLabel?: string;
  endLabel?: string;
}

export function Resizable({
  start,
  end,
  defaultSize = 50,
  minSize = 20,
  maxSize = 80,
  className,
  height = 220,
  startLabel = "左侧面板",
  endLabel = "右侧面板",
}: ResizableProps) {
  const containerRef = React.useRef<HTMLDivElement>(null);
  const [size, setSize] = React.useState(
    Math.min(maxSize, Math.max(minSize, defaultSize)),
  );
  const [dragging, setDragging] = React.useState(false);

  const setFromClientX = React.useCallback(
    (clientX: number) => {
      const rect = containerRef.current?.getBoundingClientRect();
      if (!rect || rect.width === 0) return;
      const percent = ((clientX - rect.left) / rect.width) * 100;
      setSize(Math.min(maxSize, Math.max(minSize, percent)));
    },
    [maxSize, minSize],
  );

  React.useEffect(() => {
    if (!dragging) return;
    const onPointerMove = (event: PointerEvent) => {
      event.preventDefault();
      setFromClientX(event.clientX);
    };
    const onPointerUp = () => setDragging(false);
    document.addEventListener("pointermove", onPointerMove);
    document.addEventListener("pointerup", onPointerUp);
    document.body.style.cursor = "col-resize";
    document.body.style.userSelect = "none";
    return () => {
      document.removeEventListener("pointermove", onPointerMove);
      document.removeEventListener("pointerup", onPointerUp);
      document.body.style.cursor = "";
      document.body.style.userSelect = "";
    };
  }, [dragging, setFromClientX]);

  return (
    <div
      ref={containerRef}
      className={cn(
        "flex w-full overflow-hidden rounded-lg border border-border bg-background",
        className,
      )}
      style={{ height }}
    >
      <div
        style={{ width: `${size}%` }}
        className="min-w-0 overflow-auto p-3 text-xs text-muted-foreground"
      >
        <p className="mb-1 text-2xs font-medium uppercase tracking-wide text-foreground/60">
          {startLabel}
        </p>
        {start}
      </div>

      <div
        role="separator"
        aria-orientation="vertical"
        aria-label="拖拽调整分栏宽度"
        aria-valuenow={Math.round(size)}
        aria-valuemin={minSize}
        aria-valuemax={maxSize}
        tabIndex={0}
        onPointerDown={(event) => {
          event.preventDefault();
          setDragging(true);
        }}
        onDoubleClick={() => setSize(defaultSize)}
        onKeyDown={(event) => {
          const step = event.shiftKey ? 10 : 2;
          if (event.key === "ArrowLeft") {
            event.preventDefault();
            setSize((current) => Math.max(minSize, current - step));
          } else if (event.key === "ArrowRight") {
            event.preventDefault();
            setSize((current) => Math.min(maxSize, current + step));
          } else if (event.key === "Home") {
            event.preventDefault();
            setSize(minSize);
          } else if (event.key === "End") {
            event.preventDefault();
            setSize(maxSize);
          }
        }}
        className={cn(
          "relative flex w-2 shrink-0 cursor-col-resize touch-none items-center justify-center border-x border-border bg-muted/40 transition-colors hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/50",
          dragging && "bg-accent",
        )}
      >
        <GripVertical className="size-3 text-muted-foreground" />
      </div>

      <div className="min-w-0 flex-1 overflow-auto p-3 text-xs text-muted-foreground">
        <p className="mb-1 text-2xs font-medium uppercase tracking-wide text-foreground/60">
          {endLabel}
        </p>
        {end}
      </div>
    </div>
  );
}