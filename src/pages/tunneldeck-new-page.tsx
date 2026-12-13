import * as React from "react";
import {
  ArrowLeft,
  ArrowRight,
  Check,
  Plus,
  Save,
  Trash2,
} from "lucide-react";

import { SectionHeader } from "@/components/section-header";
import { useOverlayDirty } from "@/components/page-overlay";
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
import { Field } from "@/components/form/field";
import { ValidatedInput } from "@/components/form/validated-input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Stepper } from "@/components/ui/stepper";
import { Switch } from "@/components/ui/switch";
import { hashForRoute } from "@/lib/navigation";
import { notify } from "@/lib/notify";

import { renderTunnelYaml } from "@/apps/tunneldeck/format";
import { newId } from "@/apps/tunneldeck/ids";
import {
  loadEditingTunnelId,
  saveActiveTunnelId,
  saveEditingTunnelId,
} from "@/apps/tunneldeck/persistence";
import { tunnelDeckActions, useTunnelDeck } from "@/apps/tunneldeck/store";
import {
  SERVICE_PRESETS,
  type TunnelInfo,
  type TunnelRoute,
} from "@/apps/tunneldeck/types";
import {
  validateCatchAll,
  validateCredentialsFile,
  validateHostname,
  validateRoutePath,
  validateRoutes,
  validateService,
  validateTunnelName,
  validateTunnelUuid,
} from "@/apps/tunneldeck/validation";

const STEPS = [
  { title: "基本信息", description: "名称与存储位置" },
  { title: "Ingress 规则", description: "域名 → 本地服务" },
  { title: "运行选项", description: "自启与依赖检查" },
  { title: "确认", description: "预览 YAML 并保存" },
] as const;

const CLOUDFLARED_HINT =
  "TunnelDeck 会用本机的 cloudflared 进程运行隧道；路径在设置页配置。";

