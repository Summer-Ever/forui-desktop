import * as React from "react";

import { useOverlayLayer } from "@/components/page-overlay";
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
 * title, subtitle and buttons stay fully interactive.
 *
 * The floating window buttons sit in the shell's 36 px chrome band *above* the
 * page, never on the first content row, so a base page header reserves nothing
 * on its right edge: the trailing cluster ends at the content edge. Only pages
 * rendered inside a `PageOverlay` keep a narrow right padding, because the
 * panel's own close button floats over that row — `pr-8` is that button's
 * lane, not a placeholder for the window controls.
 */
export function SectionHeader({
  title,
  subtitle,
  trailing,
  className,
}: SectionHeaderProps) {
  const inOverlay = useOverlayLayer() === "overlay";
  return (
    <div
      data-tauri-drag-region
      className={cn(
        "flex flex-wrap items-start gap-x-4 gap-y-3",
        inOverlay && "pr-8",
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
