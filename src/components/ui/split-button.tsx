/** 用途：主操作 + 附属操作合成一个按钮组（如「保存」+ 更多保存方式），附属项用绝对定位菜单；何时可删：若没有"主操作带变体"的场景，可删。 */
import * as React from "react";
import { ChevronDown } from "lucide-react";

import { cn } from "@/lib/utils";

export interface SplitButtonAction {
  label: string;
  onSelect: () => void;
  disabled?: boolean;
  destructive?: boolean;
}

export interface SplitButtonProps {
  label: React.ReactNode;
  onClick: () => void;
  actions: readonly SplitButtonAction[];
  disabled?: boolean;
  className?: string;
  menuLabel?: string;
}

export function SplitButton({
  label,
  onClick,
  actions,
  disabled = false,
  className,
  menuLabel = "更多操作",
}: SplitButtonProps) {
  const [open, setOpen] = React.useState(false);
  const rootRef = React.useRef<HTMLDivElement>(null);

  React.useEffect(() => {
    if (!open) return;
    const onPointerDown = (event: PointerEvent) => {
      if (!rootRef.current?.contains(event.target as Node)) setOpen(false);
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") setOpen(false);
    };
    document.addEventListener("pointerdown", onPointerDown);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [open]);

  const base =
    "inline-flex h-9 items-center justify-center bg-primary text-sm font-medium text-primary-foreground shadow-sm transition-colors hover:bg-primary/90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/50 disabled:pointer-events-none disabled:opacity-50";

  return (
    <div ref={rootRef} className={cn("relative inline-flex", className)}>
      <button
        type="button"
        disabled={disabled}
        onClick={onClick}
        className={cn(base, "gap-2 rounded-l-md px-4")}
      >
        {label}
      </button>
      <button
        type="button"
        disabled={disabled}
        aria-label={menuLabel}
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={() => setOpen((current) => !current)}
        className={cn(base, "rounded-r-md border-l border-primary-foreground/25 px-2")}
      >
        <ChevronDown className="size-4" />
      </button>

      {open ? (
        <div
          role="menu"
          aria-label={menuLabel}
          className="absolute right-0 top-full z-30 mt-1 min-w-48 overflow-hidden rounded-md border border-border bg-popover p-1 text-popover-foreground shadow-md animate-in fade-in-0 duration-150"
        >
          {actions.map((action) => (
            <button
              key={action.label}
              type="button"
              role="menuitem"
              disabled={action.disabled}
              onClick={() => {
                if (action.disabled) return;
                action.onSelect();
                setOpen(false);
              }}
              className={cn(
                "flex w-full items-center rounded-sm px-2 py-1.5 text-left text-sm transition-colors disabled:pointer-events-none disabled:opacity-50",
                action.destructive
                  ? "text-destructive hover:bg-destructive/10"
                  : "text-foreground hover:bg-accent hover:text-accent-foreground",
              )}
            >
              {action.label}
            </button>
          ))}
        </div>
      ) : null}
    </div>
  );
}