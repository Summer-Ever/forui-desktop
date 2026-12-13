/** 用途：页内右侧抽屉（无遮罩、不抢焦点层），用于详情/编辑面板与列表并排；何时可删：若页面没有任何"临时详情面板"需求，可删。 */
import * as React from "react";
import { X } from "lucide-react";

import { cn } from "@/lib/utils";

export interface SheetProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: React.ReactNode;
  description?: React.ReactNode;
  children?: React.ReactNode;
  footer?: React.ReactNode;
  /** Content shown behind the panel (a list, a preview…) so the drawer reads as in-page. */
  background?: React.ReactNode;
  /** Panel width in px; defaults to 320. */
  width?: number;
  className?: string;
  /** Must wrap this component; the panel is absolutely positioned inside it.
   *  容器必须有确定高度（`absolute inset-0` / `h-full` 等）：抽屉是 `inset-y-0` 的绝对定位元素，
   *  容器高度为 0 时抽屉会被 `overflow-hidden` 裁成 0 高，表现为“点了没反应”。 */
  containerClassName?: string;
}

export function Sheet({
  open,
  onOpenChange,
  title,
  description,
  children,
  footer,
  background,
  width = 320,
  className,
  containerClassName,
}: SheetProps) {
  React.useEffect(() => {
    if (!open) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      // 抽屉是叠在 PageOverlay 之上的最上层浮层：Esc 只关抽屉，
      // 不再冒泡到 window 让宿主整页一起关掉（否则用户会直接掉出项目页）。
      event.stopPropagation();
      onOpenChange(false);
    };
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, [open, onOpenChange]);

  return (
    <div className={cn("relative overflow-hidden", containerClassName)}>
      {background ? <div className="h-full">{background}</div> : null}
      {open ? (
        <aside
          aria-label={typeof title === "string" ? title : "详情面板"}
          style={{ width }}
          className={cn(
            "absolute inset-y-0 right-0 z-20 flex max-w-full flex-col border-l border-border bg-card text-card-foreground shadow-xl animate-in fade-in-0 duration-200",
            className,
          )}
        >
          <header className="flex items-start gap-2 border-b border-border px-4 py-3">
            <div className="min-w-0 flex-1">
              <h3 className="truncate text-sm font-semibold text-foreground">
                {title}
              </h3>
              {description ? (
                <p className="mt-0.5 text-xs leading-relaxed text-muted-foreground">
                  {description}
                </p>
              ) : null}
            </div>
            <button
              type="button"
              aria-label="关闭面板"
              onClick={() => onOpenChange(false)}
              className="inline-flex size-7 shrink-0 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-accent hover:text-accent-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/50"
            >
              <X className="size-4" />
            </button>
          </header>
          <div className="min-h-0 flex-1 overflow-y-auto px-4 py-3 text-sm">
            {children}
          </div>
          {footer ? (
            <footer className="flex items-center justify-end gap-2 border-t border-border bg-muted/30 px-4 py-2.5">
              {footer}
            </footer>
          ) : null}
        </aside>
      ) : null}
    </div>
  );
}