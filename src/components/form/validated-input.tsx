/**
 * ValidatedInput：自动继承 Field 的 id/aria 关联，并按错误态切换边框与图标占位。
 * 用途：所有文本/数字/日期/时间输入统一走这里，避免每个字段手写 aria-invalid 与红框。
 * 何时可删：如果不再使用 src/components/form 的字段体系，可随目录一起删除。
 */

import * as React from "react";
import { Loader2 } from "lucide-react";

import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";

import { useFieldControl } from "./field";

export interface ValidatedInputProps extends React.ComponentProps<"input"> {
  /** 覆盖 Field 的错误态（少数独立使用的场景）。 */
  error?: string | null;
  /** 异步校验中：右侧显示 spinner，并读 aria-busy。 */
  loading?: boolean;
}

export function ValidatedInput({
  error,
  loading = false,
  className,
  ...props
}: ValidatedInputProps) {
  const field = useFieldControl();
  const invalid = error != null ? Boolean(error) : (field?.invalid ?? false);
  const describedBy = props["aria-describedby"] ?? field?.describedBy;

  const input = (
    <Input
      {...props}
      id={props.id ?? field?.id}
      aria-invalid={invalid || undefined}
      aria-describedby={describedBy}
      aria-busy={loading || undefined}
      className={cn(
        loading && "pr-9",
        invalid &&
          "border-destructive focus-visible:ring-destructive/40 aria-invalid:border-destructive",
        className,
      )}
    />
  );

  if (!loading) return input;

  return (
    <div className="relative">
      {input}
      <Loader2
        className="pointer-events-none absolute right-2.5 top-1/2 size-4 -translate-y-1/2 animate-spin text-muted-foreground"
        aria-hidden="true"
      />
    </div>
  );
}
