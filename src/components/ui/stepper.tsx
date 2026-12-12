/** 用途：多步骤流程的进度指示（上一步/下一步/当前步），支持点击已到达的步骤回跳；何时可删：若流程只有单页表单、没有分步向导，可删。 */
import { Check } from "lucide-react";

import { cn } from "@/lib/utils";

export interface StepItem {
  title: string;
  description?: string;
}

export interface StepperProps {
  steps: readonly StepItem[];
  /** Zero-based index of the current step. */
  current: number;
  onStepClick?: (index: number) => void;
  className?: string;
  "aria-label"?: string;
}

export function Stepper({
  steps,
  current,
  onStepClick,
  className,
  "aria-label": ariaLabel = "步骤",
}: StepperProps) {
  return (
    <ol
      aria-label={ariaLabel}
      className={cn("flex w-full items-start", className)}
    >
      {steps.map((step, index) => {
        const done = index < current;
        const active = index === current;
        const clickable = Boolean(onStepClick) && index <= current && !active;

        const content = (
          <>
            <span
              className={cn(
                "num flex size-7 shrink-0 items-center justify-center rounded-full border text-xs font-medium transition-colors",
                done && "border-primary bg-primary text-primary-foreground",
                active && "border-primary bg-background text-primary",
                !done && !active && "border-border bg-muted text-muted-foreground",
              )}
            >
              {done ? <Check className="size-3.5" /> : index + 1}
            </span>
            <span className="min-w-0 text-left">
              <span
                className={cn(
                  "block truncate text-xs font-medium",
                  active || done ? "text-foreground" : "text-muted-foreground",
                )}
              >
                {step.title}
              </span>
              {step.description ? (
                <span className="mt-0.5 block truncate text-2xs text-muted-foreground">
                  {step.description}
                </span>
              ) : null}
            </span>
          </>
        );

        return (
          <li
            key={`${step.title}-${index}`}
            aria-current={active ? "step" : undefined}
            className={cn(
              "flex flex-1 items-center gap-2",
              index === steps.length - 1 && "flex-none",
            )}
          >
            {clickable ? (
              <button
                type="button"
                onClick={() => onStepClick?.(index)}
                className="flex min-w-0 items-center gap-2 rounded-md px-1 py-1 transition-colors hover:bg-accent/60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/50"
              >
                {content}
              </button>
            ) : (
              <span className="flex min-w-0 items-center gap-2 px-1 py-1">
                {content}
              </span>
            )}
            {index < steps.length - 1 ? (
              <span
                aria-hidden
                className={cn(
                  "mx-1 h-px flex-1 rounded-full",
                  done ? "bg-primary/40" : "bg-border",
                )}
              />
            ) : null}
          </li>
        );
      })}
    </ol>
  );
}