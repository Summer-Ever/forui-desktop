import type { ReactNode } from "react";
import { toast } from "sonner";

interface NotifyOptions {
  icon?: ReactNode;
  title: string;
  description?: string;
  /** Mirrors Forui's `FToastVariant.destructive`. */
  destructive?: boolean;
}

/** Thin wrapper over sonner so call sites read like Flutter's `showFToast`. */
export function notify({
  icon,
  title,
  description,
  destructive = false,
}: NotifyOptions) {
  toast(title, {
    description,
    icon,
    duration: 4500,
    className: destructive
      ? "border-destructive/50! text-destructive!"
      : undefined,
  });
}