function errorText(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function blankRoute(): TunnelRoute {
  return {
    id: newId("route"),
    hostname: "",
    service: SERVICE_PRESETS[0].value,
    path: "",
  };
}

function normalizeRoute(route: TunnelRoute): TunnelRoute {
  const path = route.path?.trim() ?? "";
  return {
    id: route.id,
    hostname: route.hostname.trim().toLowerCase(),
    service: route.service.trim(),
    ...(path ? { path } : {}),
  };
}

export const route = {
  path: "/tunneldeck/new",
  title: "新建隧道",
  icon: "ClipboardList",
  group: "主导航",
  app: "tunneldeck",
  parent: "/tunneldeck/tunnels",
  order: 12,
  desc: "分步创建或编辑 Cloudflare Tunnel：基本信息、ingress 规则、运行选项与 YAML 预览。",
  status: "keep",
  edition: "suite",
} as const;

export const title = route.title;
export const group = route.group;
export const icon = route.icon;

export default function TunnelDeckWizardPage() {
  const deck = useTunnelDeck();
  const [editingId] = React.useState(() => loadEditingTunnelId());
  const editingTunnel = editingId
    ? (deck.tunnels.find((tunnel) => tunnel.id === editingId) ?? null)
    : null;

  const [step, setStep] = React.useState(0);
  const [name, setName] = React.useState(editingTunnel?.name ?? "");
  const [routes, setRoutes] = React.useState<TunnelRoute[]>(() =>
    editingTunnel
      ? editingTunnel.routes.map((route) => ({ ...route }))
      : [blankRoute()],
  );
  const [autoStart, setAutoStart] = React.useState(
    editingTunnel?.autoStart ?? true,
  );
  const [autoDns, setAutoDns] = React.useState(true);
  const [uuid, setUuid] = React.useState(editingTunnel?.uuid ?? "");
  const [credentialsFile, setCredentialsFile] = React.useState(
    editingTunnel?.credentialsFile ?? "",
  );
  const [catchAll, setCatchAll] = React.useState(
    editingTunnel?.catchAll ?? "",
  );
  const [touched, setTouched] = React.useState<ReadonlySet<string>>(
    () => new Set<string>(),
  );
  const [showAll, setShowAll] = React.useState(false);
  const [submitting, setSubmitting] = React.useState(false);
  const [submitError, setSubmitError] = React.useState<string | null>(null);

  // 深链接/刷新时首帧拿不到隧道：加载完成后补一次表单初值（只补一次）。
  const hydratedRef = React.useRef(false);
  React.useEffect(() => {
    if (hydratedRef.current || !editingTunnel) return;
    hydratedRef.current = true;
    setName(editingTunnel.name);
    setRoutes(editingTunnel.routes.map((item) => ({ ...item })));
    setAutoStart(editingTunnel.autoStart);
    setUuid(editingTunnel.uuid ?? "");
    setCredentialsFile(editingTunnel.credentialsFile ?? "");
    setCatchAll(editingTunnel.catchAll ?? "");
  }, [editingTunnel]);

  // 浮层守门：表单有未保存的改动时，点灰区/Esc 先确认（新建与编辑隧道都适用）。
  const dirtyDraft = React.useMemo(() => {
    if (submitting) return false;
    const key = (item: TunnelRoute) =>
      `${item.hostname.trim().toLowerCase()}|${item.service.trim()}|${(item.path ?? "").trim()}`;
    if (!editingTunnel) {
      return (
        name.trim() !== "" ||
        routes.length > 1 ||
        routes.some(
          (item) => item.hostname.trim() !== "" || (item.path ?? "").trim() !== "",
        ) ||
        uuid.trim() !== "" ||
        credentialsFile.trim() !== "" ||
        catchAll.trim() !== "" ||
        touched.size > 0
      );
    }
    return (
      name.trim() !== editingTunnel.name.trim() ||
      routes.map(key).join("~") !== editingTunnel.routes.map(key).join("~") ||
      uuid.trim() !== (editingTunnel.uuid ?? "").trim() ||
      credentialsFile.trim() !== (editingTunnel.credentialsFile ?? "").trim() ||
      catchAll.trim() !== (editingTunnel.catchAll ?? "").trim() ||
      autoStart !== editingTunnel.autoStart
    );
  }, [
    autoStart,
    catchAll,
    credentialsFile,
    editingTunnel,
    name,
    routes,
    submitting,
    touched,
    uuid,
  ]);
  useOverlayDirty(dirtyDraft);

  const editing = editingTunnel !== null;
  const nameError = validateTunnelName(name);
  const uuidError = validateTunnelUuid(uuid);
  const credentialsError = validateCredentialsFile(credentialsFile);
  const catchAllError = validateCatchAll(catchAll);
  const routesError = validateRoutes(routes, {
    allowEmpty: Boolean(catchAll.trim()),
  });
  const dnsAvailable =
    deck.cloudflared.certExists &&
    deck.cloudflared.loginState === "logged-in";

  function markTouched(key: string): void {
    setTouched((current) => {
      if (current.has(key)) return current;
      const next = new Set(current);
      next.add(key);
      return next;
    });
  }

  function patchRoute(id: string, patch: Partial<TunnelRoute>): void {
    setRoutes((current) =>
      current.map((item) => (item.id === id ? { ...item, ...patch } : item)),
    );
  }

  function fieldError(
    key: string,
    validator: () => string | null,
  ): string | null {
    return showAll || touched.has(key) ? validator() : null;
  }

  function goNext(): void {
    setShowAll(true);
    if (step === 0 && (nameError || uuidError || credentialsError)) return;
    if (step === 1 && (routesError || catchAllError)) return;
    setStep((current) => Math.min(STEPS.length - 1, current + 1));
  }

  function goBack(): void {
    setSubmitError(null);
    setStep((current) => Math.max(0, current - 1));
  }

  function cancel(): void {
    saveEditingTunnelId(null);
    window.location.hash = hashForRoute(
      editing ? "/tunneldeck/tunnel" : "/tunneldeck/tunnels",
    );
  }

  async function submit(): Promise<void> {
    setShowAll(true);
    setSubmitError(null);
    if (nameError) {
      setStep(0);
      return;
    }
    if (uuidError || credentialsError) {
      setStep(0);
      return;
    }
    if (routesError || catchAllError) {
      setStep(1);
      return;
    }
    const normalized = routes.map(normalizeRoute);
    setSubmitting(true);
    try {
      if (editingTunnel) {
        const updated = await tunnelDeckActions.update(editingTunnel.id, {
          name: editingTunnel.name,
          routes: normalized,
          autoDns: false,
          autoStart,
          catchAll: catchAll.trim() || undefined,
        });
        saveActiveTunnelId(updated.id);
        saveEditingTunnelId(null);
        notify({ title: `已保存 ${updated.name}` });
        window.location.hash = hashForRoute("/tunneldeck/tunnel");
      } else {
        const created = await tunnelDeckActions.create({
          name: name.trim(),
          routes: normalized,
          autoDns: autoDns && dnsAvailable,
          autoStart,
          uuid: uuid.trim() || undefined,
          credentialsFile: credentialsFile.trim() || undefined,
          catchAll: catchAll.trim() || undefined,
        });
        saveActiveTunnelId(created.id);
        saveEditingTunnelId(null);
        notify({ title: `已创建 ${created.name}` });
        window.location.hash = hashForRoute("/tunneldeck/tunnel");
      }
    } catch (error) {
      setSubmitError(errorText(error));
    } finally {
      setSubmitting(false);
    }
  }

  if (editingId && !editingTunnel && deck.status === "ready") {
    return (
      <div className="page-pad flex flex-col gap-4">
        <SectionHeader title="编辑隧道" subtitle="目标隧道已经不存在。" />
        <Empty
          title="找不到要编辑的隧道"
          description="它可能已被删除，或来自另一个本地配置文件。"
          action={
            <Button
              type="button"
              onClick={() => {
                saveEditingTunnelId(null);
                window.location.hash = hashForRoute("/tunneldeck/tunnels");
              }}
            >
              返回隧道列表
            </Button>
          }
        />
      </div>
    );
  }

  const previewRoutes = routes.map(normalizeRoute);
  const now = new Date().toISOString();
  const draftPreview: TunnelInfo = {
    id: editingTunnel?.id ?? "draft",
    name: name.trim() || "未命名隧道",
    uuid: uuid.trim() || editingTunnel?.uuid || "",
    managed: true,
    configPath:
      editingTunnel?.configPath ??
      `%APPDATA%\\TunnelDeck\\configs\\${name.trim() || "tunnel"}.yml`,
    credentialsFile:
      credentialsFile.trim() || editingTunnel?.credentialsFile || null,
    catchAll: catchAll.trim() || null,
    routes: previewRoutes,
    autoStart,
    startedAt: null,
    lastError: null,
    pid: null,
    remoteConnections: 0,
    state: "stopped",
    createdAt: now,
    logPath: editingTunnel?.logPath ?? "%APPDATA%\\TunnelDeck\\logs\\tunnel.log",
  };

  return (
    <div className="page-pad flex flex-col gap-4">
      <SectionHeader
        title={editing ? `编辑：${editingTunnel.name}` : "新建隧道"}
        subtitle="所有配置只写本机；向导不会上传凭据。"
        trailing={
          <Button type="button" variant="ghost" onClick={cancel}>
            <ArrowLeft aria-hidden="true" />
            取消
          </Button>
        }
      />

      <Card>
        <CardContent className="p-4">
          <Stepper
            steps={STEPS}
            current={step}
            onStepClick={(index) => {
              if (index < step) setStep(index);
            }}
            aria-label="新建隧道步骤"
          />
        </CardContent>
      </Card>

      {step === 0 ? (
        <Card>
          <CardHeader className="p-4 pb-2">
            <CardTitle className="text-sm">隧道基本信息</CardTitle>
            <CardDescription className="text-xs">
              {editing
                ? "名称在创建后固定；UUID 与凭据不会被向导改写。"
                : "名称用于本机文件名与列表展示，2–40 个字符。"}
            </CardDescription>
          </CardHeader>
          <CardContent className="flex flex-col gap-4 p-4 pt-2">
            <Field
              label="隧道名称"
              required
              hint={
                editing
                  ? "编辑模式下名称只读。"
                  : "例如 home-lab、media-stack，不要包含 \\ / : * ? \" < > |"
              }
              error={fieldError("name", () => nameError)}
              className="max-w-md"
            >
              <ValidatedInput
                value={name}
                disabled={editing}
                placeholder="home-lab"
                autoComplete="off"
                onChange={(event) => setName(event.target.value)}
                onBlur={() => markTouched("name")}
              />
            </Field>
            {editing ? (
              <Alert
                variant="info"
                title="编辑模式"
                description={`将改写 ${editingTunnel.configPath}；正在运行的隧道会自动重启以加载新规则。`}
              />
            ) : (
              <>
                <div className="grid max-w-2xl gap-4 md:grid-cols-2">
                  <Field
                    label="隧道 UUID"
                    hint="留空则本地生成；已有隧道请粘贴 Cloudflare 侧 uuid"
                    error={fieldError("uuid", () => uuidError)}
                  >
                    <ValidatedInput
                      value={uuid}
                      placeholder="0f3f8e7a-2c4d-4f61-9a3b-7d51c2e8b904"
                      autoComplete="off"
                      spellCheck={false}
                      onChange={(event) => setUuid(event.target.value)}
                      onBlur={() => markTouched("uuid")}
                    />
                  </Field>
                  <Field
                    label="凭据文件"
                    hint={"留空用 %USERPROFILE%\\.cloudflared\\<uuid>.json"}
                    error={fieldError("credentials", () => credentialsError)}
                  >
                    <ValidatedInput
                      value={credentialsFile}
                      placeholder={"%USERPROFILE%\\.cloudflared\\<uuid>.json"}
                      autoComplete="off"
                      spellCheck={false}
                      onChange={(event) =>
                        setCredentialsFile(event.target.value)
                      }
                      onBlur={() => markTouched("credentials")}
                    />
                  </Field>
                </div>
                <Alert
                  variant="info"
                  title="本地优先"
                  description={
                    "YAML、凭据与日志保存在 %APPDATA%\\TunnelDeck；删除隧道会清理托管配置与日志。凭据 JSON 需要你自己用 cloudflared 创建或导出。"
                  }
                />
              </>
            )}
          </CardContent>
        </Card>
      ) : null}

      {step === 1 ? (
        <Card>
          <CardHeader className="flex-row items-start justify-between gap-3 p-4 pb-2">
            <div className="flex flex-col gap-1">
              <CardTitle className="text-sm">Ingress 规则</CardTitle>
              <CardDescription className="text-xs">
                按顺序匹配 hostname；未命中的请求由下方的兜底 service
                处理（默认 404）。可选路径前缀用于同一域名下的不同服务。
              </CardDescription>
            </div>
            <Button
              type="button"
              size="sm"
              variant="outline"
              onClick={() =>
                setRoutes((current) => [...current, blankRoute()])
              }
            >
              <Plus aria-hidden="true" />
              添加规则
            </Button>
          </CardHeader>
          <CardContent className="flex flex-col gap-3 p-4 pt-2">
            {showAll && routesError ? (
              <Alert variant="destructive" title="规则还不完整" description={routesError} />
            ) : null}

            <div className="hidden gap-3 px-1 text-2xs text-muted-foreground md:grid md:grid-cols-[1.1fr_1.2fr_0.7fr_auto]">
              <span>Hostname（不带协议）</span>
              <span>Service</span>
              <span>Path（可选）</span>
              <span className="w-9" />
            </div>

            {routes.map((item, index) => {
              const hostnameKey = `hostname:${item.id}`;
              const serviceKey = `service:${item.id}`;
              const pathKey = `path:${item.id}`;
              return (
                <div
                  key={item.id}
                  className="grid gap-3 rounded-lg border border-border p-3 md:grid-cols-[1.1fr_1.2fr_0.7fr_auto]"
                >
                  <Field
                    label={`Hostname ${index + 1}`}
                    className="md:[&>label]:sr-only"
                    error={fieldError(hostnameKey, () =>
                      validateHostname(item.hostname),
                    )}
                  >
                    <ValidatedInput
                      value={item.hostname}
                      placeholder="app.example.com"
                      autoComplete="off"
                      onChange={(event) =>
                        patchRoute(item.id, { hostname: event.target.value })
                      }
                      onBlur={() => markTouched(hostnameKey)}
                    />
                  </Field>
                  <Field
                    label={`Service ${index + 1}`}
                    className="md:[&>label]:sr-only"
                    error={fieldError(serviceKey, () =>
                      validateService(item.service),
                    )}
                  >
                    <ValidatedInput
                      value={item.service}
                      placeholder="http://localhost:3000"
                      autoComplete="off"
                      onChange={(event) =>
                        patchRoute(item.id, { service: event.target.value })
                      }
                      onBlur={() => markTouched(serviceKey)}
                    />
                  </Field>
                  <Field
                    label={`Path ${index + 1}`}
                    className="md:[&>label]:sr-only"
                    error={fieldError(pathKey, () =>
                      validateRoutePath(item.path ?? ""),
                    )}
                  >
                    <ValidatedInput
                      value={item.path ?? ""}
                      placeholder="/api"
                      autoComplete="off"
                      onChange={(event) =>
                        patchRoute(item.id, {
                          path: event.target.value,
                        })
                      }
                      onBlur={() => markTouched(pathKey)}
                    />
                  </Field>
                  <div className="flex items-end gap-2">
                    <Select
                      value={undefined}
                      onValueChange={(value) =>
                        patchRoute(item.id, { service: value })
                      }
                    >
                      <SelectTrigger
                        className="h-8 w-9 px-0"
                        aria-label="套用服务模板"
                        title="套用服务模板"
                      >
                        <SelectValue placeholder="⋯" />
                      </SelectTrigger>
                      <SelectContent align="end">
                        {SERVICE_PRESETS.map((preset) => (
                          <SelectItem key={preset.value} value={preset.value}>
                            {preset.label}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon"
                      className="size-8 shrink-0"
                      aria-label={`删除第 ${index + 1} 条规则`}
                      disabled={routes.length === 1}
                      onClick={() =>
                        setRoutes((current) =>
                          current.filter((route) => route.id !== item.id),
                        )
                      }
                    >
                      <Trash2 aria-hidden="true" />
                    </Button>
                  </div>
                </div>
              );
            })}

            <Field
              label="兜底 service"
              hint="未命中任何 hostname 的请求走这里；留空表示 http_status:404"
              error={showAll ? catchAllError : null}
              className="max-w-md"
            >
              <ValidatedInput
                value={catchAll}
                placeholder="http_status:404"
                autoComplete="off"
                spellCheck={false}
                onChange={(event) => setCatchAll(event.target.value)}
              />
            </Field>

            {editing ? null : (
              <label className="flex items-start gap-2 rounded-lg border border-border p-3 text-sm text-foreground">
                <Checkbox
                  className="mt-0.5"
                  checked={autoDns && dnsAvailable}
                  disabled={!dnsAvailable}
                  onCheckedChange={(checked) => setAutoDns(checked === true)}
                />
                <span className="flex flex-col gap-0.5">
                  <span>创建后自动写入 DNS CNAME</span>
                  <span className="text-xs text-muted-foreground">
                    {dnsAvailable
                      ? "使用本机 cert.pem 调用 Cloudflare API；失败不会阻止隧道创建。"
                      : "需要先登录 Cloudflare 并准备 cert.pem，可在设置页完成。"}
                  </span>
                </span>
              </label>
            )}
          </CardContent>
        </Card>
      ) : null}

      {step === 2 ? (
        <div className="flex flex-col gap-4">
          <Card>
            <CardHeader className="p-4 pb-2">
              <CardTitle className="text-sm">运行选项</CardTitle>
              <CardDescription className="text-xs">
                这些选项只影响本机；登录后的自动重连在设置页统一控制。
              </CardDescription>
            </CardHeader>
            <CardContent className="p-4 pt-2">
              <label className="flex items-center justify-between gap-4 py-2">
                <span className="flex flex-col gap-0.5">
                  <span className="text-sm text-foreground">
                    TunnelDeck 启动时自动启动
                  </span>
                  <span className="text-xs text-muted-foreground">
                    与“启动全部隧道”总开关配合；只对本隧道生效。
                  </span>
                </span>
                <Switch
                  checked={autoStart}
                  onCheckedChange={setAutoStart}
                  aria-label="TunnelDeck 启动时自动启动"
                />
              </label>
            </CardContent>
          </Card>

          <Card>
            <CardHeader className="p-4 pb-2">
              <CardTitle className="text-sm">依赖检查</CardTitle>
            </CardHeader>
            <CardContent className="flex flex-col gap-3 p-4 pt-2">
              <div className="flex items-center justify-between gap-3 text-sm">
                <span className="text-muted-foreground">cloudflared</span>
                <span className="flex items-center gap-2">
                  <span className="truncate font-mono text-xs">
                    {deck.cloudflared.path ?? "未找到"}
                  </span>
                  {deck.cloudflared.ready ? (
                    <Badge variant="secondary" className="gap-1">
                      <Check aria-hidden="true" className="size-3" />
                      可用
                    </Badge>
                  ) : (
                    <Badge variant="destructive">缺失</Badge>
                  )}
                </span>
              </div>
              <div className="flex items-center justify-between gap-3 text-sm">
                <span className="text-muted-foreground">Cloudflare 登录</span>
                <span className="text-foreground">
                  {deck.cloudflared.loginState === "logged-in"
                    ? "已登录"
                    : deck.cloudflared.loginState === "logged-out"
                      ? "未登录"
                      : "未知"}
                </span>
              </div>
              {deck.cloudflared.ready ? null : (
                <Alert
                  variant="warning"
                  title="缺少 cloudflared"
                  description={CLOUDFLARED_HINT}
                  action={
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      onClick={() => {
                        saveEditingTunnelId(editingId);
                        window.location.hash = hashForRoute(
                          "/tunneldeck/settings",
                        );
                      }}
                    >
                      去设置
                    </Button>
                  }
                />
              )}
            </CardContent>
          </Card>
        </div>
      ) : null}

      {step === 3 ? (
        <div className="flex flex-col gap-4">
          <Card>
            <CardHeader className="p-4 pb-2">
              <CardTitle className="text-sm">确认配置</CardTitle>
              <CardDescription className="text-xs">
                {editing ? "保存后立即生效。" : "创建后可在详情页继续修改。"}
              </CardDescription>
            </CardHeader>
            <CardContent className="p-4 pt-2">
              <dl className="flex flex-col divide-y divide-border text-sm">
                <div className="flex justify-between gap-3 py-2">
                  <dt className="text-muted-foreground">名称</dt>
                  <dd className="font-medium text-foreground">
                    {name.trim() || "—"}
                  </dd>
                </div>
                <div className="flex justify-between gap-3 py-2">
                  <dt className="text-muted-foreground">隧道 UUID</dt>
                  <dd className="max-w-[70%] break-all font-mono text-xs text-foreground">
                    {draftPreview.uuid || "本地生成"}
                  </dd>
                </div>
                <div className="flex justify-between gap-3 py-2">
                  <dt className="text-muted-foreground">Ingress 规则</dt>
                  <dd className="num text-foreground">
                    {routes.length} 条
                  </dd>
                </div>
                <div className="flex justify-between gap-3 py-2">
                  <dt className="text-muted-foreground">兜底 service</dt>
                  <dd className="max-w-[70%] break-all font-mono text-xs text-foreground">
                    {catchAll.trim() || "http_status:404"}
                  </dd>
                </div>
                <div className="flex justify-between gap-3 py-2">
                  <dt className="text-muted-foreground">凭据文件</dt>
                  <dd className="max-w-[70%] break-all font-mono text-xs text-foreground">
                    {draftPreview.credentialsFile ??
                      `%USERPROFILE%\\.cloudflared\\${draftPreview.uuid || "<uuid>"}.json`}
                  </dd>
                </div>
                <div className="flex justify-between gap-3 py-2">
                  <dt className="text-muted-foreground">自动启动</dt>
                  <dd className="text-foreground">
                    {autoStart ? "开启" : "关闭"}
                  </dd>
                </div>
                <div className="flex justify-between gap-3 py-2">
                  <dt className="text-muted-foreground">自动 DNS</dt>
                  <dd className="text-foreground">
                    {editing
                      ? "编辑模式不修改 DNS"
                      : autoDns && dnsAvailable
                        ? "创建时写入 CNAME"
                        : "跳过"}
                  </dd>
                </div>
                <div className="flex justify-between gap-3 py-2">
                  <dt className="text-muted-foreground">配置文件</dt>
                  <dd className="max-w-[70%] break-all font-mono text-xs text-foreground">
                    {draftPreview.configPath}
                  </dd>
                </div>
              </dl>
            </CardContent>
          </Card>

          <Card>
            <CardHeader className="p-4 pb-2">
              <CardTitle className="text-sm">YAML 预览</CardTitle>
              <CardDescription className="text-xs">
                提交前最后一次确认；凭据文件只记录路径，不内联内容。
              </CardDescription>
            </CardHeader>
            <CardContent className="p-4 pt-2">
              <pre className="max-h-72 overflow-auto whitespace-pre-wrap break-all rounded-md bg-muted/50 p-3 font-mono text-2xs leading-relaxed text-foreground">
                {renderTunnelYaml(draftPreview)}
              </pre>
            </CardContent>
          </Card>

          {submitError ? (
            <Alert
              variant="destructive"
              title="保存失败"
              description={submitError}
            />
          ) : null}
        </div>
      ) : null}

      <div className="flex items-center justify-between gap-3 border-t border-border pt-3">
        <Button type="button" variant="ghost" onClick={cancel}>
          取消
        </Button>
        <div className="flex items-center gap-2">
          <Button
            type="button"
            variant="outline"
            disabled={step === 0 || submitting}
            onClick={goBack}
          >
            <ArrowLeft aria-hidden="true" />
            上一步
          </Button>
          {step < STEPS.length - 1 ? (
            <Button type="button" onClick={goNext}>
              下一步
              <ArrowRight aria-hidden="true" />
            </Button>
          ) : (
            <Button
              type="button"
              disabled={submitting}
              onClick={() => void submit()}
            >
              <Save aria-hidden="true" />
              {submitting
                ? "保存中…"
                : editing
                  ? "保存修改"
                  : "创建隧道"}
            </Button>
          )}
        </div>
      </div>
    </div>
  );
}


