import * as React from "react";

import { cn } from "@/lib/utils";

interface TileGroupProps {
  label?: string;
  description?: string;
  children: React.ReactNode;
  className?: string;
}

/**
 * Bordered, divider-separated tile list with an optional label/description —
 * the Tauri counterpart of `FTileGroup`.
 */
export function TileGroup({
  label,
  description,
  children,
  className,
}: TileGroupProps) {
  return (
    <div
      data-tile-group={label ?? undefined}
      className={cn("flex flex-col gap-2", className)}
    >
      {label || description ? (
        <div className="flex flex-col gap-0.5">
          {label ? (
            <span className="text-sm font-medium text-foreground">
              {label}
            </span>
          ) : null}
          {description ? (
            <span className="text-xs text-muted-foreground">
              {description}
            </span>
          ) : null}
        </div>
      ) : null}
      <div className="divide-y divide-border/70 overflow-hidden rounded-lg bg-card">
        {children}
      </div>
    </div>
  );
}

interface TileProps {
  /** Leading adornment (icon or checkbox). */
  icon?: React.ReactNode;
  title: React.ReactNode;
  subtitle?: React.ReactNode;
  /** Trailing badge placed before the suffix. */
  details?: React.ReactNode;
  /** Far-right control (switch, slider, chevron…). */
  suffix?: React.ReactNode;
  onPress?: () => void;
  className?: string;
  /** Anchor used by the command palette deep links. */
  id?: string;
  /** Optional stable hook for headless tests, rendered as `data-setting-row`. */
  dataSettingRow?: string;
}

export function Tile({
  icon,
  title,
  subtitle,
  details,
  suffix,
  onPress,
  className,
  id,
  dataSettingRow,
}: TileProps) {
  const interactive = typeof onPress === "function";

  return (
    <div
      id={id}
      data-setting-row={dataSettingRow}
      role={interactive ? "button" : undefined}
      tabIndex={interactive ? 0 : undefined}
      onClick={onPress}
      onKeyDown={
        interactive
          ? (event) => {
              if (event.key === "Enter" || event.key === " ") {
                event.preventDefault();
                onPress?.();
              }
            }
          : undefined
      }
      className={cn(
        "flex flex-wrap items-start gap-x-3 gap-y-2 px-3.5 py-3",
        interactive &&
          "cursor-pointer transition-colors hover:bg-accent/60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/50 focus-visible:ring-inset",
        className,
      )}
    >
      {icon ? (
        <span className="mt-0.5 flex size-[18px] shrink-0 items-center justify-center text-muted-foreground [&>svg]:size-[18px]">
          {icon}
        </span>
      ) : null}
      <div className="flex min-w-0 flex-1 basis-40 flex-col gap-0.5">
        <span className="text-sm font-medium leading-snug text-foreground">
          {title}
        </span>
        {subtitle ? (
          <span className="text-xs leading-snug text-muted-foreground">
            {subtitle}
          </span>
        ) : null}
      </div>
      {details ? (
        <div className="ml-auto shrink-0 self-center">{details}</div>
      ) : null}
      {suffix ? (
        // Stop propagation so controls inside the suffix don't also fire the
        // row-level onPress (which would immediately undo the change).
        <div
          className="tile-suffix ml-auto shrink-0 self-center text-muted-foreground"
          onClick={(event) => event.stopPropagation()}
        >
          {suffix}
        </div>
      ) : null}
    </div>
  );
}
