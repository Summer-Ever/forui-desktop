import * as React from "react";
import {
  ArrowLeft,
  Check,
  Copy,
  Layers,
  Play,
  RefreshCw,
  ScrollText,
  Settings2,
  Square,
  Trash2,
  TriangleAlert,
} from "lucide-react";

import { DataTable } from "@/components/data-table/data-table";
import type { DataTableColumn } from "@/components/data-table/types";
import { SectionHeader } from "@/components/section-header";
import { Alert } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import { Empty } from "@/components/ui/empty";
import { Switch } from "@/components/ui/switch";
import { hashForRoute } from "@/lib/navigation";
import { notify } from "@/lib/notify";

import {
  copyText,
  formatDateTime,
  formatUptime,
  renderTunnelYaml,
  routeEndpoint,
} from "@/apps/tunneldeck/format";
import {
  loadActiveTunnelId,
  saveActiveTunnelId,
  saveEditingTunnelId,
  saveLogTunnelId,
} from "@/apps/tunneldeck/persistence";
import { tunnelDeckActions, useTunnelDeck } from "@/apps/tunneldeck/store";
import {
  CLOUDFLARED_SOURCE_LABEL,
  RUN_STATE_LABEL,
  type TunnelRoute,
  type TunnelRunState,
} from "@/apps/tunneldeck/types";

