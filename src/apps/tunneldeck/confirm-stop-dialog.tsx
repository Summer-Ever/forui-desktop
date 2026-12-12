/**
 * 「停止隧道？」确认框（AlertDialog 语义）。
 *
 * 设置项 `confirm_before_stop` 为 true 时，列表页的单条停止 / 批量停止与详情页的
 * 停止按钮都要先经过这里：`role="alertdialog"` + `aria-modal`，列出将被停止的隧道
 * 名，默认焦点落在「取消」上，Esc / 点遮罩 / 取消都只关闭不执行。
 *
 * ui 目录里没有 alert-dialog 组件（本轮也不允许新增），所以用与命令面板一致的
 * 遮罩 + 卡片写法实现同样的 ARIA 语义。
 */
import * as React from "react";
import { CircleAlert, Square } from "lucide-react";

import { Button } from "@/components/ui/button";

export interface ConfirmStopDialogProps {
  open: boolean;
  /** 将被停止的隧道名（只用于展示，顺序与调用方一致）。 */
  names: readonly string[];
  onCancel: () => void;
  onConfirm: () => void;
}

export function ConfirmStopDialog({
  open,
  names,
  onCancel,
  onConfirm,
}: ConfirmStopDialogProps) {
  const cancelRef = React.useRef<HTMLButtonElement>(null);
  // 回调每次渲染都可能换身份：放进 ref，避免 effect 反复抢焦点。
  const cancelRefFn = React.useRef(onCancel);
  const confirmRefFn = React.useRef(onConfirm);
  cancelRefFn.current = onCancel;
  confirmRefFn.current = onConfirm;

  React.useEffect(() => {
    if (!open) return;
    cancelRef.current?.focus();
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        cancelRefFn.current();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [open]);

  if (!open) return null;

  const count = names.length;
  const shown = names.slice(0, 5);
  const rest = count - shown.length;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-foreground/25 px-4"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onCancel();
      }}
      data-confirm-stop-dialog
    >
      <div
        role="alertdialog"
        aria-modal="true"
        aria-labelledby="confirm-stop-title"
        aria-describedby="confirm-stop-desc"
        className="w-full max-w-[420px] overflow-hidden rounded-xl border border-border/70 bg-popover text-popover-foreground shadow-2xl"
      >
        <div className="flex flex-col gap-2 p-5">
          <div className="flex items-start gap-2.5">
            <CircleAlert
              aria-hidden="true"
              className="mt-0.5 size-4 shrink-0 text-destructive"
            />
            <div className="flex min-w-0 flex-col gap-1">
              <span
                id="confirm-stop-title"
                className="text-sm font-medium text-foreground"
                data-confirm-stop-title
              >
                停止隧道？
              </span>
              <span
                id="confirm-stop-desc"
                className="text-xs text-muted-foreground"
              >
                停止后该 hostname 立即断开，正在经过它的请求会失败。
              </span>
            </div>
          </div>
          <ul className="flex flex-col gap-1 rounded-md bg-muted/50 px-3 py-2">
            {shown.map((name) => (
              <li
                key={name}
                className="truncate font-mono text-xs text-foreground"
              >
                {name}
              </li>
            ))}
            {rest > 0 ? (
              <li className="text-2xs text-muted-foreground">
                以及另外 {rest} 个隧道
              </li>
            ) : null}
          </ul>
        </div>
        <div className="flex justify-end gap-2 border-t border-border/60 px-5 py-3">
          <Button
            ref={cancelRef}
            type="button"
            variant="ghost"
            size="sm"
            onClick={onCancel}
            data-confirm-stop-cancel
          >
            取消
          </Button>
          <Button
            type="button"
            variant="destructive"
            size="sm"
            onClick={onConfirm}
            data-confirm-stop-ok
          >
            <Square aria-hidden="true" />
            确认停止
          </Button>
        </div>
      </div>
    </div>
  );
}
