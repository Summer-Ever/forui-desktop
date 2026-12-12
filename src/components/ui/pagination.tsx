/** 用途：长列表分页（页码 + 省略号 + 上一页/下一页），受控页码；何时可删：若列表永远一次加载完或用无限滚动，可删。 */
import { ChevronLeft, ChevronRight, MoreHorizontal } from "lucide-react";

import { cn } from "@/lib/utils";

export interface PaginationProps {
  page: number;
  pageCount: number;
  onPageChange: (page: number) => void;
  /** How many page buttons to keep around the current page. */
  siblingCount?: number;
  className?: string;
  "aria-label"?: string;
}

const ELLIPSIS = "ellipsis" as const;

function buildRange(
  page: number,
  pageCount: number,
  siblingCount: number,
): (number | typeof ELLIPSIS)[] {
  const totalSlots = siblingCount * 2 + 5;
  if (pageCount <= totalSlots) {
    return Array.from({ length: pageCount }, (_, index) => index + 1);
  }

  const start = Math.max(2, page - siblingCount);
  const end = Math.min(pageCount - 1, page + siblingCount);
  const range: (number | typeof ELLIPSIS)[] = [1];

  if (start > 2) range.push(ELLIPSIS);
  for (let current = start; current <= end; current += 1) range.push(current);
  if (end < pageCount - 1) range.push(ELLIPSIS);

  range.push(pageCount);
  return range;
}

export function Pagination({
  page,
  pageCount,
  onPageChange,
  siblingCount = 1,
  className,
  "aria-label": ariaLabel = "分页",
}: PaginationProps) {
  if (pageCount <= 0) return null;

  const clamp = (next: number) => Math.min(pageCount, Math.max(1, next));
  const items = buildRange(clamp(page), pageCount, siblingCount);

  const baseButton =
    "inline-flex h-8 min-w-8 items-center justify-center rounded-md border border-transparent px-2 text-sm transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/50 disabled:pointer-events-none disabled:opacity-40";

  return (
    <nav aria-label={ariaLabel} className={cn("flex items-center gap-1", className)}>
      <button
        type="button"
        aria-label="上一页"
        disabled={page <= 1}
        onClick={() => onPageChange(clamp(page - 1))}
        className={cn(baseButton, "text-muted-foreground hover:bg-accent hover:text-accent-foreground")}
      >
        <ChevronLeft className="size-4" />
      </button>

      {items.map((item, index) =>
        item === ELLIPSIS ? (
          <span
            key={`${item}-${index}`}
            aria-hidden
            className="flex size-8 items-center justify-center text-muted-foreground"
          >
            <MoreHorizontal className="size-4" />
          </span>
        ) : (
          <button
            key={item}
            type="button"
            aria-current={item === page ? "page" : undefined}
            aria-label={`第 ${item} 页`}
            onClick={() => onPageChange(item)}
            className={cn(
              baseButton,
              "num",
              item === page
                ? "border-border bg-card font-medium text-foreground shadow-sm"
                : "text-muted-foreground hover:bg-accent hover:text-accent-foreground",
            )}
          >
            {item}
          </button>
        ),
      )}

      <button
        type="button"
        aria-label="下一页"
        disabled={page >= pageCount}
        onClick={() => onPageChange(clamp(page + 1))}
        className={cn(baseButton, "text-muted-foreground hover:bg-accent hover:text-accent-foreground")}
      >
        <ChevronRight className="size-4" />
      </button>
    </nav>
  );
}