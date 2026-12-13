import * as React from "react";
import {
  ArrowLeft,
  Check,
  Copy,
  Download,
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
import { Field } from "@/components/form/field";
import { ValidatedInput } from "@/components/form/validated-input";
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
  routeEndpoint,
} from "@/apps/tunneldeck/format";
import {
  loadActiveTunnelId,
  saveActiveTunnelId,
  saveEditingTunnelId,
  saveLogTunnelId,
} from "@/apps/tunneldeck/persistence";
import { tunnelDeckActions, useTunnelDeck } from "@/apps/tunneldeck/store";
import { ConfirmStopDialog } from "@/apps/tunneldeck/confirm-stop-dialog";
import {
  chooseExportTarget,
  downloadText,
  yamlFileName,
} from "@/apps/tunneldeck/config-export";
import { RouteProbe } from "@/apps/tunneldeck/route-probe";
import {
  CLOUDFLARED_SOURCE_LABEL,
  RUN_STATE_LABEL,
  type ConfigYaml,
  type TunnelRoute,
  type TunnelRunState,
} from "@/apps/tunneldeck/types";
import { validateCatchAll } from "@/apps/tunneldeck/validation";

function errorText(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/** Rust `read_config_yaml` 在文件不存在时返回的错误前缀。 */
const MISSING_CONFIG_PREFIX = "配置文件缺失：";

/**
 * 把后端错误拆成「标题 + 描述」。
 *
 * `配置文件缺失：<path>` 单独成一种标题，避免原来 toast / 预览卡里
 * 「读取配置失败」+「配置文件缺失：…」两行重复说同一件事。
 */
function configFailure(message: string): {
  title: string;
  description: string;
} {
  if (message.startsWith(MISSING_CONFIG_PREFIX)) {
    return {
      title: "配置文件缺失",
      description:
        message.slice(MISSING_CONFIG_PREFIX.length).trim() || "配置文件不存在",
    };
  }
  return { title: "读取配置失败", description: message };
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
  group: "主导航",
  app: "tunneldeck",
  parent: "/tunneldeck/tunnels",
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
  const [confirmingStop, setConfirmingStop] = React.useState(false);
  const [removeRemote, setRemoveRemote] = React.useState(false);
  const [deleting, setDeleting] = React.useState(false);
  const [editingCatchAll, setEditingCatchAll] = React.useState(false);
  const [catchAllDraft, setCatchAllDraft] = React.useState("");
  const [savingCatchAll, setSavingCatchAll] = React.useState(false);
  /** configPath 的 YAML 原文（复制/导出都用它，而不是前端渲染的近似值）。 */
  const [configYaml, setConfigYaml] = React.useState<ConfigYaml | null>(null);
  const [configError, setConfigError] = React.useState<string | null>(null);
  const [loadingConfig, setLoadingConfig] = React.useState(false);
  const [copyingYaml, setCopyingYaml] = React.useState(false);
  const [exportingYaml, setExportingYaml] = React.useState(false);

  const tunnel = deck.tunnels.find((item) => item.id === tunnelId) ?? null;
  const busy = tunnel ? deck.busyIds.includes(tunnel.id) : false;
  const catchAll = tunnel?.catchAll?.trim() || "http_status:404";
  const catchAllError = validateCatchAll(catchAllDraft);
  const credentialsMissing = tunnel?.credentialsExists === false;
  /** 引用模式（managed=false）：YAML 由外部持有，TunnelDeck 只读展示，不代管进程。 */
  const referenceConfig = tunnel ? !tunnel.managed : false;
  const configFailureInfo = configError ? configFailure(configError) : null;

  React.useEffect(() => {
    setEditingCatchAll(false);
    setCatchAllDraft(tunnel?.catchAll ?? "");
  }, [tunnel?.id, tunnel?.catchAll]);

  // 配置原文按 configPath 变化重新读取：换隧道或 YAML 被外部改写后刷新预览。
  const configKey = tunnel ? `${tunnel.id}:${tunnel.configPath}` : "";
  React.useEffect(() => {
    if (!configKey) return;
    void reloadConfigYaml();
  }, [configKey]);

  async function saveCatchAll(): Promise<void> {
    if (!tunnel || catchAllError) return;
    setSavingCatchAll(true);
    try {
      await tunnelDeckActions.update(tunnel.id, {
        name: tunnel.name,
        routes: tunnel.routes.map((item) => ({ ...item })),
        autoDns: false,
        autoStart: tunnel.autoStart,
        catchAll: catchAllDraft.trim() || undefined,
      });
      setEditingCatchAll(false);
      notify({ title: "已更新兜底规则" });
    } catch (error) {
      notify({
        title: "兜底规则保存失败",
        description: errorText(error),
        destructive: true,
      });
    } finally {
      setSavingCatchAll(false);
    }
  }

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

  /** 重新读取 configPath 原文；失败时把错误留在预览卡里而不是清空面板。 */
  async function reloadConfigYaml(): Promise<void> {
    if (!tunnel) return;
    setLoadingConfig(true);
    try {
      const next = await tunnelDeckActions.readConfigYaml(tunnel.id);
      setConfigYaml(next);
      setConfigError(null);
    } catch (error) {
      setConfigYaml(null);
      setConfigError(errorText(error));
    } finally {
      setLoadingConfig(false);
    }
  }

  /** 复制/导出前的统一读取入口：汇报错误并返回 null。 */
  async function readConfig(action: string): Promise<ConfigYaml | null> {
    if (!tunnel) return null;
    try {
      const next = await tunnelDeckActions.readConfigYaml(tunnel.id);
      setConfigYaml(next);
      setConfigError(null);
      return next;
    } catch (error) {
      const message = errorText(error);
      const failure = configFailure(message);
      setConfigError(message);
      notify({
        // 缺文件只说「配置文件缺失 + 路径」，其余错误保留动作前缀。
        title: message.startsWith(MISSING_CONFIG_PREFIX)
          ? failure.title
          : `${action}失败`,
        description: failure.description,
        destructive: true,
      });
      return null;
    }
  }

  async function copyYaml(): Promise<void> {
    if (!tunnel) return;
    setCopyingYaml(true);
    try {
      const config = await readConfig("读取配置");
      if (!config) return;
      await copyText(config.content);
      notify({ title: `已复制 YAML（${config.lines} 行）` });
    } catch (error) {
      notify({
        title: "复制 YAML 失败",
        description: errorText(error),
        destructive: true,
      });
    } finally {
      setCopyingYaml(false);
    }
  }

  async function exportYaml(): Promise<void> {
    if (!tunnel) return;
    setExportingYaml(true);
    try {
      const config = await readConfig("读取配置");
      if (!config) return;
      const target = await chooseExportTarget();
      if (target.kind === "cancelled") {
        notify({ title: "已取消导出" });
        return;
      }
      // 浏览器预览没有原生目录选择器：退化成下载，避免写出「假路径」。
      if (target.kind === "download") {
        downloadText(yamlFileName(tunnel.name), config.content);
        notify({ title: `已下载 YAML（${config.lines} 行）` });
        return;
      }
      const result = await tunnelDeckActions.exportConfig(
        tunnel.id,
        target.dir,
        config.content,
        // 文件名用本地时区（yyyyMMdd-HHmm），避免 UTC 跨日写出「昨天」的文件。
        yamlFileName(tunnel.name),
      );
      setConfigYaml(result);
      notify({
        title: `已导出 YAML（${result.lines} 行）`,
        description: result.exportedPath ?? undefined,
      });
    } catch (error) {
      notify({
        title: "导出 YAML 失败",
        description: errorText(error),
        destructive: true,
      });
    } finally {
      setExportingYaml(false);
    }
  }

  async function runToggle(): Promise<void> {
    if (!tunnel) return;
    // confirm_before_stop=true 时停止先弹「停止隧道？」，启动照旧直接执行。
    if (isActive(tunnel.state) && deck.settings.confirmBeforeStop) {
      setConfirmingStop(true);
      return;
    }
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

  async function stopTunnel(): Promise<void> {
    if (!tunnel) return;
    try {
      await tunnelDeckActions.stop(tunnel.id);
      notify({ title: `已请求停止 ${tunnel.name}` });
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
    ...(tunnel.importedFrom
      ? [
          {
            label: "导入来源",
            value: (
              <span>
                {tunnel.importedFrom}
                {tunnel.importedAt ? (
                  <span className="ml-2 text-muted-foreground">
                    · {formatDateTime(tunnel.importedAt)}
                  </span>
                ) : null}
                {tunnel.importFingerprint ? (
                  <span className="ml-2 font-mono text-2xs text-muted-foreground">
                    {tunnel.importFingerprint}
                  </span>
                ) : null}
              </span>
            ),
            copy: tunnel.importedFrom,
          },
        ]
      : []),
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
    {
      key: "probe",
      header: "连通性",
      width: 200,
      cell: (item) => <RouteProbe service={item.service} />,
    },
  ];

  return (
    <div className="page-pad flex flex-col gap-4">
      <SectionHeader
        title={tunnel.name}
        subtitle={`${tunnel.managed ? "TunnelDeck 托管" : tunnel.importedFrom ? "引用导入 · 外部 YAML" : "只读默认配置"} · ${tunnel.configPath}`}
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
              disabled={copyingYaml}
              title={`复制 ${tunnel.configPath} 的原文`}
              onClick={() => void copyYaml()}
            >
              {copyingYaml ? (
                <RefreshCw aria-hidden="true" className="animate-spin" />
              ) : (
                <Copy aria-hidden="true" />
              )}
              复制 YAML
            </Button>
            <Button
              type="button"
              variant="outline"
              disabled={exportingYaml}
              title="把 configPath 的 YAML 原文导出到指定目录"
              onClick={() => void exportYaml()}
            >
              {exportingYaml ? (
                <RefreshCw aria-hidden="true" className="animate-spin" />
              ) : (
                <Download aria-hidden="true" />
              )}
              导出 YAML…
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
              disabled={
                busy ||
                (!isActive(tunnel.state) &&
                  (credentialsMissing || referenceConfig))
              }
              title={
                isActive(tunnel.state)
                  ? "停止隧道"
                  : referenceConfig
                    ? "引用模式只读：cloudflared 进程由外部管理，请在原 YAML 侧启动"
                    : credentialsMissing
                      ? "凭据文件不存在，无法启动"
                      : undefined
              }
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
          title={
            tunnel.importedFrom ? "引用模式导入的配置" : "只读的默认配置"
          }
          description={
            tunnel.importedFrom
              ? `配置仍由 ${tunnel.importedFrom} 持有：TunnelDeck 只读取它、不代管进程（启动按钮已禁用，请直接运行原 YAML）；改名/改规则请直接编辑原文件；从列表删除只会移除这条记录，原文件与凭据不受影响。`
              : "它来自 ~/.cloudflared/config.yml 或外部 YAML。TunnelDeck 不会改写它的文件，也不会代管 cloudflared 进程；如需完整管理，请新建托管隧道。"
          }
        />
      )}

      {credentialsMissing ? (
        <Alert
          variant="warning"
          title="缺少隧道凭据"
          description={`未在 ${tunnel.credentialsFile ?? "(未登记路径)"} 找到凭据 JSON；启动会被拒绝。请把导出的 <uuid>.json 放回该路径，或删除后重新导入。`}
        />
      ) : null}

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
              <span className="font-mono">{catchAll}</span>。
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
          <div className="flex flex-wrap items-center gap-3 border-t border-border p-3">
            <Badge variant="outline" className="shrink-0">
              兜底规则
            </Badge>
            {editingCatchAll ? (
              <>
                <Field
                  label="兜底 service"
                  hint="兜底规则匹配所有未命中的请求；留空表示 http_status:404"
                  error={catchAllError}
                  className="min-w-56 flex-1"
                >
                  <ValidatedInput
                    value={catchAllDraft}
                    placeholder="http_status:404"
                    autoComplete="off"
                    autoFocus
                    onChange={(event) => setCatchAllDraft(event.target.value)}
                    onKeyDown={(event) => {
                      if (event.key === "Enter") {
                        event.preventDefault();
                        void saveCatchAll();
                      }
                      if (event.key === "Escape") setEditingCatchAll(false);
                    }}
                  />
                </Field>
                <div className="flex items-center gap-2 self-start pt-1">
                  <Button
                    type="button"
                    size="sm"
                    disabled={savingCatchAll || Boolean(catchAllError)}
                    onClick={() => void saveCatchAll()}
                  >
                    <Check aria-hidden="true" />
                    {savingCatchAll ? "保存中…" : "保存"}
                  </Button>
                  <Button
                    type="button"
                    size="sm"
                    variant="ghost"
                    disabled={savingCatchAll}
                    onClick={() => {
                      setCatchAllDraft(tunnel.catchAll ?? "");
                      setEditingCatchAll(false);
                    }}
                  >
                    取消
                  </Button>
                </div>
              </>
            ) : (
              <>
                <span className="min-w-0 flex-1 break-all font-mono text-xs text-foreground">
                  {catchAll}
                </span>
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  disabled={!tunnel.managed || busy}
                  title={
                    tunnel.managed
                      ? "修改兜底 service"
                      : "只读配置无法修改，请编辑原 YAML"
                  }
                  onClick={() => {
                    setCatchAllDraft(tunnel.catchAll ?? "");
                    setEditingCatchAll(true);
                  }}
                >
                  修改兜底
                </Button>
              </>
            )}
          </div>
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
              <CardDescription className="break-all text-xs">
                cloudflared 实际读取的 YAML 原文：{tunnel.configPath}
              </CardDescription>
            </div>
            <div className="flex shrink-0 items-center gap-1">
              <Button
                type="button"
                size="sm"
                variant="ghost"
                disabled={loadingConfig}
                aria-label="重新读取配置文件"
                title="重新读取 configPath"
                onClick={() => void reloadConfigYaml()}
              >
                <RefreshCw
                  aria-hidden="true"
                  className={loadingConfig ? "animate-spin" : undefined}
                />
                刷新
              </Button>
              <Button
                type="button"
                size="sm"
                variant="outline"
                disabled={copyingYaml}
                onClick={() => void copyYaml()}
              >
                <Copy aria-hidden="true" />
                复制 YAML
              </Button>
            </div>
          </CardHeader>
          <CardContent className="p-4 pt-2">
            {configError && configFailureInfo ? (
              <Alert
                variant="destructive"
                title={configFailureInfo.title}
                description={configFailureInfo.description}
              />
            ) : loadingConfig && !configYaml ? (
              <p className="text-xs text-muted-foreground">读取配置文件…</p>
            ) : (
              <>
                <pre className="max-h-56 overflow-auto whitespace-pre-wrap break-all rounded-md bg-muted/50 p-3 font-mono text-2xs leading-relaxed text-foreground">
                  {configYaml?.content ?? ""}
                </pre>
                <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-2xs text-muted-foreground">
                  <span className="num">{configYaml?.lines ?? 0} 行</span>
                  <span className="break-all font-mono">
                    {configYaml?.path ?? tunnel.configPath}
                  </span>
                  {configYaml?.exportedPath ? (
                    <span className="break-all font-mono">
                      最近导出 {configYaml.exportedPath}
                    </span>
                  ) : null}
                </div>
              </>
            )}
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
                  ? "删除会移除本地 YAML 与日志；正在运行的进程会先停止。"
                  : tunnel.importedFrom
                    ? "该隧道引用外部 YAML，只读；删除条目不会改动原文件。"
                    : "默认配置是只读的，无法从 TunnelDeck 删除。"}
              </span>
            </div>
            {confirmingDelete ? null : (
              <Button
                type="button"
                variant="destructive"
                size="sm"
                disabled={(!tunnel.managed && !tunnel.importedFrom) || busy}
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
              {tunnel.managed ? (
                <label className="flex items-center gap-2 text-sm text-foreground">
                  <Checkbox
                    checked={removeRemote}
                    onCheckedChange={(checked) => setRemoveRemote(checked === true)}
                  />
                  同时删除 Cloudflare 侧隧道（需要 cert.pem 与网络）
                </label>
              ) : null}
              {removeRemote ? (
                <span className="text-xs text-destructive">
                  该能力尚未实现：勾选后本次删除会被拒绝，请取消勾选仅删除本地配置。
                </span>
              ) : null}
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

      <ConfirmStopDialog
        open={confirmingStop}
        names={[tunnel.name]}
        onCancel={() => setConfirmingStop(false)}
        onConfirm={() => {
          setConfirmingStop(false);
          void stopTunnel();
        }}
      />
    </div>
  );
}