function errorText(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function isActive(state: TunnelRunState): boolean {
  return state === "running" || state === "starting";
}

function runBadge(state: TunnelRunState): React.ReactNode {
  if (state === "running") {
    return (
      <Badge variant="secondary" className="gap-1.5">
        <span aria-hidden="true" className="size-1.5 rounded-full bg-primary" />
        {RUN_STATE_LABEL[state]}
      </Badge>
    );
  }
  if (state === "error") {
    return <Badge variant="destructive">{RUN_STATE_LABEL[state]}</Badge>;
  }
  return (
    <Badge variant="outline" className="text-muted-foreground">
      {RUN_STATE_LABEL[state]}
    </Badge>
  );
}

const LOGIN_LABEL: Record<
  "logged-in" | "logged-out" | "unknown",
  string
> = {
  "logged-in": "已登录 Cloudflare",
  "logged-out": "未登录",
  unknown: "登录状态未知",
};

export const route = {
  path: "/tunneldeck/tunnel",
  title: "隧道详情",
  icon: "Layers",
  group: "应用",
  order: 11,
  desc: "单个隧道的运行状态、ingress 规则、凭据来源与 YAML 预览。",
  status: "keep",
  edition: "suite",
} as const;

export const title = route.title;
export const group = route.group;
export const icon = route.icon;

export default function TunnelDeckDetailPage() {
  const deck = useTunnelDeck();
  const [tunnelId] = React.useState(() => loadActiveTunnelId());
  const [confirmingDelete, setConfirmingDelete] = React.useState(false);
  const [removeRemote, setRemoveRemote] = React.useState(false);
  const [deleting, setDeleting] = React.useState(false);

  const tunnel = deck.tunnels.find((item) => item.id === tunnelId) ?? null;
  const busy = tunnel ? deck.busyIds.includes(tunnel.id) : false;

  async function copy(label: string, value: string): Promise<void> {
    try {
      await copyText(value);
      notify({ title: `已复制${label}` });
    } catch (error) {
      notify({
        title: "复制失败",
        description: errorText(error),
        destructive: true,
      });
    }
  }

  async function runToggle(): Promise<void> {
    if (!tunnel) return;
    try {
      await tunnelDeckActions.toggle(tunnel.id);
      notify({
        title: isActive(tunnel.state)
          ? `已请求停止 ${tunnel.name}`
          : `已请求启动 ${tunnel.name}`,
      });
    } catch (error) {
      notify({
        title: "操作失败",
        description: errorText(error),
        destructive: true,
      });
    }
  }

  async function deleteTunnel(): Promise<void> {
    if (!tunnel) return;
    setDeleting(true);
    try {
      await tunnelDeckActions.remove([tunnel.id], { removeRemote });
      saveActiveTunnelId(null);
      notify({ title: `已删除 ${tunnel.name}` });
      window.location.hash = hashForRoute("/tunneldeck/tunnels");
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

  if (!tunnel) {
    return (
      <div className="page-pad flex flex-col gap-4">
        <SectionHeader
          title="隧道详情"
          subtitle="未选择隧道，或它已经被删除。"
        />
        <Empty
          icon={<Layers />}
          title="没有可显示的隧道"
          description="从列表中选择一个隧道，或新建一个。"
          action={
            <div className="flex flex-wrap justify-center gap-2">
              <Button
                type="button"
                variant="outline"
                onClick={() => {
                  window.location.hash = hashForRoute("/tunneldeck/tunnels");
                }}
              >
                <ArrowLeft aria-hidden="true" />
                返回列表
              </Button>
              <Button
                type="button"
                onClick={() => {
                  saveEditingTunnelId(null);
                  window.location.hash = hashForRoute("/tunneldeck/new");
                }}
              >
                新建隧道
              </Button>
            </div>
          }
        />
      </div>
    );
  }

  const infoItems: { label: string; value: React.ReactNode; copy?: string }[] = [
    {
      label: "隧道 UUID",
      value: tunnel.uuid || "—（本地手写配置）",
      copy: tunnel.uuid,
    },
    {
      label: "配置文件",
      value: tunnel.configPath,
      copy: tunnel.configPath,
    },
    {
      label: "凭据文件",
      value: tunnel.credentialsFile ?? "未配置（依赖 cert.pem 或内联凭据）",
      copy: tunnel.credentialsFile ?? undefined,
    },
    {
      label: "日志文件",
      value: tunnel.logPath,
      copy: tunnel.logPath,
    },
    { label: "创建时间", value: formatDateTime(tunnel.createdAt) },
    { label: "最近启动", value: formatDateTime(tunnel.startedAt) },
  ];

  const routeColumns: DataTableColumn<TunnelRoute>[] = [
    {
      key: "hostname",
      header: "Hostname",
      cell: (item) => (
        <div className="flex min-w-0 flex-col gap-0.5">
          <span className="truncate font-mono text-xs text-foreground">
            {item.hostname || "catch-all（未匹配请求）"}
          </span>
          {item.path ? (
            <span className="font-mono text-2xs text-muted-foreground">
              path: {item.path}
            </span>
          ) : null}
        </div>
      ),
    },
    {
      key: "service",
      header: "Service",
      cell: (item) => (
        <span className="font-mono text-xs text-muted-foreground">
          {item.service}
        </span>
      ),
    },
    {
      key: "endpoint",
      header: "完整入口",
      cell: (item) => (
        <span className="text-xs text-muted-foreground">
          {routeEndpoint(item)}
        </span>
      ),
    },
  ];

  return (
    <div className="page-pad flex flex-col gap-4">
      <SectionHeader
        title={tunnel.name}
        subtitle={`${tunnel.managed ? "TunnelDeck 托管" : "只读默认配置"} · ${tunnel.configPath}`}
        trailing={
          <>
            <Button
              type="button"
              variant="ghost"
              onClick={() => {
                window.location.hash = hashForRoute("/tunneldeck/tunnels");
              }}
            >
              <ArrowLeft aria-hidden="true" />
              返回
            </Button>
            <Button
              type="button"
              variant="outline"
              onClick={() => {
                saveLogTunnelId(tunnel.id);
                window.location.hash = hashForRoute("/tunneldeck/logs");
              }}
            >
              <ScrollText aria-hidden="true" />
              日志
            </Button>
            <Button
              type="button"
              variant="outline"
              disabled={!tunnel.managed}
              onClick={() => {
                saveEditingTunnelId(tunnel.id);
                window.location.hash = hashForRoute("/tunneldeck/new");
              }}
            >
              编辑
            </Button>
            <Button
              type="button"
              variant={isActive(tunnel.state) ? "destructive" : "default"}
              disabled={busy}
              onClick={() => void runToggle()}
            >
              {isActive(tunnel.state) ? (
                <Square aria-hidden="true" />
              ) : (
                <Play aria-hidden="true" />
              )}
              {isActive(tunnel.state) ? "停止" : "启动"}
            </Button>
          </>
        }
      />

      {tunnel.lastError ? (
        <Alert
          variant="destructive"
          title="上次运行失败"
          description={tunnel.lastError}
          action={
            <Button
              type="button"
              size="sm"
              variant="outline"
              onClick={() => {
                saveLogTunnelId(tunnel.id);
                window.location.hash = hashForRoute("/tunneldeck/logs");
              }}
            >
              查看日志
            </Button>
          }
        />
      ) : null}

      {tunnel.managed ? null : (
        <Alert
          variant="info"
          title="只读的默认配置"
          description="它来自 ~/.cloudflared/config.yml 或外部 YAML。TunnelDeck 不会改写它的文件；如需完整管理，请新建托管隧道。"
        />
      )}

      {deck.error ? (
        <Alert
          variant="warning"
          title="后端同步失败"
          description={deck.error}
          action={
            <Button
              type="button"
              size="sm"
              variant="outline"
              onClick={() => void tunnelDeckActions.refresh()}
            >
              <RefreshCw aria-hidden="true" />
              重试
            </Button>
          }
        />
      ) : null}

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Card>
          <div className="flex flex-col gap-1 p-4">
            <span className="text-xs text-muted-foreground">运行状态</span>
            <div>{runBadge(tunnel.state)}</div>
            <span className="text-2xs text-muted-foreground">
              {isActive(tunnel.state)
                ? `已运行 ${formatUptime(tunnel.startedAt)}`
                : "进程未运行"}
            </span>
          </div>
        </Card>
        <Card>
          <div className="flex flex-col gap-1 p-4">
            <span className="text-xs text-muted-foreground">进程 PID</span>
            <span className="num text-2xl font-semibold text-foreground">
              {tunnel.pid ?? "—"}
            </span>
            <span className="text-2xs text-muted-foreground">
              cloudflared tunnel run
            </span>
          </div>
        </Card>
        <Card>
          <div className="flex flex-col gap-1 p-4">
            <span className="text-xs text-muted-foreground">远程连接</span>
            <span className="num text-2xl font-semibold text-foreground">
              {tunnel.remoteConnections}
            </span>
            <span className="text-2xs text-muted-foreground">
              已注册的边缘连接数
            </span>
          </div>
        </Card>
        <Card>
          <div className="flex flex-col gap-1 p-4">
            <span className="text-xs text-muted-foreground">开机自启</span>
            <div className="pt-1">
              <Switch
                checked={tunnel.autoStart}
                disabled={!tunnel.managed || busy}
                onCheckedChange={(checked) => {
                  void (async () => {
                    try {
                      await tunnelDeckActions.setAutoStart(tunnel.id, checked);
                      notify({
                        title: checked
                          ? "已开启开机自启"
                          : "已关闭开机自启",
                      });
                    } catch (error) {
                      notify({
                        title: "无法更新自启设置",
                        description: errorText(error),
                        destructive: true,
                      });
                    }
                  })();
                }}
                aria-label={`${tunnel.name} 开机自启`}
              />
            </div>
            <span className="text-2xs text-muted-foreground">
              {tunnel.managed ? "登录后自动启动" : "只读配置不支持"}
            </span>
          </div>
        </Card>
      </div>

      <Card>
        <CardHeader className="p-4 pb-2">
          <CardTitle className="text-sm">运行信息</CardTitle>
          <CardDescription className="text-xs">
            凭据与配置都保存在本机，不会上传到 TunnelDeck 服务。
          </CardDescription>
        </CardHeader>
        <CardContent className="p-4 pt-2">
          <dl className="flex flex-col divide-y divide-border">
            {infoItems.map((item) => (
              <div
                key={item.label}
                className="grid gap-1 py-2.5 sm:grid-cols-[120px_1fr_auto] sm:items-center"
              >
                <dt className="text-xs text-muted-foreground">{item.label}</dt>
                <dd className="min-w-0 break-all font-mono text-xs text-foreground">
                  {item.value}
                </dd>
                {item.copy ? (
                  <dd className="sm:justify-self-end">
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon"
                      className="size-7"
                      aria-label={`复制${item.label}`}
                      title={`复制${item.label}`}
                      onClick={() => void copy(item.label, item.copy ?? "")}
                    >
                      <Copy aria-hidden="true" />
                    </Button>
                  </dd>
                ) : null}
              </div>
            ))}
          </dl>
        </CardContent>
      </Card>

      <Card>
        <CardHeader className="flex-row items-start justify-between gap-3 p-4 pb-2">
          <div className="flex flex-col gap-1">
            <CardTitle className="text-sm">Ingress 规则</CardTitle>
            <CardDescription className="text-xs">
              按顺序匹配；未命中任何 hostname 的请求会落到 catch-all 的{" "}
              <span className="font-mono">http_status:404</span>。
            </CardDescription>
          </div>
          <div className="flex items-center gap-2">
            <Badge variant="outline" className="num">
              {tunnel.routes.length} 条
            </Badge>
            <Button
              type="button"
              size="sm"
              variant="outline"
              disabled={!tunnel.managed}
              onClick={() => {
                saveEditingTunnelId(tunnel.id);
                window.location.hash = hashForRoute("/tunneldeck/new");
              }}
            >
              编辑规则
            </Button>
          </div>
        </CardHeader>
        <CardContent className="p-0">
          <DataTable<TunnelRoute>
            columns={routeColumns}
            rows={tunnel.routes}
            rowKey={(item) => item.id}
            sort={null}
            onSortChange={() => undefined}
            emptyTitle="还没有 ingress 规则"
            emptyDescription="添加至少一条 hostname → service 规则，或者只保留 catch-all 404。"
            emptyAction={
              <Button
                type="button"
                size="sm"
                variant="outline"
                disabled={!tunnel.managed}
                onClick={() => {
                  saveEditingTunnelId(tunnel.id);
                  window.location.hash = hashForRoute("/tunneldeck/new");
                }}
              >
                添加规则
              </Button>
            }
            caption="Ingress 规则"
          />
        </CardContent>
      </Card>

      <div className="grid gap-4 lg:grid-cols-2">
        <Card>
          <CardHeader className="p-4 pb-2">
            <CardTitle className="text-sm">凭据来源</CardTitle>
          </CardHeader>
          <CardContent className="flex flex-col gap-3 p-4 pt-2 text-xs">
            <div className="flex items-center justify-between gap-3">
              <span className="text-muted-foreground">cloudflared</span>
              <span className="flex min-w-0 items-center gap-2">
                <span className="truncate font-mono">
                  {deck.cloudflared.path ?? "未找到"}
                </span>
                {deck.cloudflared.ready ? (
                  <Badge variant="secondary" className="shrink-0 gap-1">
                    <Check aria-hidden="true" className="size-3" />
                    可用
                  </Badge>
                ) : (
                  <Badge variant="destructive" className="shrink-0">
                    缺失
                  </Badge>
                )}
              </span>
            </div>
            <div className="flex items-center justify-between gap-3">
              <span className="text-muted-foreground">版本 / 来源</span>
              <span className="num text-foreground">
                {deck.cloudflared.version ?? "—"} ·{" "}
                {CLOUDFLARED_SOURCE_LABEL[deck.cloudflared.source]}
              </span>
            </div>
            <div className="flex items-center justify-between gap-3">
              <span className="text-muted-foreground">Cloudflare 登录</span>
              <span className="text-foreground">
                {LOGIN_LABEL[deck.cloudflared.loginState]}
              </span>
            </div>
            <div className="flex items-center justify-between gap-3">
              <span className="text-muted-foreground">cert.pem</span>
              <span className="text-foreground">
                {deck.cloudflared.certExists ? "已就绪" : "缺失（无法管理 DNS）"}
              </span>
            </div>
            <div className="flex justify-end">
              <Button
                type="button"
                size="sm"
                variant="outline"
                onClick={() => {
                  window.location.hash = hashForRoute("/tunneldeck/settings");
                }}
              >
                <Settings2 aria-hidden="true" />
                运行时设置
              </Button>
            </div>
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="flex-row items-start justify-between gap-3 p-4 pb-2">
            <div className="flex flex-col gap-1">
              <CardTitle className="text-sm">配置预览</CardTitle>
              <CardDescription className="text-xs">
                cloudflared 实际读取的 YAML（只读预览）。
              </CardDescription>
            </div>
            <Button
              type="button"
              size="sm"
              variant="outline"
              onClick={() =>
                void copy("配置 YAML", renderTunnelYaml(tunnel))
              }
            >
              <Copy aria-hidden="true" />
              复制
            </Button>
          </CardHeader>
          <CardContent className="p-4 pt-2">
            <pre className="max-h-56 overflow-auto whitespace-pre-wrap break-all rounded-md bg-muted/50 p-3 font-mono text-2xs leading-relaxed text-foreground">
              {renderTunnelYaml(tunnel)}
            </pre>
          </CardContent>
        </Card>
      </div>

      <Card className="border border-destructive/35">
        <CardContent className="flex flex-col gap-3 p-4">
          <div className="flex items-start gap-3">
            <span className="mt-0.5 text-destructive">
              <TriangleAlert aria-hidden="true" className="size-4" />
            </span>
            <div className="flex min-w-0 flex-1 flex-col gap-0.5">
              <span className="text-sm font-medium text-foreground">
                危险操作
              </span>
              <span className="text-xs text-muted-foreground">
                {tunnel.managed
                  ? "删除会移除本地 YAML、凭据引用与日志；正在运行的进程会先停止。"
                  : "默认配置是只读的，无法从 TunnelDeck 删除。"}
              </span>
            </div>
            {confirmingDelete ? null : (
              <Button
                type="button"
                variant="destructive"
                size="sm"
                disabled={!tunnel.managed || busy}
                onClick={() => setConfirmingDelete(true)}
              >
                <Trash2 aria-hidden="true" />
                删除隧道
              </Button>
            )}
          </div>
          {confirmingDelete ? (
            <div className="flex flex-col gap-3 rounded-lg border border-destructive/35 p-3">
              <span className="text-sm font-medium text-foreground">
                确认删除 {tunnel.name}？
              </span>
              <label className="flex items-center gap-2 text-sm text-foreground">
                <Checkbox
                  checked={removeRemote}
                  onCheckedChange={(checked) => setRemoveRemote(checked === true)}
                />
                同时删除 Cloudflare 侧隧道（需要 cert.pem 与网络）
              </label>
              <div className="flex justify-end gap-2">
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  disabled={deleting}
                  onClick={() => setConfirmingDelete(false)}
                >
                  取消
                </Button>
                <Button
                  type="button"
                  size="sm"
                  variant="destructive"
                  disabled={deleting}
                  onClick={() => void deleteTunnel()}
                >
                  {deleting ? "删除中…" : "确认删除"}
                </Button>
              </div>
            </div>
          ) : null}
        </CardContent>
      </Card>
    </div>
  );
}
