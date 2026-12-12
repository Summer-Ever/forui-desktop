/**
 * TablePagination：总数 + 页码 + 每页条数。
 * 用途：所有分页列表共用一套中文文案与页码省略规则，避免"第 1 页，共 1 页"这类不一致。
 * 何时可删：数据量固定、不需要分页时，删掉本文件与 DataTable 的 footer 引用即可。
 */

import { ChevronLeft, ChevronRight } from "lucide-react";

import { Button } from "@/components/ui/button";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { cn } from "@/lib/utils";

interface TablePaginationProps {
  page: number;
  pageSize: number;
  total: number;
  pageSizeOptions?: number[];
  onPageChange: (page: number) => void;
  onPageSizeChange: (pageSize: number) => void;
}

type PageItem = number | "ellipsis";

/** 最多 7 个页码槽位：1 … p-1 p p+1 … last。 */
export function pageItems(page: number, pageCount: number): PageItem[] {
  if (pageCount <= 7) {
    return Array.from({ length: pageCount }, (_, index) => index + 1);
  }
  const start = Math.max(2, page - 1);
  const end = Math.min(pageCount - 1, page + 1);
  const items: PageItem[] = [1];
  if (start > 2) items.push("ellipsis");
  for (let current = start; current <= end; current += 1) {
    items.push(current);
  }
  if (end < pageCount - 1) items.push("ellipsis");
  items.push(pageCount);
  return items;
}

export function TablePagination({
  page,
  pageSize,
  total,
  pageSizeOptions = [10, 20, 50],
  onPageChange,
  onPageSizeChange,
}: TablePaginationProps) {
  const pageCount = Math.max(1, Math.ceil(total / pageSize));
  const safePage = Math.min(Math.max(1, page), pageCount);
  const start = total === 0 ? 0 : (safePage - 1) * pageSize + 1;
  const end = Math.min(total, safePage * pageSize);

  return (
    <div className="flex flex-wrap items-center gap-x-4 gap-y-2 border-t border-border px-4 py-3 text-sm">
      <p className="text-muted-foreground">
        共 <span className="num text-foreground">{total}</span> 条
        {total > 0 ? (
          <>
            <span className="mx-1 text-border">·</span>
            第 <span className="num text-foreground">{start}</span>–
            <span className="num text-foreground">{end}</span> 条
          </>
        ) : null}
      </p>

      <div className="flex items-center gap-1">
        <Button
          type="button"
          size="icon"
          variant="ghost"
          className="size-7"
          aria-label="上一页"
          disabled={safePage <= 1}
          onClick={() => onPageChange(safePage - 1)}
        >
          <ChevronLeft className="size-4" aria-hidden="true" />
        </Button>
        {pageItems(safePage, pageCount).map((item, index) =>
          item === "ellipsis" ? (
            <span
              key={`ellipsis-${index}`}
              className="px-1 text-xs text-muted-foreground"
              aria-hidden="true"
            >
              …
            </span>
          ) : (
            <Button
              key={item}
              type="button"
              size="icon"
              variant="ghost"
              aria-label={`第 ${item} 页`}
              aria-current={item === safePage ? "page" : undefined}
              className={cn(
                "size-7 text-xs",
                item === safePage && "bg-secondary text-foreground",
              )}
              onClick={() => onPageChange(item)}
            >
              {item}
            </Button>
          ),
        )}
        <Button
          type="button"
          size="icon"
          variant="ghost"
          className="size-7"
          aria-label="下一页"
          disabled={safePage >= pageCount}
          onClick={() => onPageChange(safePage + 1)}
        >
          <ChevronRight className="size-4" aria-hidden="true" />
        </Button>
      </div>

      <div className="ml-auto flex items-center gap-2 text-xs text-muted-foreground">
        <span>每页</span>
        <Select
          value={String(pageSize)}
          onValueChange={(value) => onPageSizeChange(Number(value))}
        >
          <SelectTrigger className="h-7 w-[72px] text-xs" aria-label="每页条数">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {pageSizeOptions.map((option) => (
              <SelectItem key={option} value={String(option)}>
                {option} 条
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>
    </div>
  );
}
