import * as React from "react";
import {
  Cloud,
  List,
  LogIn,
  Power,
  RefreshCw,
  Save,
  ShieldCheck,
  Terminal,
  Timer,
  X,
} from "lucide-react";

import { SectionHeader } from "@/components/section-header";
import { Tile, TileGroup } from "@/components/tile";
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
import { Field } from "@/components/form/field";
import { ValidatedInput } from "@/components/form/validated-input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { notify } from "@/lib/notify";
import { readStartupSettings } from "@/lib/startup-settings";

import { tunnelDeckActions, useTunnelDeck } from "@/apps/tunneldeck/store";
import {
  CLOUDFLARED_SOURCE_LABEL,
  type TunnelDeckSettings,
} from "@/apps/tunneldeck/types";

const RECONNECT_OPTIONS = [3, 5, 10, 15, 30, 60] as const;
const BUFFER_OPTIONS = [100, 200, 500, 1000, 2000, 5000] as const;

const LOGIN_LABEL = {
  "logged-in": "已登录",
  "logged-out": "未登录",
  unknown: "未知",
} as const;

function errorText(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

export const route = {
  path: "/tunneldeck/settings",
  title: "TunnelDeck 设置",
  icon: "Settings2",
  group: "主导航",
  app: "tunneldeck",
  parent: "/tunneldeck/tunnels",
  order: 14,
  desc: "cloudflared 路径与登录、自动重连、开机启动、托盘与日志缓冲。",
  status: "keep",
} as const;

export const title = route.title;
export const group = route.group;
export const icon = route.icon;

export default function TunnelDeckSettingsPage() {
  const deck = useTunnelDeck();
  const [draft, setDraft] = React.useState<TunnelDeckSettings>(deck.settings);
  // The store boots with defaults and hydrates asynchronously; keep the draft in
  // sync with the loaded settings until the user actually edits something,
  // otherwise the first save would silently persist those defaults.
  const userEdited = React.useRef(false);
  const [saving, setSaving] = React.useState(false);
  const [detecting, setDetecting] = React.useState(false);
  const [loggingIn, setLoggingIn] = React.useState(false);
  const [saveError, setSaveError] = React.useState<string | null>(null);
  // 「开机启动」显示的是系统实时状态（settings_get → login_item::enabled()），
  // 不是存储值：任务没注册时开关必须是关的，避免「显示已开启但没注册」的假状态。
  // null = 读不到（浏览器/命令缺失），退回存储值。
  const [liveAutostart, setLiveAutostart] = React.useState<boolean | null>(null);
  const autostartTouched = React.useRef(false);

  const refreshAutostart = React.useCallback(async () => {
    try {
      const startup = await readStartupSettings();
      setLiveAutostart(startup.autostart);
    } catch {
      setLiveAutostart(null);
    }
  }, []);

  React.useEffect(() => {
    void refreshAutostart();
  }, [refreshAutostart]);

  // 用户没动过这个开关时以实时状态为准；动过就以用户意图为准。
  const autostartChecked = autostartTouched.current
    ? draft.launchAtLogin
    : (liveAutostart ?? draft.launchAtLogin);

  const dirty = React.useMemo(
    () => JSON.stringify(draft) !== JSON.stringify(deck.settings),
    [draft, deck.settings],
  );

  React.useEffect(() => {
    if (!userEdited.current) setDraft(deck.settings);
  }, [deck.settings]);

  function patch(patchValue: Partial<TunnelDeckSettings>): void {
    userEdited.current = true;
    setDraft((current) => ({ ...current, ...patchValue }));
  }

  function resetDraft(): void {
    userEdited.current = false;
    setDraft(deck.settings);
  }

  async function detect(): Promise<void> {
    setDetecting(true);
    try {
      const status = await tunnelDeckActions.detectCloudflared();
      if (status.path) {
        patch({ cloudflaredPath: status.path });
        notify({
          title: "已找到 cloudflared",
          description: `${status.version ?? "未知版本"} · ${CLOUDFLARED_SOURCE_LABEL[status.source]}`,
        });
      } else {
        notify({
          title: "没有找到 cloudflared",
          description: "请手动填写路径，或把它加入 PATH。",
          destructive: true,
        });
      }
    } catch (error) {
      notify({
        title: "探测失败",
        description: errorText(error),
        destructive: true,
      });
    } finally {
      setDetecting(false);
    }
  }

  async function login(): Promise<void> {
    setLoggingIn(true);
    try {
      const status = await tunnelDeckActions.loginCloudflare();
      notify({
        title:
          status.loginState === "logged-in"
            ? "Cloudflare 登录成功"
            : "登录未完成",
        description: status.certExists
          ? "cert.pem 已就绪，可以自动创建 DNS。"
          : "未找到 cert.pem，请检查登录流程。",
        destructive: status.loginState !== "logged-in",
      });
    } catch (error) {
      notify({
        title: "登录失败",
        description: errorText(error),
        destructive: true,
      });
    } finally {
      setLoggingIn(false);
    }
  }

  async function save(): Promise<void> {
    setSaving(true);
    setSaveError(null);
    try {
      // 用户没动过「开机启动」时按实时状态回写，避免 draft 里残留的存储值让后端
      // 再次执行 apply（真值与存储分叉时以真值为准）。
      const payload = {
        ...draft,
        launchAtLogin: autostartTouched.current
          ? draft.launchAtLogin
          : (liveAutostart ?? draft.launchAtLogin),
      };
      await tunnelDeckActions.saveSettings(payload);
      userEdited.current = false;
      autostartTouched.current = false;
      await refreshAutostart();
      notify({ title: "设置已保存" });
    } catch (error) {
      setSaveError(errorText(error));
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="page-pad flex flex-col gap-5">
      <SectionHeader
        title="TunnelDeck 设置"
        subtitle="所有选项只保存在本机；进程管理相关的开关由桌面外壳生效。"
        trailing={
          <>
            <Button
              type="button"
              variant="outline"
              disabled={detecting}
              onClick={() => void detect()}
            >
              <RefreshCw aria-hidden="true" />
              {detecting ? "探测中…" : "重新检测"}
            </Button>
            <Button
              type="button"
              variant="outline"
              disabled={loggingIn || deck.cloudflared.loginState === "logged-in"}
              onClick={() => void login()}
            >
              <LogIn aria-hidden="true" />
              {loggingIn ? "登录中…" : "登录 Cloudflare"}
            </Button>
          </>
        }
      />

      {saveError ? (
        <Alert variant="destructive" title="保存失败" description={saveError} />
      ) : null}

      <Card>
        <CardHeader className="p-4 pb-2">
          <CardTitle className="text-sm">运行时状态</CardTitle>
          <CardDescription className="text-xs">
            TunnelDeck 通过本机 cloudflared 进程操作隧道；这里的状态来自后端探测。
          </CardDescription>
        </CardHeader>
        <CardContent className="p-4 pt-2">
          <div className="grid gap-3 sm:grid-cols-2">
            <div className="flex items-center justify-between gap-3 text-sm">
              <span className="text-muted-foreground">可执行文件</span>
              <span className="flex min-w-0 items-center gap-2">
                <span className="truncate font-mono text-xs text-foreground">
                  {deck.cloudflared.path ?? "未找到"}
                </span>
                {deck.cloudflared.ready ? (
                  <Badge variant="secondary">可用</Badge>
                ) : (
                  <Badge variant="destructive">缺失</Badge>
                )}
              </span>
            </div>
            <div className="flex items-center justify-between gap-3 text-sm">
              <span className="text-muted-foreground">版本</span>
              <span className="num text-foreground">
                {deck.cloudflared.version ?? "—"}
              </span>
            </div>
            <div className="flex items-center justify-between gap-3 text-sm">
              <span className="text-muted-foreground">来源</span>
              <span className="text-foreground">
                {CLOUDFLARED_SOURCE_LABEL[deck.cloudflared.source]}
              </span>
            </div>
            <div className="flex items-center justify-between gap-3 text-sm">
              <span className="text-muted-foreground">Cloudflare 登录</span>
              <span className="text-foreground">
                {LOGIN_LABEL[deck.cloudflared.loginState]}
                {deck.cloudflared.certExists ? " · cert.pem 就绪" : " · 无 cert.pem"}
              </span>
            </div>
            <div className="flex items-center justify-between gap-3 text-sm">
              <span className="text-muted-foreground">托管中的 cloudflared</span>
              <span className="num text-foreground" title="当前会话启动或接管的进程">
                {deck.cloudflared.managedProcesses}
              </span>
            </div>
            <div className="flex items-center justify-between gap-3 text-sm">
              <span className="text-muted-foreground">遗留进程（可清理）</span>
              <span
                className="num text-foreground"
                title="TunnelDeck 上次运行启动、应用重启后丢失句柄的进程"
              >
                {deck.cloudflared.leftoverProcesses}
              </span>
            </div>
            <div className="flex items-center justify-between gap-3 text-sm">
              <span className="text-muted-foreground">第三方 cloudflared</span>
              <span
                className="num text-foreground"
                title="不是 TunnelDeck 启动的进程，TunnelDeck 不会结束它们"
              >
                {deck.cloudflared.externalProcesses}
              </span>
            </div>
            <div className="flex items-center justify-between gap-3 text-sm">
              <span className="text-muted-foreground">托管隧道</span>
              <span className="num text-foreground">
                {deck.tunnels.filter((tunnel) => tunnel.managed).length} /{" "}
                {deck.tunnels.length}
              </span>
            </div>
          </div>
        </CardContent>
      </Card>

      <TileGroup
        label="cloudflared"
        description="留空时依次探测 PATH、用户目录与桌面应用内置副本。"
      >
        <Tile
          icon={<Terminal aria-hidden="true" />}
          title="可执行文件路径"
          subtitle="修改后保存，新启动的隧道会使用新路径；正在运行的进程不受影响。"
          details={
            <Field
              label="cloudflared 路径"
              hint="例如 C:\\Program Files\\cloudflared\\cloudflared.exe"
              className="max-w-xl"
            >
              <ValidatedInput
                value={draft.cloudflaredPath}
                placeholder="留空自动探测"
                autoComplete="off"
                spellCheck={false}
                onChange={(event) =>
                  patch({ cloudflaredPath: event.target.value })
                }
              />
            </Field>
          }
        />
      </TileGroup>

      <TileGroup label="通用">
        <Tile
          icon={<Power aria-hidden="true" />}
          title="开机启动"
          subtitle={
            liveAutostart === null
              ? "登录 Windows 后自动运行（写入 HKCU Run，带 --tray 直接驻留托盘）。"
              : autostartChecked
                ? "登录 Windows 后自动运行（当前系统已注册开机自启任务）。"
                : "登录 Windows 后自动运行（当前系统未注册开机自启任务）。"
          }
          suffix={
            <Switch
              checked={autostartChecked}
              onCheckedChange={(checked) => {
                autostartTouched.current = true;
                patch({ launchAtLogin: checked });
              }}
              aria-label="开机启动"
            />
          }
        />
        <Tile
          icon={<Cloud aria-hidden="true" />}
          title="启动时启动全部隧道"
          subtitle="启动 1.5 秒后串行拉起标记了自动启动的托管隧道，失败只写日志。"
          suffix={
            <Switch
              checked={draft.startTunnelsOnLaunch}
              onCheckedChange={(checked) =>
                patch({ startTunnelsOnLaunch: checked })
              }
              aria-label="启动时启动全部隧道"
            />
          }
        />
        <Tile
          icon={<X aria-hidden="true" />}
          title="关闭窗口时最小化到托盘"
          subtitle="开启：关窗只隐藏到托盘；关闭：点窗口关闭按钮直接退出应用。"
          suffix={
            <Switch
              checked={draft.closeToTray}
              onCheckedChange={(checked) => patch({ closeToTray: checked })}
              aria-label="关闭窗口时最小化到托盘"
            />
          }
        />
        <Tile
          icon={<ShieldCheck aria-hidden="true" />}
          title="停止隧道前二次确认"
          subtitle="列表、详情与批量停止都会先弹「停止隧道？」。"
          suffix={
            <Switch
              checked={draft.confirmBeforeStop}
              onCheckedChange={(checked) =>
                patch({ confirmBeforeStop: checked })
              }
              aria-label="停止隧道前二次确认"
            />
          }
        />
      </TileGroup>

      <TileGroup
        label="连接"
        description="cloudflared 进程意外退出（非手动停止）后的自动重启策略。"
      >
        <Tile
          icon={<RefreshCw aria-hidden="true" />}
          title="自动重连"
          subtitle="进程意外退出时按间隔重启，最多连续 3 次；手动停止不触发。"
          suffix={
            <Switch
              checked={draft.autoReconnect}
              onCheckedChange={(checked) => patch({ autoReconnect: checked })}
              aria-label="自动重连"
            />
          }
        />
        <Tile
          icon={<Timer aria-hidden="true" />}
          title="重连间隔"
          subtitle="两次重启之间的等待时间。"
          suffix={
            <Select
              value={String(draft.reconnectDelaySec)}
              onValueChange={(value) =>
                patch({ reconnectDelaySec: Number(value) })
              }
              disabled={!draft.autoReconnect}
            >
              <SelectTrigger className="h-8 w-28" aria-label="重连间隔">
                <SelectValue />
              </SelectTrigger>
              <SelectContent align="end">
                {RECONNECT_OPTIONS.map((seconds) => (
                  <SelectItem key={seconds} value={String(seconds)}>
                    {seconds} 秒
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          }
        />
      </TileGroup>

      <TileGroup label="日志">
        <Tile
          icon={<List aria-hidden="true" />}
          title="内存日志缓冲"
          subtitle="日志页只渲染最近 N 行；超出时提示「已截断到 N 行」，更早的历史仍在日志文件里。"
          suffix={
            <Select
              value={String(draft.logBufferLines)}
              onValueChange={(value) =>
                patch({ logBufferLines: Number(value) })
              }
            >
              <SelectTrigger className="h-8 w-32" aria-label="日志缓冲行数">
                <SelectValue />
              </SelectTrigger>
              <SelectContent align="end">
                {BUFFER_OPTIONS.map((lines) => (
                  <SelectItem key={lines} value={String(lines)}>
                    {lines} 行
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          }
        />
      </TileGroup>

      <Card className="sticky bottom-4 z-10">
        <CardContent className="flex flex-wrap items-center justify-between gap-3 p-4">
          <div className="flex flex-col gap-0.5">
            <span className="text-sm font-medium text-foreground">
              {dirty ? "有未保存的修改" : "设置已同步"}
            </span>
            <span className="text-xs text-muted-foreground">
              {dirty
                ? "保存后会写入本机配置，并立即生效。"
                : "修改任意选项后这里会出现保存按钮。"}
            </span>
          </div>
          <div className="flex items-center gap-2">
            <Button
              type="button"
              variant="ghost"
              disabled={!dirty || saving}
              onClick={() => resetDraft()}
            >
              放弃修改
            </Button>
            <Button
              type="button"
              disabled={!dirty || saving}
              onClick={() => void save()}
            >
              <Save aria-hidden="true" />
              {saving ? "保存中…" : "保存设置"}
            </Button>
          </div>
        </CardContent>
      </Card>
    </div>
  );
}


