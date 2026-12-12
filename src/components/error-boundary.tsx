import * as React from "react";
import { Copy, RotateCcw, TriangleAlert } from "lucide-react";

import { Button } from "@/components/ui/button";
import { log } from "@/lib/logs";

interface ErrorBoundaryProps {
  children: React.ReactNode;
  /** Changing this value (e.g. on navigation) clears a caught error. */
  resetKey?: unknown;
}

interface ErrorBoundaryState {
  error: Error | null;
}

/**
 * Page-level error boundary.
 *
 * It wraps the *page* area only — the shell (sidebar, band, window buttons) has
 * to keep working when one page crashes, otherwise the user is left with a
 * blank window and no way to recover except killing the app.
 *
 * The fallback is an in-page panel, not a modal: it must not steal focus and
 * must stay readable at every zoom level.
 */
export class ErrorBoundary extends React.Component<
  ErrorBoundaryProps,
  ErrorBoundaryState
> {
  state: ErrorBoundaryState = { error: null };

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    return { error };
  }

  componentDidCatch(error: Error, info: React.ErrorInfo): void {
    log(
      "error",
      "错误边界",
      `${error.name}: ${error.message}${
        info.componentStack
          ? ` — ${info.componentStack.split("\n")[1]?.trim() ?? ""}`
          : ""
      }`,
    );
  }

  componentDidUpdate(prev: ErrorBoundaryProps): void {
    if (this.state.error && prev.resetKey !== this.props.resetKey) {
      this.setState({ error: null });
    }
  }

  private handleRetry = () => {
    log("info", "错误边界", "用户点击「重试」，重置页面区域");
    this.setState({ error: null });
  };

  private handleCopy = async () => {
    const error = this.state.error;
    const text = [
      "Forui Desktop — 页面错误",
      `时间: ${new Date().toISOString()}`,
      `错误: ${error?.name ?? "Error"}: ${error?.message ?? "未知错误"}`,
      `UA: ${navigator.userAgent}`,
      "",
      error?.stack ?? "(无堆栈)",
    ].join("\n");
    try {
      await navigator.clipboard.writeText(text);
      log("info", "错误边界", "已复制错误信息");
    } catch {
      log("warn", "错误边界", "复制错误信息失败");
    }
  };

  render() {
    const { error } = this.state;
    if (!error) return this.props.children;

    return (
      <div className="page-pad flex h-full items-start justify-center overflow-y-auto">
        <div
          role="alert"
          className="mt-10 flex w-full max-w-[560px] flex-col gap-3 rounded-xl bg-card p-6 shadow-sm"
        >
          <div className="flex items-center gap-2">
            <TriangleAlert className="size-5 shrink-0 text-destructive" />
            <h2 className="font-display text-lg font-semibold text-foreground">
              这块出错了
            </h2>
          </div>
          <p className="text-sm leading-relaxed text-muted-foreground">
            页面渲染时抛出异常，侧栏与窗口按钮仍可用。可以先复制诊断信息发给开发者，
            或直接重试。
          </p>
          <pre className="num max-h-40 overflow-auto whitespace-pre-wrap break-words rounded-lg bg-muted/60 p-3 text-xs leading-relaxed text-foreground">
            {error.name}: {error.message}
          </pre>
          <div className="flex flex-wrap items-center gap-2">
            <Button size="sm" variant="outline" onClick={this.handleCopy}>
              <Copy className="size-4" />
              复制诊断信息
            </Button>
            <Button size="sm" onClick={this.handleRetry}>
              <RotateCcw className="size-4" />
              重试
            </Button>
          </div>
        </div>
      </div>
    );
  }
}

