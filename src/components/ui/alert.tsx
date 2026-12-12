/** 用途：页内静态提示条（信息 / 成功 / 警告 / 危险），不遮挡内容、不自动消失；何时可删：若全站提示统一走 Toast 且没有常驻提示需求，可连同本组件删掉。 */
import * as React from "react";
import {
  CircleAlert,
  CircleCheck,
  Info,
  TriangleAlert,
  type LucideIcon,
} from "lucide-react";

import { cn } from "@/lib/utils";

export type AlertVariant = "info" | "success" | "warning" | "destructive";

const VARIANT_STYLES: Record<AlertVariant, string> = {
  info: "border-border bg-muted/50 text-foreground",
  success: "border-primary/25 bg-primary/5 text-foreground",
  warning: "border-foreground/20 bg-secondary/60 text-foreground",
  destructive: "border-destructive/35 bg-destructive/5 text-foreground",
};

const VARIANT_ICONS: Record<AlertVariant, LucideIcon> = {
  info: Info,
  success: CircleCheck,
  warning: TriangleAlert,
  destructive: CircleAlert,
};

const VARIANT_ICON_STYLES: Record<AlertVariant, string> = {
  info: "text-muted-foreground",
  success: "text-primary",
  warning: "text-foreground/70",
  destructive: "text-destructive",
};

export interface AlertProps
  extends Omit<React.HTMLAttributes<HTMLDivElement>, "title"> {
  variant?: AlertVariant;
  title: React.ReactNode;
  description?: React.ReactNode;
  /** Leading icon override; pass null to hide it. */
  icon?: React.ReactNode | null;
  action?: React.ReactNode;
}

export function Alert({
  variant = "info",
  title,
  description,
  icon,
  action,
  className,
  ...props
}: AlertProps) {
  const Icon = VARIANT_ICONS[variant];
  return (
    <div
      role={variant === "destructive" ? "alert" : "status"}
      className={cn(
        "flex items-start gap-3 rounded-lg border px-3.5 py-3",
        VARIANT_STYLES[variant],
        className,
      )}
      {...props}
    >
      {icon === null ? null : (
        <span
          className={cn(
            "mt-0.5 flex size-4 shrink-0 items-center justify-center [&>svg]:size-4",
            VARIANT_ICON_STYLES[variant],
          )}
        >
          {icon ?? <Icon />}
        </span>
      )}
      <div className="flex min-w-0 flex-1 flex-col gap-0.5">
        <span className="text-sm font-medium leading-snug">{title}</span>
        {description ? (
          <span className="text-xs leading-relaxed text-muted-foreground">
            {description}
          </span>
        ) : null}
      </div>
      {action ? <div className="shrink-0 self-center">{action}</div> : null}
    </div>
  );
}
