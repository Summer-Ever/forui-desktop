/** 用途：原生时间选择（input[type=time]）的样式化封装，可按分钟步进；何时可删：若没有按时间点筛选/排期的需求，可删。 */
import * as React from "react";

import { cn } from "@/lib/utils";
import { Input } from "@/components/ui/input";

export interface TimePickerProps {
  value: string;
  onValueChange: (value: string) => void;
  id?: string;
  label?: React.ReactNode;
  hint?: React.ReactNode;
  /** Minute granularity, e.g. 300 for 5-minute steps. Defaults to 60. */
  step?: number;
  min?: string;
  max?: string;
  disabled?: boolean;
  className?: string;
}

export function TimePicker({
  value,
  onValueChange,
  id,
  label,
  hint,
  step = 60,
  min,
  max,
  disabled = false,
  className,
}: TimePickerProps) {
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
        type="time"
        value={value}
        step={step}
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