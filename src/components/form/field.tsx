/**
 * Field：标签 + 说明 + 控件 + 内联错误（role="alert"）的统一包裹层。
 * 用途：让每个字段的标签/必填星号/错误位置一致，并通过 context 给控件注入 id 与 aria 关联。
 * 何时可删：如果全站改用成熟的 form 库（如 react-hook-form + 其 FormField），可整体替换本文件。
 */

import * as React from "react";

import { cn } from "@/lib/utils";

interface FieldContextValue {
  id: string;
  labelId: string;
  errorId: string;
  invalid: boolean;
  describedBy?: string;
}

const FieldContext = React.createContext<FieldContextValue | null>(null);

/** 供 ValidatedInput / PasswordInput / TagInput 读取所属 Field 的 id 与错误状态。 */
export function useFieldControl(): FieldContextValue | null {
  return React.useContext(FieldContext);
}

export interface FieldProps {
  /** 控件 id；不传则用 useId 生成。页面里建议显式传，便于聚焦与测试。 */
  id?: string;
  label: string;
  required?: boolean;
  /** 标签右侧的灰字说明，如"用于登录""最多 200 字"。 */
  hint?: React.ReactNode;
  /** 非空即视为校验失败，并渲染内联红字。 */
  error?: string | null;
  /** 单选/复选等组合控件：标签渲染为 span，用 aria-labelledby 关联组容器。 */
  group?: boolean;
  className?: string;
  children: React.ReactNode;
}

export function Field({
  id,
  label,
  required = false,
  hint,
  error,
  group = false,
  className,
  children,
}: FieldProps) {
  const generatedId = React.useId();
  const controlId = id ?? generatedId;
  const labelId = `${controlId}-label`;
  const errorId = `${controlId}-error`;
  const hintId = `${controlId}-hint`;
  const invalid = Boolean(error);
  const describedBy =
    [hint ? hintId : null, invalid ? errorId : null].filter(Boolean).join(" ") ||
    undefined;

  const labelContent = (
    <>
      {label}
      {required ? (
        <span className="ml-0.5 text-destructive" aria-hidden="true">
          *
        </span>
      ) : null}
    </>
  );

  return (
    <div className={cn("flex flex-col gap-1.5", className)}>
      <div className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
        {group ? (
          <span
            id={labelId}
            className="text-sm font-medium leading-none text-foreground"
          >
            {labelContent}
          </span>
        ) : (
          <label
            id={labelId}
            htmlFor={controlId}
            className="text-sm font-medium leading-none text-foreground"
          >
            {labelContent}
          </label>
        )}
        {hint ? (
          <span
            id={hintId}
            className="text-xs font-normal leading-none text-muted-foreground"
          >
            {hint}
          </span>
        ) : null}
      </div>
      <FieldContext.Provider
        value={{ id: controlId, labelId, errorId, invalid, describedBy }}
      >
        {children}
      </FieldContext.Provider>
      <div className="min-h-4">
        {invalid ? (
          <p
            id={errorId}
            role="alert"
            className="text-xs leading-4 text-destructive"
          >
            {error}
          </p>
        ) : null}
      </div>
    </div>
  );
}
