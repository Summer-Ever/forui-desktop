import * as React from "react";

import { cn } from "@/lib/utils";

interface SectionHeaderProps {
  title: string;
  subtitle?: string;
  /** Right-aligned action area, mirroring Flutter's `SectionHeader.trailing`. */
  trailing?: React.ReactNode;
  className?: string;
}

/**
 * Page-level heading: serif display title, muted subtitle, and an optional
 * trailing action cluster.
 *
 * This row doubles as the window's drag area (`data-tauri-drag-region`): Tauri
 * only starts a drag when the mousedown target is the element carrying the
 * attribute, so pressing the empty space of the row drags the window while the
 * title, subtitle and buttons stay fully interactive. `pr-[116px]` reserves the
 * top-right corner for the floating window buttons.
 */
export function SectionHeader({
  title,
  subtitle,
  trailing,
  className,
}: SectionHeaderProps) {
  return (
    <div
      data-tauri-drag-region
      className={cn(
        "flex flex-wrap items-start gap-x-4 gap-y-3 pr-[116px]",
        className,
      )}
    >
      <div className="flex min-w-0 flex-1 basis-56 flex-col">
        <h2 className="font-display text-lg font-semibold leading-snug tracking-tight text-foreground">
          {title}
        </h2>
        {subtitle ? (
          <p className="mt-1 text-sm leading-relaxed text-muted-foreground">
            {subtitle}
          </p>
        ) : null}
      </div>
      {trailing ? (
        <div className="flex shrink-0 flex-wrap items-center gap-2">
          {trailing}
        </div>
      ) : null}
    </div>
  );
}
