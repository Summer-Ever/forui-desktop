/**
 * PasswordInput：带"显示/隐藏"切换的密码框，错误态与 Field 联动。
 * 用途：登录、注册、修改密码等需要临时查看明文密码的场景。
 * 何时可删：如果产品没有密码输入（例如纯扫码登录），删除本文件即可。
 */

import * as React from "react";
import { Eye, EyeOff } from "lucide-react";

import { cn } from "@/lib/utils";

import { ValidatedInput, type ValidatedInputProps } from "./validated-input";

export interface PasswordInputProps
  extends Omit<ValidatedInputProps, "type"> {
  /** 切换按钮的无障碍名称前缀，默认"密码"。 */
  label?: string;
}

export function PasswordInput({
  className,
  disabled,
  label = "密码",
  ...props
}: PasswordInputProps) {
  const [visible, setVisible] = React.useState(false);

  return (
    <div className="relative">
      <ValidatedInput
        {...props}
        type={visible ? "text" : "password"}
        disabled={disabled}
        className={cn("pr-10", className)}
      />
      <button
        type="button"
        onClick={() => setVisible((current) => !current)}
        disabled={disabled}
        aria-label={visible ? `隐藏${label}` : `显示${label}`}
        aria-pressed={visible}
        className={cn(
          "absolute inset-y-0 right-0 flex w-9 items-center justify-center rounded-r-md text-muted-foreground transition-colors",
          "hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/50",
          "disabled:pointer-events-none disabled:opacity-50",
        )}
      >
        {visible ? (
          <EyeOff className="size-4" aria-hidden="true" />
        ) : (
          <Eye className="size-4" aria-hidden="true" />
        )}
      </button>
    </div>
  );
}
