import * as React from "react";
import {
  CircleAlert,
  Download,
  Info,
  Pencil,
  Play,
  Plus,
  RefreshCw,
  ScrollText,
  Square,
  Trash2,
} from "lucide-react";

import { BulkBar } from "@/components/data-table/bulk-bar";
import { DataTable } from "@/components/data-table/data-table";
import { TableToolbar } from "@/components/data-table/table-toolbar";
import type {
  DataTableColumn,
  SortState,
} from "@/components/data-table/types";
import { SectionHeader } from "@/components/section-header";
import { Alert } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { SegmentedControl } from "@/components/ui/segmented";
import { Switch } from "@/components/ui/switch";
import { hashForRoute } from "@/lib/navigation";
import { notify } from "@/lib/notify";

import {
  formatUptime,
  routeEndpoint,
  shortUuid,
} from "@/apps/tunneldeck/format";
import {
  saveActiveTunnelId,
  saveEditingTunnelId,
  saveLogTunnelId,
} from "@/apps/tunneldeck/persistence";
import { ImportConfigDialog } from "@/apps/tunneldeck/import-dialog";
import { ConfirmStopDialog } from "@/apps/tunneldeck/confirm-stop-dialog";
import { copyText } from "@/apps/tunneldeck/format";
import { tunnelDeckActions, useTunnelDeck } from "@/apps/tunneldeck/store";
import {
  RUN_STATE_LABEL,
  type CloudflaredProcess,
  type TunnelInfo,
  type TunnelRunState,
} from "@/apps/tunneldeck/types";

type RunFilter = "all" | "running" | "stopped" | "error";

const FILTER_OPTIONS = [
  { value: "all", label: "全部" },
  { value: "running", label: "运行中" },
  { value: "stopped", label: "已停止" },
  { value: "error", label: "异常" },
] as const;

function isActive(state: TunnelRunState): boolean {
  return state === "running" || state === "starting";
}

function runBadge(state: TunnelRunState): React.ReactNode {
  if (state === "running") {
    return (
      <Badge variant="secondary" className="gap-1.5">
        <span
          aria-hidden="true"
          className="size-1.5 rounded-full bg-primary"
        />
        {RUN_STATE_LABEL[state]}
      </Badge>
    );
  }
  if (state === "error") {
    return <Badge variant="destructive">{RUN_STATE_LABEL[state]}</Badge>;
  }
  if (state === "starting" || state === "stopping") {
    return (
      <Badge variant="outline" className="gap-1.5 text-muted-foreground">
        <span
          aria-hidden="true"
          className="size-1.5 animate-pulse rounded-full bg-muted-foreground"
        />
        {RUN_STATE_LABEL[state]}
      </Badge>
    );
  }
  return (
    <Badge variant="outline" className="text-muted-foreground">
      {RUN_STATE_LABEL[state]}
    </Badge>
  );
}

