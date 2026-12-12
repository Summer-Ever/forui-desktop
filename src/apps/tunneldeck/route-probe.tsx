import * as React from "react";
import { Loader2, PlugZap, TriangleAlert } from "lucide-react";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";

import { parseServiceTarget, probeBadgeText } from "./probe";
import { tunnelDeckActions } from "./store";
import type { TcpProbe } from "./types";

/** 本机端口首包通常 <100ms，3s 足够；Rust 侧还会再夹到 500ms..10s。 */
const PROBE_TIMEOUT_MS = 3000;

type ProbeStatus = "idle" | "pending" | "ok" | "unreachable" | "error";

/**
 * 表格行内的「测试连通性」：对 route.service 里的 `host:port` 做一次 TCP 握手。
 *
 * 状态只活在这个单元格里 —— 一次探测不该让整张规则表重新渲染。探测失败
 * （端口没人听）与命令失败（参数非法）分开显示，避免用户以为地址写错了。
 */
export function RouteProbe({ service }: { service: string }) {
  const target = React.useMemo(() => parseServiceTarget(service), [service]);
  const [status, setStatus] = React.useState<ProbeStatus>("idle");
  const [probe, setProbe] = React.useState<TcpProbe | null>(null);
  const [error, setError] = React.useState<string | null>(null);

  const run = React.useCallback(async () => {
    if (target.kind !== "tcp") return;
    setStatus("pending");
    setError(null);
    try {
      const result = await tunnelDeckActions.checkEndpoint(
        target.host,
        target.port,
        PROBE_TIMEOUT_MS,
      );
      setProbe(result);
      setStatus(result.ok ? "ok" : "unreachable");
    } catch (reason) {
      setProbe(null);
      setError(reason instanceof Error ? reason.message : String(reason));
      setStatus("error");
    }
  }, [target]);

  if (target.kind === "unsupported") {
    return (
      <Badge
        variant="outline"
        className="text-2xs font-normal text-muted-foreground"
        title={target.reason}
        data-probe-status="unsupported"
      >
        不探测
      </Badge>
    );
  }

  const detail = error ?? probe?.error ?? undefined;

  return (
    <div className="flex items-center gap-1.5">
      <Button
        type="button"
        size="sm"
        variant="ghost"
        className="h-7 px-2 text-xs"
        disabled={status === "pending"}
        aria-label="测试连通性"
        title={`测试 ${target.label} 的 TCP 连接`}
        data-probe-button
        data-probe-target={target.label}
        onClick={() => void run()}
      >
        {status === "pending" ? (
          <Loader2 aria-hidden="true" className="animate-spin" />
        ) : (
          <PlugZap aria-hidden="true" />
        )}
        {status === "pending" ? "测试中" : "测试"}
      </Button>
      {status === "ok" && probe ? (
        <Badge
          variant="outline"
          className="gap-1 border-emerald-500/40 bg-emerald-500/10 text-2xs font-normal text-emerald-600"
          title={`TCP ${target.label} 连接成功`}
          data-probe-status="ok"
        >
          <span aria-hidden="true" className="size-1.5 rounded-full bg-emerald-500" />
          {probeBadgeText(probe)}
        </Badge>
      ) : null}
      {status === "unreachable" ? (
        <div className="min-w-0">
          <Badge
            variant="destructive"
            className="gap-1 text-2xs font-normal"
            title={detail}
            data-probe-status="unreachable"
          >
            <TriangleAlert aria-hidden="true" className="size-3" />
            不可达
          </Badge>
          {detail ? (
            <p
              className="mt-0.5 max-w-44 truncate text-2xs font-normal text-destructive"
              title={detail}
            >
              （{detail}）
            </p>
          ) : null}
        </div>
      ) : null}
      {status === "error" ? (
        <Badge
          variant="destructive"
          className="text-2xs font-normal"
          title={detail}
          data-probe-status="error"
        >
          探测失败
        </Badge>
      ) : null}
      {status === "idle" ? (
        <span className="text-2xs text-muted-foreground" data-probe-status="idle">
          未测试
        </span>
      ) : null}
    </div>
  );
}
