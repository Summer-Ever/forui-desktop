/**
 * TableToolbar：表格顶部的搜索 + 筛选项 + 右侧操作，以及可折叠的列显隐面板。
 * 用途：把"搜索框 / 状态筛选 / 密度 / 列显示"按统一间距排好，避免每个页面各写一套。
 * 何时可删：如果页面不再有表格，或搜索/筛选交互被统一到别的组件，删除本文件即可。
 */

import * as React from "react";
import { Search } from "lucide-react";

import { Input } from "@/components/ui/input";

interface TableToolbarProps {
  query: string;
  onQueryChange: (value: string) => void;
  placeholder?: string;
  searchLabel?: string;
  /** 搜索框右侧的筛选控件（如下拉、分段按钮）。 */
  filters?: React.ReactNode;
  /** 最右侧操作按钮。 */
  actions?: React.ReactNode;
  /** 展开的附加面板，例如列显隐。 */
  panel?: React.ReactNode;
}

export function TableToolbar({
  query,
  onQueryChange,
  placeholder = "搜索…",
  searchLabel = "搜索",
  filters,
  actions,
  panel,
}: TableToolbarProps) {
  return (
    <div className="flex flex-col border-b border-border">
      <div className="flex flex-wrap items-center gap-2 px-4 py-3">
        <div className="relative min-w-[180px] flex-1 sm:max-w-[280px]">
          <Search
            className="pointer-events-none absolute left-2.5 top-1/2 size-4 -translate-y-1/2 text-muted-foreground"
            aria-hidden="true"
          />
          <Input
            value={query}
            onChange={(event) => onQueryChange(event.target.value)}
            placeholder={placeholder}
            aria-label={searchLabel}
            className="h-8 pl-8 text-sm"
          />
        </div>
        {filters ? (
          <div className="flex flex-wrap items-center gap-2">{filters}</div>
        ) : null}
        {actions ? (
          <div className="ml-auto flex flex-wrap items-center gap-2">
            {actions}
          </div>
        ) : null}
      </div>
      {panel ? (
        <div className="border-t border-border bg-muted/30 px-4 py-2.5">
          {panel}
        </div>
      ) : null}
    </div>
  );
}
