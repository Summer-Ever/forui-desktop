/** 用途：用户 / 团队头像，支持图片失败回退首字母与群组堆叠；何时可删：若产品没有账号体系或只显示纯文本用户名，可删。 */
import * as React from "react";

import { cn } from "@/lib/utils";

export type AvatarSize = "sm" | "md" | "lg";

const SIZE_CLASSES: Record<AvatarSize, string> = {
  sm: "size-6 text-2xs",
  md: "size-8 text-xs",
  lg: "size-10 text-sm",
};

export interface AvatarProps
  extends Omit<React.HTMLAttributes<HTMLSpanElement>, "children"> {
  src?: string;
  alt?: string;
  /** Shown when `src` is absent or the image fails to load, e.g. "AD". */
  fallback: string;
  size?: AvatarSize;
}

export function Avatar({
  src,
  alt,
  fallback,
  size = "md",
  className,
  ...props
}: AvatarProps) {
  const [broken, setBroken] = React.useState(false);

  React.useEffect(() => setBroken(false), [src]);

  const showImage = Boolean(src) && !broken;

  return (
    <span
      className={cn(
        "relative inline-flex shrink-0 select-none items-center justify-center overflow-hidden rounded-full border border-border bg-secondary font-medium uppercase text-secondary-foreground",
        SIZE_CLASSES[size],
        className,
      )}
      {...props}
    >
      {showImage ? (
        <img
          src={src}
          alt={alt ?? fallback}
          className="size-full object-cover"
          onError={() => setBroken(true)}
        />
      ) : (
        <span aria-hidden={alt ? undefined : true}>{fallback.slice(0, 2)}</span>
      )}
    </span>
  );
}

export interface AvatarGroupProps extends React.HTMLAttributes<HTMLDivElement> {
  /** Overlap the avatars into one stack. Defaults to true. */
  stacked?: boolean;
}

export function AvatarGroup({
  className,
  stacked = true,
  children,
  ...props
}: AvatarGroupProps) {
  return (
    <div
      className={cn(
        "flex items-center",
        stacked && "-space-x-2 [&>span]:ring-2 [&>span]:ring-card",
        className,
      )}
      {...props}
    >
      {children}
    </div>
  );
}