function errorText(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/** 路径比较口径：去引号、统一反斜杠、忽略大小写与末尾分隔符（只用于界面匹配）。 */
function normalizedConfigPath(value: string): string {
  return value
    .trim()
    .replace(/^"+|"+$/g, "")
    .replace(/\//g, "\\")
    .replace(/\\+$/, "")
    .toLowerCase();
}

export const route = {
  path: "/tunneldeck/tunnels",
  title: "TunnelDeck",
  icon: "Boxes",
  group: "主导航",
  app: "tunneldeck",
  order: 10,
  desc: "本地优先的 Cloudflare Tunnel 管理：状态、启动/停止、自启与批量操作。",
  status: "keep",
} as const;

export const title = route.title;
export const group = route.group;
export const icon = route.icon;

export default function TunnelDeckTunnelsPage() {
  const deck = useTunnelDeck();
  const [query, setQuery] = React.useState("");
  const [filter, setFilter] = React.useState<RunFilter>("all");
  const [sort, setSort] = React.useState<SortState | null>(null);
  const [selected, setSelected] = React.useState<ReadonlySet<string>>(
    () => new Set<string>(),
  );
  const [confirm, setConfirm] = React.useState<{
    ids: string[];
    removeRemote: boolean;
  } | null>(null);
  const [deleting, setDeleting] = React.useState(false);
  /** 待确认停止的隧道 id（confirm_before_stop=true 时才有值）。 */
  const [stopConfirm, setStopConfirm] = React.useState<string[] | null>(null);
  const [importOpen, setImportOpen] = React.useState(false);
  /** 「结束遗留进程」确认卡是否展开。 */
  const [cleanupConfirm, setCleanupConfirm] = React.useState(false);
  const [cleaning, setCleaning] = React.useState(false);
  /** 「全部启动/全部停止」执行中，避免重复点击。 */
  const [bulkRunning, setBulkRunning] = React.useState<"start" | "stop" | null>(
    null,
  );

  const tunnels = deck.tunnels;

  /** 上次运行遗留、可一键清理的 cloudflared（后端已按命令行分级）。 */
  const leftoverProcesses = React.useMemo(
    () => deck.cloudflared.processes.filter((item) => item.class === "leftover"),
    [deck.cloudflared.processes],
  );

  /**
   * 该隧道配置上正在跑的进程（当前会话管理或上次遗留）。启动前用它判断
   * 「已在运行」——后端会接管已有进程，不会再叠加第二个。
   */
  function liveProcessFor(tunnel: TunnelInfo): CloudflaredProcess | undefined {
    const key = normalizedConfigPath(tunnel.configPath);
    return deck.cloudflared.processes.find(
      (item) =>
        item.class !== "external" &&
        ((item.tunnelId != null && item.tunnelId === tunnel.id) ||
          (item.configPath != null &&
            normalizedConfigPath(item.configPath) === key)),
    );
  }

  // 删除确认里单条隧道的远端清理提示（Cloudflare 面板 + UUID）。
  const remoteTunnel = confirm
    ? tunnels.find((tunnel) => tunnel.id === confirm.ids[0])
    : undefined;

  async function copyRemoteHint(kind: "uuid" | "panel"): Promise<void> {
    if (!remoteTunnel) return;
    const value =
      kind === "uuid"
        ? remoteTunnel.uuid
        : "https://dash.cloudflare.com/?to=/:account/zero-trust/networks/tunnels";
    try {
      await copyText(value);
      notify({
        title: kind === "uuid" ? "已复制隧道 UUID" : "已复制 Cloudflare 面板地址",
        description:
          kind === "uuid"
            ? remoteTunnel.uuid
            : "打开后选择账号 → Networks → Tunnels，找到该隧道删除。",
      });
    } catch (error) {
      notify({
        title: "复制失败",
        description: error instanceof Error ? error.message : String(error),
        destructive: true,
      });
    }
  }

  React.useEffect(() => {
    const existing = new Set(deck.tunnels.map((tunnel) => tunnel.id));
    setSelected((previous) => {
      const next = new Set(
        Array.from(previous).filter((id) => existing.has(id)),
      );
      return next.size === previous.size ? previous : next;
    });
  }, [deck.tunnels]);

  const rows = React.useMemo(() => {
    const needle = query.trim().toLowerCase();
    const filtered = tunnels.filter((tunnel) => {
      if (filter === "running" && !isActive(tunnel.state)) return false;
      if (
        filter === "stopped" &&
        tunnel.state !== "stopped" &&
        tunnel.state !== "stopping"
      ) {
        return false;
      }
      if (filter === "error" && tunnel.state !== "error") return false;
      if (!needle) return true;
      return (
        tunnel.name.toLowerCase().includes(needle) ||
        tunnel.uuid.toLowerCase().includes(needle) ||
        tunnel.routes.some(
          (item) =>
            item.hostname.toLowerCase().includes(needle) ||
            item.service.toLowerCase().includes(needle),
        )
      );
    });
    if (!sort) return filtered;
    const direction = sort.direction === "asc" ? 1 : -1;
    return [...filtered].sort((left, right) => {
      if (sort.key === "name") {
        return left.name.localeCompare(right.name) * direction;
      }
      if (sort.key === "state") {
        return left.state.localeCompare(right.state) * direction;
      }
      if (sort.key === "routes") {
        return (left.routes.length - right.routes.length) * direction;
      }
      return 0;
    });
  }, [tunnels, query, filter, sort]);

  const runningCount = tunnels.filter((tunnel) => isActive(tunnel.state)).length;
  const errorCount = tunnels.filter((tunnel) => tunnel.state === "error").length;
  const routeCount = tunnels.reduce(
    (total, tunnel) => total + tunnel.routes.length,
    0,
  );

  const allSelected =
    rows.length > 0 && rows.every((tunnel) => selected.has(tunnel.id));
  const someSelected =
    !allSelected && rows.some((tunnel) => selected.has(tunnel.id));
  // 引用模式导入的隧道 managed=false，但删除只移除本地记录：按「可移除」处理。
  const removable = (tunnel: TunnelInfo): boolean =>
    tunnel.managed || Boolean(tunnel.importedFrom);
  const confirmHasManaged = confirm
    ? confirm.ids.some((id) => tunnels.some((tunnel) => tunnel.id === id && tunnel.managed))
    : false;

  function toggleRow(key: string): void {
    setSelected((previous) => {
      const next = new Set(previous);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  }

  function toggleAll(checked: boolean): void {
    setSelected(checked ? new Set(rows.map((tunnel) => tunnel.id)) : new Set());
  }

  async function run(
    task: Promise<void>,
    success: string,
    failure = "操作失败",
  ): Promise<void> {
    try {
      await task;
      notify({ title: success });
    } catch (error) {
      notify({
        title: failure,
        description: errorText(error),
        destructive: true,
      });
    }
  }

  function goDetail(id: string): void {
    saveActiveTunnelId(id);
    window.location.hash = hashForRoute("/tunneldeck/tunnel");
  }

  function goLogs(id: string): void {
    saveLogTunnelId(id);
    window.location.hash = hashForRoute("/tunneldeck/logs");
  }

  function goEdit(id: string): void {
    saveEditingTunnelId(id);
    window.location.hash = hashForRoute("/tunneldeck/new");
  }

  function goCreate(): void {
    saveEditingTunnelId(null);
    window.location.hash = hashForRoute("/tunneldeck/new");
  }

  async function bulkToggle(
    targetState: "start" | "stop",
    ids?: readonly string[],
  ): Promise<void> {
    const wanted = ids ? new Set(ids) : selected;
    const picked = tunnels.filter((tunnel) => wanted.has(tunnel.id));
    const eligible = picked.filter((tunnel) =>
      targetState === "start"
        ? tunnel.state === "stopped" || tunnel.state === "error"
        : isActive(tunnel.state),
    );
    if (eligible.length === 0) {
      notify({ title: "选中的隧道当前不需要这个操作" });
      return;
    }
    try {
      for (const tunnel of eligible) {
        if (targetState === "start") await tunnelDeckActions.start(tunnel.id);
        else await tunnelDeckActions.stop(tunnel.id);
      }
      notify({
        title:
          targetState === "start"
            ? `已启动 ${eligible.length} 个隧道`
            : `已停止 ${eligible.length} 个隧道`,
      });
    } catch (error) {
      notify({
        title: "批量操作失败",
        description: errorText(error),
        destructive: true,
      });
    }
  }

  /**
   * 停止入口（单条 / 批量共用）：confirm_before_stop=true 时先弹「停止隧道？」。
   * 只把真正处于运行态的隧道交给确认框，避免列出点了也没反应的条目。
   */
  function requestStop(ids: readonly string[]): void {
    const wanted = new Set(ids);
    const stoppable = tunnels
      .filter((tunnel) => wanted.has(tunnel.id) && isActive(tunnel.state))
      .map((tunnel) => tunnel.id);
    if (stoppable.length === 0) {
      notify({ title: "选中的隧道当前不需要这个操作" });
      return;
    }
    if (!deck.settings.confirmBeforeStop) {
      void bulkToggle("stop", stoppable);
      return;
    }
    setStopConfirm(stoppable);
  }

  async function confirmStop(): Promise<void> {
    const ids = stopConfirm ?? [];
    setStopConfirm(null);
    if (ids.length === 0) return;
    if (ids.length === 1) {
      const name =
        tunnels.find((tunnel) => tunnel.id === ids[0])?.name ?? ids[0];
      await run(tunnelDeckActions.stop(ids[0]), `已请求停止 ${name}`);
      return;
    }
    await bulkToggle("stop", ids);
  }

  function stopConfirmNames(ids: readonly string[]): string[] {
    return ids.map(
      (id) => tunnels.find((tunnel) => tunnel.id === id)?.name ?? id,
    );
  }

  /** 结束遗留进程：后端会重新校验分级，第三方进程只会进 skipped。 */
  async function confirmCleanup(): Promise<void> {
    const pids = leftoverProcesses.map((item) => item.pid);
    setCleaning(true);
    try {
      const report = await tunnelDeckActions.cleanupLeftovers(pids);
      setCleanupConfirm(false);
      if (report.terminated.length > 0) {
        notify({
          title: `已结束 ${report.terminated.length} 个遗留进程`,
          description:
            report.skipped.length > 0
              ? `跳过 ${report.skipped.length} 个：${report.skipped
                  .map((item) => `PID ${item.pid} ${item.reason}`)
                  .join("；")}`
              : undefined,
        });
      } else {
        notify({
          title: "没有进程被结束",
          description:
            report.skipped
              .map((item) => `PID ${item.pid} ${item.reason}`)
              .join("；") || "进程可能已经退出",
          destructive: true,
        });
      }
    } catch (error) {
      notify({
        title: "结束遗留进程失败",
        description: errorText(error),
        destructive: true,
      });
    } finally {
      setCleaning(false);
    }
  }

  /**
   * 批量启停的候选集（「全部启动/全部停止」用）。
   *
   * 只覆盖 TunnelDeck 托管的隧道：引用模式的 YAML 由外部工具/cloudflared
   * 自己持有，代管它的生命周期会和外部启动、停止互相打架，所以这里明确跳过，
   * 并把原因带进 UI（见 skipNote）。
   */
  function batchEligible(action: "start" | "stop") {
    const ids: string[] = [];
    const reference: string[] = [];
    const missingCredentials: string[] = [];
    let alreadyActive = 0;
    let inactive = 0;
    for (const tunnel of tunnels) {
      if (!tunnel.managed) {
        reference.push(tunnel.name);
        continue;
      }
      if (deck.busyIds.includes(tunnel.id)) continue;
      if (action === "start") {
        if (isActive(tunnel.state)) alreadyActive += 1;
        else if (tunnel.credentialsExists === false) {
          missingCredentials.push(tunnel.name);
        } else ids.push(tunnel.id);
      } else if (isActive(tunnel.state)) {
        ids.push(tunnel.id);
      } else {
        inactive += 1;
      }
    }
    return { ids, reference, missingCredentials, alreadyActive, inactive };
  }

  function skipNote(
    action: "start" | "stop",
    info: ReturnType<typeof batchEligible>,
  ): string {
    const parts: string[] = [];
    if (action === "start") {
      if (info.alreadyActive > 0) parts.push(`${info.alreadyActive} 个已在运行`);
      if (info.missingCredentials.length > 0) {
        parts.push(
          `缺少凭据 ${info.missingCredentials.length} 个：${info.missingCredentials.join("、")}`,
        );
      }
    } else if (info.inactive > 0) {
      parts.push(`${info.inactive} 个本来就没运行`);
    }
    if (info.reference.length > 0) {
      parts.push(
        `引用模式不参与批量启停 ${info.reference.length} 个：${info.reference.join("、")}（YAML 由外部持有）`,
      );
    }
    return parts.join("；");
  }

  async function startAll(): Promise<void> {
    const info = batchEligible("start");
    const note = skipNote("start", info);
    if (info.ids.length === 0) {
      notify({
        title: "没有可批量启动的托管隧道",
        description: note || undefined,
      });
      return;
    }
    setBulkRunning("start");
    const failures: string[] = [];
    let started = 0;
    try {
      for (const id of info.ids) {
        try {
          await tunnelDeckActions.start(id);
          started += 1;
        } catch (error) {
          failures.push(`${stopConfirmNames([id])[0]}：${errorText(error)}`);
        }
      }
    } finally {
      setBulkRunning(null);
    }
    notify({
      title: `已启动 ${started} 个隧道${failures.length > 0 ? `，失败 ${failures.length}` : ""}`,
      description: [note, ...failures].filter(Boolean).join("；") || undefined,
      destructive: failures.length > 0,
    });
  }

  async function stopAll(ids: readonly string[]): Promise<void> {
    setBulkRunning("stop");
    const failures: string[] = [];
    let stopped = 0;
    try {
      for (const id of ids) {
        try {
          await tunnelDeckActions.stop(id);
          stopped += 1;
        } catch (error) {
          failures.push(`${stopConfirmNames([id])[0]}：${errorText(error)}`);
        }
      }
    } finally {
      setBulkRunning(null);
    }
    notify({
      title: `已停止 ${stopped} 个隧道${failures.length > 0 ? `，失败 ${failures.length}` : ""}`,
      description: failures.join("；") || undefined,
      destructive: failures.length > 0,
    });
  }

  function requestStopAll(): void {
    const info = batchEligible("stop");
    if (info.ids.length === 0) {
      notify({
        title: "没有正在运行的托管隧道",
        description: skipNote("stop", info) || undefined,
      });
      return;
    }
    if (!deck.settings.confirmBeforeStop) {
      void stopAll(info.ids);
      return;
    }
    // 复用「停止隧道？」确认框；确认后 confirmStop() 逐条 stop。
    setStopConfirm(info.ids);
  }

  function requestDelete(ids: string[]): void {
    if (ids.length === 0) return;
    setConfirm({ ids, removeRemote: false });
  }

  async function confirmDelete(): Promise<void> {
    if (!confirm) return;
    setDeleting(true);
    try {
      await tunnelDeckActions.remove(confirm.ids, {
        removeRemote: confirm.removeRemote,
      });
      notify({ title: `已删除 ${confirm.ids.length} 个隧道` });
      setConfirm(null);
      setSelected(new Set());
    } catch (error) {
      notify({
        title: "删除失败",
        description: errorText(error),
        destructive: true,
      });
    } finally {
      setDeleting(false);
    }
  }

  const columns: DataTableColumn<TunnelInfo>[] = [
    {
      key: "name",
      header: "隧道",
      width: 260,
      sortValue: (tunnel) => tunnel.name,
      cell: (tunnel) => (
        <div className="flex min-w-0 flex-col gap-1">
          <div className="flex items-center gap-2">
            <span className="truncate font-medium text-foreground">
              {tunnel.name}
            </span>
            {tunnel.managed ? null : (
              <Badge variant="outline" className="text-2xs text-muted-foreground">
                {tunnel.importedFrom ? "引用配置" : "默认配置"}
              </Badge>
            )}
          </div>
          <span className="truncate font-mono text-2xs text-muted-foreground">
            {tunnel.managed ? shortUuid(tunnel.uuid) : "只读 · 外部 YAML"}
          </span>
        </div>
      ),
    },
    {
      key: "state",
      header: "状态",
      width: 150,
      sortValue: (tunnel) => tunnel.state,
      cell: (tunnel) => (
        <div className="flex flex-col items-start gap-1">
          {runBadge(tunnel.state)}
          <span className="text-2xs text-muted-foreground">
            {isActive(tunnel.state)
              ? `运行 ${formatUptime(tunnel.startedAt)}`
              : tunnel.lastError
                ? "上次启动失败"
                : "未运行"}
          </span>
        </div>
      ),
    },
    {
      key: "routes",
      header: "Ingress",
      width: 240,
      sortValue: (tunnel) => tunnel.routes.length,
      cell: (tunnel) => (
        <div className="flex min-w-0 flex-col gap-0.5">
          <span className="num text-xs text-foreground">
            {tunnel.routes.length} 条规则
          </span>
          <span className="truncate text-2xs text-muted-foreground">
            {tunnel.routes.length > 0
              ? tunnel.routes
                  .slice(0, 2)
                  .map((item) => routeEndpoint(item))
                  .join(" · ")
              : "仅有 catch-all 404"}
          </span>
        </div>
      ),
    },
    {
      key: "autoStart",
      header: "开机自启",
      width: 110,
      align: "center",
      cell: (tunnel) => (
        <Switch
          checked={tunnel.autoStart}
          disabled={!tunnel.managed || deck.busyIds.includes(tunnel.id)}
          onCheckedChange={(checked) => {
            void run(
              tunnelDeckActions.setAutoStart(tunnel.id, checked),
              checked ? "已开启开机自启" : "已关闭开机自启",
              "无法更新自启设置",
            );
          }}
          aria-label={`${tunnel.name} 开机自启`}
        />
      ),
    },
    {
      key: "actions",
      header: "操作",
      width: 250,
      align: "right",
      cell: (tunnel) => {
        const busy =
          deck.busyIds.includes(tunnel.id) ||
          tunnel.state === "starting" ||
          tunnel.state === "stopping";
        const missingCredentials = tunnel.credentialsExists === false;
        // 引用模式（managed=false）的 cloudflared 生命周期归外部 YAML 持有者，
        // 从 TunnelDeck 再拉一个进程会和外部启停互相打架（批量启停已按同一理由跳过）。
        const referenceConfig = !tunnel.managed;
        const startBlocked = referenceConfig || missingCredentials;
        return (
          <div className="flex items-center justify-end gap-1">
            <Button
              type="button"
              variant="ghost"
              size="icon"
              className="size-8"
              disabled={busy || (startBlocked && !isActive(tunnel.state))}
              aria-label={
                isActive(tunnel.state)
                  ? "停止隧道"
                  : referenceConfig
                    ? "引用模式不支持从 TunnelDeck 启动"
                    : "启动隧道"
              }
              title={
                isActive(tunnel.state)
                  ? "停止隧道"
                  : referenceConfig
                    ? "引用模式只读：cloudflared 进程由外部管理，请在原 YAML 侧启动"
                    : startBlocked
                      ? "凭据文件不存在，无法启动（详情页可查看路径）"
                      : "启动隧道"
              }
              onClick={() => {
                // 停止走 requestStop（可能先弹确认框），启动仍然直接执行。
                if (isActive(tunnel.state)) {
                  requestStop([tunnel.id]);
                  return;
                }
                const live = liveProcessFor(tunnel);
                void run(
                  tunnelDeckActions.toggle(tunnel.id),
                  live
                    ? `隧道已在运行（PID ${live.pid}），已接管，未重复启动`
                    : `已请求启动 ${tunnel.name}`,
                );
              }}
            >
              {isActive(tunnel.state) ? (
                <Square aria-hidden="true" />
              ) : (
                <Play aria-hidden="true" />
              )}
            </Button>
            <Button
              type="button"
              variant="ghost"
              size="icon"
              className="size-8"
              aria-label="查看运行日志"
              title="运行日志"
              onClick={() => goLogs(tunnel.id)}
            >
              <ScrollText aria-hidden="true" />
            </Button>
            <Button
              type="button"
              variant="ghost"
              size="icon"
              className="size-8"
              aria-label="隧道详情"
              title="详情"
              onClick={() => goDetail(tunnel.id)}
            >
              <Info aria-hidden="true" />
            </Button>
            <Button
              type="button"
              variant="ghost"
              size="icon"
              className="size-8"
              disabled={!tunnel.managed}
              aria-label="编辑隧道"
              title={tunnel.managed ? "编辑" : "只读配置不可编辑"}
              onClick={() => goEdit(tunnel.id)}
            >
              <Pencil aria-hidden="true" />
            </Button>
            <Button
              type="button"
              variant="ghost"
              size="icon"
              className="size-8 text-destructive hover:text-destructive"
              disabled={!removable(tunnel)}
              aria-label="删除隧道"
              title={
                tunnel.managed
                  ? "删除"
                  : tunnel.importedFrom
                    ? "移除本地记录（原 YAML 不变）"
                    : "只读配置不可删除"
              }
              onClick={() => requestDelete([tunnel.id])}
            >
              <Trash2 aria-hidden="true" />
            </Button>
          </div>
        );
      },
    },
  ];

  const tableStatus =
    deck.status === "loading"
      ? "loading"
      : deck.status === "error" && tunnels.length === 0
        ? "error"
        : "ready";

  return (
    <div className="page-pad flex flex-col gap-4">
      <SectionHeader
        title="Cloudflare Tunnel"
        subtitle="本地优先的隧道管理：配置、凭据与 cloudflared 进程都留在本机。"
        trailing={
          <>
            <Button
              type="button"
              variant="outline"
              data-bulk-start-all
              disabled={bulkRunning !== null || tunnels.length === 0}
              title="启动所有托管隧道（引用模式不参与批量启停）"
              onClick={() => void startAll()}
            >
              {bulkRunning === "start" ? (
                <RefreshCw aria-hidden="true" className="animate-spin" />
              ) : (
                <Play aria-hidden="true" />
              )}
              全部启动
            </Button>
            <Button
              type="button"
              variant="outline"
              data-bulk-stop-all
              disabled={bulkRunning !== null || tunnels.length === 0}
              title="停止所有正在运行的托管隧道（引用模式不参与批量启停）"
              onClick={requestStopAll}
            >
              {bulkRunning === "stop" ? (
                <RefreshCw aria-hidden="true" className="animate-spin" />
              ) : (
                <Square aria-hidden="true" />
              )}
              全部停止
            </Button>
            <Button
              type="button"
              variant="outline"
              onClick={() => void tunnelDeckActions.refresh()}
            >
              <RefreshCw aria-hidden="true" />
              刷新
            </Button>
            <Button
              type="button"
              variant="outline"
              onClick={() => setImportOpen(true)}
            >
              <Download aria-hidden="true" />
              导入配置
            </Button>
            <Button type="button" onClick={goCreate}>
              <Plus aria-hidden="true" />
              新建隧道
            </Button>
          </>
        }
      />

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Card>
          <div className="flex flex-col gap-0.5 p-4">
            <span className="text-xs text-muted-foreground">隧道总数</span>
            <span className="num text-2xl font-semibold text-foreground">
              {tunnels.length}
            </span>
            <span className="text-2xs text-muted-foreground">
              {tunnels.filter((tunnel) => tunnel.managed).length} 个由 TunnelDeck
              托管
            </span>
          </div>
        </Card>
        <Card>
          <div className="flex flex-col gap-0.5 p-4">
            <span className="text-xs text-muted-foreground">运行中</span>
            <span className="num text-2xl font-semibold text-foreground">
              {runningCount}
            </span>
            <span className="text-2xs text-muted-foreground">
              含启动中的隧道
            </span>
          </div>
        </Card>
        <Card>
          <div className="flex flex-col gap-0.5 p-4">
            <span className="text-xs text-muted-foreground">Ingress 路由</span>
            <span className="num text-2xl font-semibold text-foreground">
              {routeCount}
            </span>
            <span className="text-2xs text-muted-foreground">
              所有隧道的 hostname 规则
            </span>
          </div>
        </Card>
        <Card>
          <div className="flex flex-col gap-0.5 p-4">
            <span className="text-xs text-muted-foreground">异常</span>
            <span className="num text-2xl font-semibold text-foreground">
              {errorCount}
            </span>
            <span className="text-2xs text-muted-foreground">
              {errorCount > 0 ? "请查看日志与 cloudflared 路径" : "一切正常"}
            </span>
          </div>
        </Card>
      </div>

      {deck.cloudflared.ready ? null : (
        <Alert
          variant="warning"
          title="未找到 cloudflared"
          description="请先在设置中指定 cloudflared.exe，或把它加入 PATH；否则隧道无法启动。"
          action={
            <Button
              type="button"
              size="sm"
              variant="outline"
              onClick={() => {
                window.location.hash = hashForRoute("/tunneldeck/settings");
              }}
            >
              去设置
            </Button>
          }
        />
      )}

      {leftoverProcesses.length > 0 ? (
        <Alert
          variant="warning"
          title={`检测到 ${leftoverProcesses.length} 个 TunnelDeck 遗留 cloudflared 进程`}
          description="它们是 TunnelDeck 上次运行启动的，应用重启后丢失了 PID 记录；同一份配置重复启动会叠加进程。结束它们不会影响当前会话正在管理的隧道。"
          icon={<CircleAlert aria-hidden="true" />}
          action={
            <Button
              type="button"
              size="sm"
              variant="outline"
              disabled={cleaning}
              onClick={() => setCleanupConfirm(true)}
            >
              <Trash2 aria-hidden="true" />
              结束这些进程
            </Button>
          }
        />
      ) : null}

      {cleanupConfirm ? (
        <Card className="border border-warning/40">
          <div className="flex flex-col gap-3 p-4">
            <div className="flex flex-col gap-1">
              <span className="text-sm font-medium text-foreground">
                结束 {leftoverProcesses.length} 个遗留 cloudflared 进程？
              </span>
              <span className="text-xs text-muted-foreground">
                只结束下面这些分级为「TunnelDeck 遗留」的进程；第三方 cloudflared
                与当前会话管理的隧道不会被动到。结束前先尝试优雅终止，失败才强制结束。
              </span>
            </div>
            <div className="flex flex-col gap-1.5 rounded-md border border-border bg-muted/40 p-2.5">
              {leftoverProcesses.map((item) => (
                <div
                  key={item.pid}
                  className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs"
                >
                  <span className="num font-medium text-foreground">
                    PID {item.pid}
                  </span>
                  <span className="text-muted-foreground">
                    {item.tunnelName ?? "未知隧道"}
                  </span>
                  <code className="min-w-0 flex-1 truncate rounded bg-background px-1.5 py-0.5 text-2xs">
                    {item.configPath ?? "—"}
                  </code>
                  <span className="num text-2xs text-muted-foreground">
                    {item.startedAt
                      ? new Date(item.startedAt).toLocaleString("zh-CN")
                      : "启动时间未知"}
                  </span>
                </div>
              ))}
            </div>
            <div className="flex justify-end gap-2">
              <Button
                type="button"
                variant="ghost"
                size="sm"
                disabled={cleaning}
                onClick={() => setCleanupConfirm(false)}
              >
                取消
              </Button>
              <Button
                type="button"
                variant="destructive"
                size="sm"
                disabled={cleaning}
                onClick={() => void confirmCleanup()}
              >
                <Trash2 aria-hidden="true" />
                {cleaning ? "结束中…" : "结束这些进程"}
              </Button>
            </div>
          </div>
        </Card>
      ) : null}

      {deck.cloudflared.externalProcesses > 0 ? (
        <Alert
          variant="info"
          title={`检测到 ${deck.cloudflared.externalProcesses} 个第三方 cloudflared 进程`}
          description="它们不是 TunnelDeck 启动的（可能是 cloudflared service 或你手动运行的），TunnelDeck 不会结束它们；若启动时报端口或配置冲突，请手动处理。"
          icon={<Info aria-hidden="true" />}
        />
      ) : null}

      {deck.error ? (
        <Alert
          variant="destructive"
          title="后端同步失败"
          description={deck.error}
          action={
            <div className="flex items-center gap-1">
              <Button
                type="button"
                size="sm"
                variant="outline"
                onClick={() => void tunnelDeckActions.refresh()}
              >
                重试
              </Button>
              <Button
                type="button"
                size="sm"
                variant="ghost"
                onClick={() => tunnelDeckActions.dismissError()}
              >
                忽略
              </Button>
            </div>
          }
        />
      ) : null}

      {confirm ? (
        <Card className="border border-destructive/35">
          <div className="flex flex-col gap-3 p-4">
            <div className="flex flex-col gap-1">
              <span className="text-sm font-medium text-foreground">
                确认删除 {confirm.ids.length} 个隧道？
              </span>
              <span className="text-xs text-muted-foreground">
                {confirmHasManaged
                  ? "本地 YAML 与日志会从 TunnelDeck 数据目录移除；正在运行的隧道会先停止。"
                  : "这些隧道以「引用」模式导入：只移除列表里的记录，原 YAML 与凭据不受影响。"}
              </span>
            </div>
            {remoteTunnel ? (
              <div className="flex flex-col gap-1.5 rounded-md border border-border bg-muted/40 p-2.5">
                <span className="text-xs text-muted-foreground">
                  TunnelDeck 只删本地 YAML 与索引；Cloudflare 侧的隧道需要到面板删除（Zero Trust →
                  Networks → Tunnels）。
                </span>
                <div className="flex items-center gap-2">
                  <code className="min-w-0 flex-1 truncate rounded bg-background px-1.5 py-0.5 text-2xs">
                    {remoteTunnel.uuid || "—（本地手写配置，无远端 UUID）"}
                  </code>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    className="h-7 px-2 text-xs"
                    onClick={() => void copyRemoteHint("uuid")}
                  >
                    复制 UUID
                  </Button>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    className="h-7 px-2 text-xs"
                    onClick={() => void copyRemoteHint("panel")}
                  >
                    复制面板链接
                  </Button>
                </div>
              </div>
            ) : null}
            <div className="flex justify-end gap-2">
              <Button
                type="button"
                variant="ghost"
                size="sm"
                disabled={deleting}
                onClick={() => setConfirm(null)}
              >
                取消
              </Button>
              <Button
                type="button"
                variant="destructive"
                size="sm"
                disabled={deleting}
                onClick={() => void confirmDelete()}
              >
                <Trash2 aria-hidden="true" />
                {deleting ? "删除中…" : "确认删除"}
              </Button>
            </div>
          </div>
        </Card>
      ) : null}

      <Card className="overflow-hidden">
        <TableToolbar
          query={query}
          onQueryChange={setQuery}
          placeholder="搜索名称、UUID 或域名…"
          filters={
            <SegmentedControl<RunFilter>
              options={FILTER_OPTIONS}
              value={filter}
              onValueChange={setFilter}
              label="按运行状态筛选"
            />
          }
          actions={
            <span className="text-xs text-muted-foreground">
              <span className="num">{rows.length}</span> / {tunnels.length} 个隧道
            </span>
          }
        />
        <BulkBar
          count={selected.size}
          onClear={() => setSelected(new Set())}
          unit="个隧道"
        >
          <Button
            type="button"
            size="sm"
            variant="outline"
            className="h-7 px-2 text-xs"
            onClick={() => void bulkToggle("start")}
          >
            <Play aria-hidden="true" />
            启动
          </Button>
          <Button
            type="button"
            size="sm"
            variant="outline"
            className="h-7 px-2 text-xs"
            onClick={() => requestStop(Array.from(selected))}
            data-bulk-stop
          >
            <Square aria-hidden="true" />
            停止
          </Button>
          <Button
            type="button"
            size="sm"
            variant="destructive"
            className="h-7 px-2 text-xs"
            onClick={() =>
              requestDelete(
                tunnels
                  .filter(
                    (tunnel) => removable(tunnel) && selected.has(tunnel.id),
                  )
                  .map((tunnel) => tunnel.id),
              )
            }
          >
            <Trash2 aria-hidden="true" />
            删除
          </Button>
        </BulkBar>
        <DataTable<TunnelInfo>
          columns={columns}
          rows={rows}
          rowKey={(tunnel) => tunnel.id}
          sort={sort}
          onSortChange={setSort}
          selectable
          selectedKeys={selected}
          onToggleRow={toggleRow}
          onToggleAll={toggleAll}
          allSelected={allSelected}
          someSelected={someSelected}
          status={tableStatus}
          errorMessage={deck.error ?? undefined}
          onRetry={() => void tunnelDeckActions.refresh()}
          emptyTitle={tunnels.length === 0 ? "还没有隧道" : "没有匹配的隧道"}
          emptyDescription={
            tunnels.length === 0
              ? "可以导入 ~/.cloudflared 中已有的配置，或新建一个托管隧道。"
              : "调整搜索关键词或状态筛选后重试。"
          }
          emptyAction={
            tunnels.length === 0 ? (
              <div className="flex flex-wrap items-center justify-center gap-2">
                <Button
                  type="button"
                  size="sm"
                  onClick={() => setImportOpen(true)}
                >
                  <Download aria-hidden="true" />
                  导入配置
                </Button>
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  onClick={goCreate}
                >
                  <Plus aria-hidden="true" />
                  新建隧道
                </Button>
              </div>
            ) : null
          }
          caption="Cloudflare Tunnel 列表"
        />
      </Card>

      {tunnels.length > 0 ? (
        <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
          <CircleAlert aria-hidden="true" className="size-3.5" />
          停止隧道会中断所有已发布的 hostname；删除前请确认没有其他机器在复用凭据。
          「全部启动/全部停止」只作用于 TunnelDeck 托管（managed）的隧道，引用模式的
          YAML 由外部持有，需单独操作。
        </div>
      ) : null}

      <ImportConfigDialog
        open={importOpen}
        onClose={() => setImportOpen(false)}
      />

      <ConfirmStopDialog
        open={stopConfirm !== null}
        names={stopConfirm ? stopConfirmNames(stopConfirm) : []}
        onCancel={() => setStopConfirm(null)}
        onConfirm={() => void confirmStop()}
      />
    </div>
  );
}


