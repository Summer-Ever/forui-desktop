/** 用途：空状态占位（无数据 / 无搜索结果 / 未选中），带图标、说明与一个主操作；何时可删：若所有列表都有数据兜底、永不出现空态，可删。 */
import * as React from "react";
import { Inbox } from "lucide-react";

import { cn } from "@/lib/utils";

export interface EmptyProps
  extends Omit<React.HTMLAttributes<HTMLDivElement>, "title"> {
  icon?: React.ReactNode;
  title: React.ReactNode;
  description?: React.ReactNode;
  action?: React.ReactNode;
}

export function Empty({
  icon,
  title,
  description,
  action,
  className,
  ...props
}: EmptyProps) {
  return (
    <div
      className={cn(
        "flex flex-col items-center justify-center gap-2 rounded-xl border border-dashed border-border bg-card px-6 py-8 text-center",
        className,
      )}
      {...props}
    >
      <span className="mb-1 flex size-10 items-center justify-center rounded-full bg-muted text-muted-foreground [&>svg]:size-5">
        {icon ?? <Inbox />}
      </span>
      <span className="text-sm font-medium text-foreground">{title}</span>
      {description ? (
        <span className="max-w-[42ch] text-xs leading-relaxed text-muted-foreground">
          {description}
        </span>
      ) : null}
      {action ? <div className="mt-2">{action}</div> : null}
    </div>
  );
}
