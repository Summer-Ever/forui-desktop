/** 用途：原生日期选择（input[type=date]）的样式化封装，带标签与说明；何时可删：若全站没有按日期筛选的需求，可删。 */
import * as React from "react";

import { cn } from "@/lib/utils";
import { Input } from "@/components/ui/input";

export interface DatePickerProps {
  value: string;
  onValueChange: (value: string) => void;
  id?: string;
  label?: React.ReactNode;
  hint?: React.ReactNode;
  min?: string;
  max?: string;
  disabled?: boolean;
  className?: string;
}

export function DatePicker({
  value,
  onValueChange,
  id,
  label,
  hint,
  min,
  max,
  disabled = false,
  className,
}: DatePickerProps) {
  const generatedId = React.useId();
  const inputId = id ?? generatedId;

  return (
    <div className={cn("flex flex-col gap-1.5", className)}>
      {label ? (
        <label htmlFor={inputId} className="text-xs font-medium text-foreground">
          {label}
        </label>
      ) : null}
      <Input
        id={inputId}
        type="date"
        value={value}
        min={min}
        max={max}
        disabled={disabled}
        onChange={(event) => onValueChange(event.target.value)}
        className="[color-scheme:light] dark:[color-scheme:dark]"
      />
      {hint ? (
        <span className="text-2xs text-muted-foreground">{hint}</span>
      ) : null}
    </div>
  );
}