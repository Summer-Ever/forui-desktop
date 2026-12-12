/**
 * DataTable：手写的可复用表格（排序 / 列显隐 / 行选择 / 三态 / 密度）。
 * 用途：任何需要点击表头排序、批量选择、空/加载/错误三态的业务列表。
 * 何时可删：产品只剩简单只读列表时，删掉本文件与 data-table 页面即可，不牵连其他模块。
 */

import * as React from "react";
import {
  ArrowDown,
  ArrowUp,
  ArrowUpDown,
  CircleAlert,
  Inbox,
  RefreshCw,
} from "lucide-react";

import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { cn } from "@/lib/utils";

import type { DataTableColumn, SortState, TableDensity } from "./types";

interface DataTableProps<Row> {
  /** 已按当前可见列过滤后的列定义。 */
  columns: DataTableColumn<Row>[];
  rows: Row[];
  rowKey: (row: Row) => string;
  sort: SortState | null;
  onSortChange: (sort: SortState | null) => void;
  density?: TableDensity;
  selectable?: boolean;
  selectedKeys?: ReadonlySet<string>;
  onToggleRow?: (key: string) => void;
  onToggleAll?: (checked: boolean) => void;
  /** 当前页是否全部选中（用于表头复选框）。 */
  allSelected?: boolean;
  /** 当前页是否有部分选中（用于半选态）。 */
  someSelected?: boolean;
  status?: "ready" | "loading" | "error";
  errorMessage?: string;
  onRetry?: () => void;
  emptyTitle?: string;
  emptyDescription?: string;
  emptyAction?: React.ReactNode;
  /** 无障碍描述，视觉隐藏。 */
  caption?: string;
}

/** 三态排序：未排序 → 升序 → 降序 → 未排序。 */
function nextSort<Row>(
  current: SortState | null,
  column: DataTableColumn<Row>,
): SortState | null {
  if (!column.sortValue) return current;
  if (!current || current.key !== column.key) {
    return { key: column.key, direction: "asc" };
  }
  if (current.direction === "asc") {
    return { key: column.key, direction: "desc" };
  }
  return null;
}

function alignClass(align: DataTableColumn<unknown>["align"]): string {
  if (align === "right") return "text-right";
  if (align === "center") return "text-center";
  return "text-left";
}

