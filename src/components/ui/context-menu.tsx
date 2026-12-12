/** 用途：右键（或 Shift+F10）唤出的上下文操作菜单，绝对定位在触发区域内；何时可删：若列表操作都放在行尾按钮/下拉里、没有右键习惯需求，可删。 */
import * as React from "react";

import { cn } from "@/lib/utils";

export interface ContextMenuItem {
  label: string;
  onSelect: () => void;
  icon?: React.ReactNode;
  destructive?: boolean;
  disabled?: boolean;
  /** Render a divider above this item. */
  separatorBefore?: boolean;
  shortcut?: string;
}

export interface ContextMenuProps {
  items: readonly ContextMenuItem[];
  children: React.ReactNode;
  /** Optional panel heading, e.g. the row name. */
  label?: string;
  className?: string;
}

export function ContextMenu({
  items,
  children,
  label,
  className,
}: ContextMenuProps) {
  const [position, setPosition] = React.useState<{
    x: number;
    y: number;
  } | null>(null);
  const areaRef = React.useRef<HTMLDivElement>(null);
  const panelRef = React.useRef<HTMLDivElement>(null);

  const close = React.useCallback(() => setPosition(null), []);

  React.useEffect(() => {
    if (!position) return;
    const onPointerDown = (event: PointerEvent) => {
      if (!panelRef.current?.contains(event.target as Node)) close();
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") close();
    };
    document.addEventListener("pointerdown", onPointerDown);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [position, close]);

  const openAt = (clientX: number, clientY: number) => {
    const rect = areaRef.current?.getBoundingClientRect();
    if (!rect) return;
    setPosition({ x: clientX - rect.left, y: clientY - rect.top });
  };

  return (
    <div
      ref={areaRef}
      className={cn("relative", className)}
      onContextMenu={(event) => {
        event.preventDefault();
        openAt(event.clientX, event.clientY);
      }}
    >
      {children}
      {position ? (
        <div
          ref={panelRef}
          role="menu"
          aria-label={label ?? "上下文菜单"}
          style={{ left: position.x, top: position.y }}
          className="absolute z-40 min-w-44 overflow-hidden rounded-md border border-border bg-popover p-1 text-popover-foreground shadow-md animate-in fade-in-0 duration-150"
        >
          {label ? (
            <p className="px-2 py-1 text-2xs font-medium uppercase tracking-wide text-muted-foreground">
              {label}
            </p>
          ) : null}
          {items.map((item, index) => (
            <React.Fragment key={`${item.label}-${index}`}>
              {item.separatorBefore ? (
                <div className="my-1 h-px bg-border" role="separator" />
              ) : null}
              <button
                type="button"
                role="menuitem"
                disabled={item.disabled}
                onClick={() => {
                  if (item.disabled) return;
                  item.onSelect();
                  close();
                }}
                className={cn(
                  "flex w-full items-center gap-2 rounded-sm px-2 py-1.5 text-left text-sm transition-colors disabled:pointer-events-none disabled:opacity-50",
                  item.destructive
                    ? "text-destructive hover:bg-destructive/10"
                    : "text-foreground hover:bg-accent hover:text-accent-foreground",
                )}
              >
                {item.icon ? (
                  <span className="flex size-3.5 shrink-0 items-center justify-center [&>svg]:size-3.5">
                    {item.icon}
                  </span>
                ) : null}
                <span className="flex-1 truncate">{item.label}</span>
                {item.shortcut ? (
                  <span className="num text-2xs text-muted-foreground">
                    {item.shortcut}
                  </span>
                ) : null}
              </button>
            </React.Fragment>
          ))}
        </div>
      ) : null}
    </div>
  );
}