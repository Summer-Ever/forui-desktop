/**
 * BulkBar：行选择后的批量操作条（页面内联，不是浮层）。
 * 用途：表格/队列在"已选 N 项"时展示批量动作，位置固定在表头上方，滚动时不会遮挡内容。
 * 何时可删：如果产品不需要多选批量操作，删除本文件并在页面去掉 selected 状态即可。
 */

import * as React from "react";
import { X } from "lucide-react";

import { Button } from "@/components/ui/button";

interface BulkBarProps {
  count: number;
  onClear: () => void;
  /** 具体批量动作按钮。 */
  children?: React.ReactNode;
  /** 已选单位，默认"项"。 */
  unit?: string;
}

export function BulkBar({ count, onClear, children, unit = "项" }: BulkBarProps) {
  if (count === 0) return null;

  return (
    <div
      role="region"
      aria-label="批量操作"
      className="flex flex-wrap items-center gap-2 border-b border-border bg-secondary/60 px-4 py-2"
    >
      <p className="text-sm text-foreground">
        已选{" "}
        <span className="num font-medium">{count}</span>{" "}
        {unit}
      </p>
      <div className="flex flex-wrap items-center gap-2">{children}</div>
      <Button
        type="button"
        variant="ghost"
        size="sm"
        className="ml-auto h-7 px-2 text-xs"
        onClick={onClear}
      >
        <X className="size-3.5" aria-hidden="true" />
        清除选择
      </Button>
    </div>
  );
}