export function DataTable<Row>({
  columns,
  rows,
  rowKey,
  sort,
  onSortChange,
  density = "standard",
  selectable = false,
  selectedKeys,
  onToggleRow,
  onToggleAll,
  allSelected = false,
  someSelected = false,
  status = "ready",
  errorMessage,
  onRetry,
  emptyTitle = "暂无数据",
  emptyDescription,
  emptyAction,
  caption,
}: DataTableProps<Row>) {
  const compact = density === "compact";
  const cellPad = compact ? "px-2.5 py-1.5" : "px-3 py-3";
  const headPad = compact ? "px-2.5 py-2" : "px-3 py-2.5";

  if (status === "loading") {
    return (
      <div aria-busy="true" aria-live="polite" className="divide-y divide-border">
        {[0, 1, 2, 3, 4, 5].map((index) => (
          <div
            key={index}
            className={cn(
              "flex items-center gap-4 px-4",
              compact ? "py-2.5" : "py-4",
            )}
          >
            {selectable ? (
              <div className="size-4 shrink-0 animate-pulse rounded-sm bg-muted" />
            ) : null}
            <div className="h-3.5 w-28 animate-pulse rounded bg-muted" />
            <div className="h-3.5 w-16 animate-pulse rounded bg-muted" />
            <div className="h-3.5 w-14 animate-pulse rounded bg-muted" />
            <div className="ml-auto h-3.5 w-20 animate-pulse rounded bg-muted" />
          </div>
        ))}
        <p className="px-4 py-2.5 text-xs text-muted-foreground">
          正在加载数据…
        </p>
      </div>
    );
  }

  if (status === "error") {
    return (
      <div
        role="alert"
        className="flex flex-col items-center gap-3 px-6 py-12 text-center"
      >
        <CircleAlert className="size-6 text-destructive" aria-hidden="true" />
        <p className="text-sm font-medium text-foreground">数据加载失败</p>
        <p className="max-w-sm text-sm leading-relaxed text-muted-foreground">
          {errorMessage ?? "网络或本地服务异常，请稍后重试。"}
        </p>
        {onRetry ? (
          <Button size="sm" variant="outline" onClick={onRetry}>
            <RefreshCw className="size-4" aria-hidden="true" />
            重试
          </Button>
        ) : null}
      </div>
    );
  }

  if (rows.length === 0) {
    return (
      <div className="flex flex-col items-center gap-3 px-6 py-12 text-center">
        <Inbox className="size-6 text-muted-foreground" aria-hidden="true" />
        <p className="text-sm font-medium text-foreground">{emptyTitle}</p>
        {emptyDescription ? (
          <p className="max-w-sm text-sm leading-relaxed text-muted-foreground">
            {emptyDescription}
          </p>
        ) : null}
        {emptyAction}
      </div>
    );
  }

  return (
    <div className="overflow-x-auto">
      <table className="w-full min-w-[720px] border-collapse text-sm">
        {caption ? <caption className="sr-only">{caption}</caption> : null}
        <thead>
          <tr className="bg-muted/50">
            {selectable ? (
              <th scope="col" className={cn(headPad, "w-10")}>
                <Checkbox
                  checked={
                    allSelected ? true : someSelected ? "indeterminate" : false
                  }
                  onCheckedChange={(checked) => onToggleAll?.(checked === true)}
                  aria-label="全选当前页"
                />
              </th>
            ) : null}
            {columns.map((column) => {
              const active = sort?.key === column.key;
              const ariaSort = active
                ? sort.direction === "asc"
                  ? "ascending"
                  : "descending"
                : "none";
              return (
                <th
                  key={column.key}
                  scope="col"
                  aria-sort={column.sortValue ? ariaSort : undefined}
                  style={column.width ? { width: column.width } : undefined}
                  className={cn(
                    headPad,
                    "whitespace-nowrap font-medium text-muted-foreground",
                    alignClass(column.align),
                  )}
                >
                  {column.sortValue ? (
                    <button
                      type="button"
                      onClick={() => onSortChange(nextSort(sort, column))}
                      className={cn(
                        "inline-flex items-center gap-1 rounded-sm px-0.5 py-0.5 transition-colors",
                        "hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/50",
                        active && "text-foreground",
                      )}
                    >
                      <span>{column.header}</span>
                      {active ? (
                        sort.direction === "asc" ? (
                          <ArrowUp className="size-3.5" aria-hidden="true" />
                        ) : (
                          <ArrowDown className="size-3.5" aria-hidden="true" />
                        )
                      ) : (
                        <ArrowUpDown
                          className="size-3.5 text-muted-foreground/70"
                          aria-hidden="true"
                        />
                      )}
                    </button>
                  ) : (
                    column.header
                  )}
                </th>
              );
            })}
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => {
            const key = rowKey(row);
            const selected = selectedKeys?.has(key) ?? false;
            return (
              <tr
                key={key}
                data-state={selected ? "selected" : undefined}
                className={cn(
                  "border-t border-border transition-colors",
                  selected ? "bg-secondary/70" : "hover:bg-accent/60",
                )}
              >
                {selectable ? (
                  <td className={cn(cellPad, "w-10")}>
                    <Checkbox
                      checked={selected}
                      onCheckedChange={() => onToggleRow?.(key)}
                      aria-label={`选择 ${key}`}
                    />
                  </td>
                ) : null}
                {columns.map((column) => (
                  <td
                    key={column.key}
                    className={cn(
                      cellPad,
                      "align-middle text-foreground",
                      alignClass(column.align),
                    )}
                  >
                    {column.cell(row)}
                  </td>
                ))}
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
