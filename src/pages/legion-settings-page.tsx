/**
 * 页面：LegionAuto 设置 —— 对应源仓库托盘面板 SettingsView（启动与后台 / 历史数据 / 维护与诊断 / 日志显示）。
 * 所有字段都落到 LegionSettings，由后端 legion_settings_save 落盘。
 */

import {
  Activity,
  Bug,
  CircleCheck,
  Download,
  FolderOpen,
  Gauge,
  Keyboard,
  Play,
  Power,
  RefreshCw,
  ShieldAlert,
  Timer,
  Trash2,
  Wrench,
} from "lucide-react";
import * as React from "react";

import { SectionHeader } from "@/components/section-header";
import { Tile, TileGroup } from "@/components/tile";
import { Alert } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { SegmentedControl } from "@/components/ui/segmented";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Slider } from "@/components/ui/slider";
import { Switch } from "@/components/ui/switch";
import { hashForRoute } from "@/lib/navigation";
import type { PageMeta } from "@/lib/page-meta";

import {
  KBD_BRIGHTNESS_LABELS,
  patchLegionSettings,
  pruneLegionHistory,
  refreshLegion,
  setLegionElevated,
  setLegionPaused,
  useLegion,
  useLegionPolling,
} from "@/apps/legion";

const RETENTION_OPTIONS = [
  { value: "30", label: "30 天" },
  { value: "90", label: "90 天" },
  { value: "180", label: "180 天" },
  { value: "0", label: "永久" },
] as const;

const LOG_LINE_OPTIONS = ["100", "200", "400", "500"] as const;

const POLL_MIN_SECONDS = 2;
const POLL_MAX_SECONDS = 60;

export function LegionSettingsPage() {
  const { status, settings, source, pending, error } = useLegion();
  useLegionPolling();

  const [pollDraft, setPollDraft] = React.useState<number | null>(null);
  const [brightnessDraft, setBrightnessDraft] = React.useState<number | null>(null);
  const [pruneArmed, setPruneArmed] = React.useState(false);

  React.useEffect(() => {
    if (!pruneArmed) return;
    const timer = window.setTimeout(() => setPruneArmed(false), 3500);
    return () => window.clearTimeout(timer);
  }, [pruneArmed]);

  const pollSeconds = Math.round((settings?.pollMs ?? 5000) / 1000);
  const pollValue = pollDraft ?? pollSeconds;
  const brightness = brightnessDraft ?? settings?.kbdLightBrightness ?? 3;
  const autoRunning = status ? !status.paused : false;
  const busy = pending !== null;

  return (
    <div className="page-pad h-full overflow-y-auto">
      <SectionHeader
        title="LegionAuto 设置"
        subtitle="管理登录启动、采样间隔与历史记录。"
        trailing={
          <>
            <Badge variant={source === "native" ? "secondary" : "outline"}>
              {source === "native" ? status?.version ?? "本机后端" : "等待后端"}
            </Badge>
            <Button
              variant="outline"
              size="sm"
              className="gap-1.5"
              disabled={busy}
              onClick={() => void refreshLegion()}
            >
              <RefreshCw className="size-3.5" />
              重新读取
            </Button>
          </>
        }
      />

      {error ? (
        <Alert className="mt-4" variant="destructive" title="设置读取失败" description={error} />
      ) : null}

      <div className="split-grid mt-5">
        <div className="flex min-w-0 flex-col gap-5">
          <TileGroup
            label="启动与后台"
            description="锁屏和解锁由 Windows 通知，插拔电源由记录器检测。"
          >
            <Tile
              icon={<Power />}
              title="登录时启动 Tenon"
              subtitle="在应用设置中开启自启，登录时触发登录规则。静默启动可让主窗口留在托盘。"
              suffix={<Button variant="outline" size="sm" onClick={() => { window.location.hash = hashForRoute("/settings"); }}>打开应用设置</Button>}
            />
            <Tile
              icon={<Activity />}
              title="性能模式记录器"
              subtitle="后台采样线程按「轮询间隔」读取电源模式与电量，变化时写入事件流"
              details={
                <span className="text-xs text-muted-foreground">
                  记录器：{status?.samplerRunning ? "运行中" : "未运行"} · 关闭后事件页不再新增
                </span>
              }
              suffix={
                <Switch
                  aria-label="性能模式记录器"
                  checked={settings?.samplerEnabled ?? false}
                  disabled={!settings || pending === "settings"}
                  onCheckedChange={(checked) =>
                    void patchLegionSettings({ samplerEnabled: checked })
                  }
                />
              }
            />
            <Tile
              icon={autoRunning ? <Play /> : <Timer />}
              title="自动化总开关"
              subtitle="暂停后规则仍保留，但锁屏/电源事件不再触发任何动作"
              details={
                <span className="text-xs text-muted-foreground">
                  暂停期间停止执行自动规则。
                </span>
              }
              suffix={
                <Switch
                  aria-label="自动化总开关"
                  checked={autoRunning}
                  disabled={!status || pending === "pause"}
                  onCheckedChange={(checked) => void setLegionPaused(!checked)}
                />
              }
            />
            <Tile
              icon={<ShieldAlert />}
              title="管理员权限"
              subtitle="仅切换性能模式需要管理员；普通启动不请求 UAC"
              details={
                status?.elevated ? (
                  <Badge variant="secondary" className="gap-1">
                    <CircleCheck className="size-3" />
                    已提权
                  </Badge>
                ) : (
                  <Badge variant="destructive" className="gap-1">
                    <ShieldAlert className="size-3" />
                    未提权
                  </Badge>
                )
              }
              suffix={
                <Button
                  variant="outline"
                  size="sm"
                  disabled={busy || status?.elevated === true}
                  onClick={() => void setLegionElevated()}
                >
                  以管理员身份重启
                </Button>
              }
            />
          </TileGroup>

          <Card className="gap-0 p-0 shadow-sm">
            <div className="flex flex-col p-5">
              <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5">
                <h3 className="font-display min-w-0 flex-1 basis-40 text-base font-semibold leading-snug text-foreground">
                  轮询间隔
                </h3>
                <Badge variant="outline" className="num">
                  {pollValue} 秒
                </Badge>
              </div>
              <p className="mt-1.5 text-sm leading-relaxed text-muted-foreground">
                总览与事件页每隔这么久拉一次状态；调小更实时，调大更省电。松手即保存。
              </p>
              <div className="mt-4 flex items-center gap-3">
                <Slider
                  aria-label="轮询间隔（秒）"
                  value={[pollValue]}
                  min={POLL_MIN_SECONDS}
                  max={POLL_MAX_SECONDS}
                  step={1}
                  disabled={!settings || pending === "settings"}
                  onValueChange={(next) => setPollDraft(next[0] ?? POLL_MIN_SECONDS)}
                  onValueCommit={(next) => {
                    setPollDraft(null);
                    void patchLegionSettings({ pollMs: (next[0] ?? 5) * 1000 });
                  }}
                />
              </div>
              <div className="mt-2 flex justify-between text-xs text-muted-foreground">
                <span className="num">{POLL_MIN_SECONDS}s</span>
                <span className="num">{POLL_MAX_SECONDS}s</span>
              </div>
            </div>
          </Card>

          <Card className="gap-0 p-0 shadow-sm">
            <div className="flex flex-col p-5">
              <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5">
                <h3 className="font-display min-w-0 flex-1 basis-40 text-base font-semibold leading-snug text-foreground">
                  键盘灯默认
                </h3>
                <Keyboard className="size-4 text-muted-foreground" />
                <Badge variant="outline">{KBD_BRIGHTNESS_LABELS[brightness] ?? "关"}</Badge>
              </div>
              <p className="mt-1.5 text-sm leading-relaxed text-muted-foreground">
                自动规则开启外接键盘灯时使用此亮度。
              </p>
              <div className="mt-4 flex items-center gap-3">
                <Slider
                  aria-label="键盘灯默认亮度"
                  value={[brightness]}
                  min={1}
                  max={4}
                  step={1}
                  disabled={!settings || pending === "settings"}
                  onValueChange={(next) => setBrightnessDraft(next[0] ?? 0)}
                  onValueCommit={(next) => {
                    setBrightnessDraft(null);
                    void patchLegionSettings({ kbdLightBrightness: next[0] ?? 0 });
                  }}
                />
              </div>
            </div>
          </Card>
        </div>

        <div className="flex min-w-0 flex-col gap-5">
          <Card className="gap-0 p-0 shadow-sm">
            <div className="flex flex-col p-5">
              <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5">
                <h3 className="font-display min-w-0 flex-1 basis-40 text-base font-semibold leading-snug text-foreground">
                  历史数据
                </h3>
                <Gauge className="size-4 text-muted-foreground" />
              </div>
              <p className="mt-1.5 text-sm leading-relaxed text-muted-foreground">
                每天一个 CSV（history/mode-YYYYMMDD.csv），超过保留期在下次启动时清理。
              </p>

              <div className="mt-4 flex flex-wrap items-center gap-3">
                <span className="text-xs text-muted-foreground">保留最近</span>
                <SegmentedControl
                  label="历史保留期"
                  size="sm"
                  value={String(settings?.historyRetentionDays ?? 180)}
                  onValueChange={(value) =>
                    void patchLegionSettings({ historyRetentionDays: Number(value) })
                  }
                  options={RETENTION_OPTIONS}
                  disabled={!settings || pending === "settings"}
                />
              </div>

              <div className="mt-4 flex flex-wrap items-center gap-2">
                <Button
                  variant={pruneArmed ? "destructive" : "outline"}
                  size="sm"
                  className="gap-1.5"
                  disabled={busy}
                  onClick={() => {
                    if (!pruneArmed) {
                      setPruneArmed(true);
                      return;
                    }
                    setPruneArmed(false);
                    void pruneLegionHistory(settings?.historyRetentionDays ?? 180);
                  }}
                >
                  <Trash2 className="size-3.5" />
                  {pruneArmed ? "确认清理？" : "立即清理旧数据"}
                </Button>
                <Button
                  variant="ghost"
                  size="sm"
                  className="gap-1.5"
                  disabled
                  title="需要后端 legion_history_export 才能落盘"
                >
                  <Download className="size-3.5" />
                  导出 CSV
                </Button>
              </div>

              <div className="mt-4 flex flex-col gap-1">
                <span className="text-xs text-muted-foreground">数据目录</span>
                <div className="flex items-center gap-2">
                  <Input
                    readOnly
                    aria-label="数据目录"
                    className="num h-8 text-xs"
                    value={status?.dataDir ?? "—"}
                  />
                  <Button
                    variant="outline"
                    size="sm"
                    className="shrink-0 gap-1.5"
                    disabled
                    title="需要后端 legion_open_data_dir 才能调起资源管理器"
                  >
                    <FolderOpen className="size-3.5" />
                    打开
                  </Button>
                </div>
                <span className="text-xs leading-relaxed text-muted-foreground">
                  当前实际数据目录见上方只读字段；目录打开与 CSV 导出入口当前禁用，完整路径可手工复制。
                </span>
              </div>
            </div>
          </Card>

          <Card className="gap-0 p-0 shadow-sm">
            <div className="flex flex-col p-5">
              <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5">
                <h3 className="font-display min-w-0 flex-1 basis-40 text-base font-semibold leading-snug text-foreground">
                  日志显示
                </h3>
                <Badge variant="outline" className="num">
                  {settings?.logLines ?? 400} 行
                </Badge>
              </div>
              <p className="mt-1.5 text-sm leading-relaxed text-muted-foreground">
                事件页「运行日志」只读末尾这么多行；日志超过 1 MB 自动轮转成 .1。
              </p>
              <div className="mt-4 w-40">
                <Select
                  value={String(settings?.logLines ?? 400)}
                  onValueChange={(value) => void patchLegionSettings({ logLines: Number(value) })}
                >
                  <SelectTrigger aria-label="日志行数">
                    <SelectValue placeholder="选择行数" />
                  </SelectTrigger>
                  <SelectContent>
                    {LOG_LINE_OPTIONS.map((option) => (
                      <SelectItem key={option} value={option}>
                        {option} 行
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              <Button
                variant="ghost"
                size="sm"
                className="mt-3 w-fit gap-1.5"
                onClick={() => {
                  window.location.hash = hashForRoute("/legion-history");
                }}
              >
                <Bug className="size-3.5" />
                去事件页看日志
              </Button>
            </div>
          </Card>

          <Card className="gap-0 p-0 shadow-sm">
            <div className="flex flex-col p-5">
              <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5">
                <h3 className="font-display min-w-0 flex-1 basis-40 text-base font-semibold leading-snug text-foreground">
                  维护与诊断
                </h3>
                <Wrench className="size-4 text-muted-foreground" />
              </div>
              <p className="mt-1.5 text-sm leading-relaxed text-muted-foreground">
                锁屏和解锁监听{!status ? "正在检查" : status.capabilities.sessionTriggers ? "已就绪" : "不可用"}。保持 Tenon 运行即可接收事件，无需额外注册计划任务。
              </p>

              <div className="mt-4 flex flex-col gap-1 border-t border-border pt-3">
                <div className="flex items-center justify-between gap-3">
                  <span className="text-xs text-muted-foreground">版本</span>
                  <span className="num text-xs text-foreground">{status?.version ?? "—"}</span>
                </div>
                <div className="flex items-center justify-between gap-3">
                  <span className="text-xs text-muted-foreground">上次检查</span>
                  <span className="num text-xs text-foreground">{status?.checkedAt ?? "—"}</span>
                </div>
                <div className="flex items-center justify-between gap-3">
                  <span className="text-xs text-muted-foreground">当前前台</span>
                  <span className="num truncate text-xs text-foreground">
                    {status?.foregroundProc || "—"}
                  </span>
                </div>
              </div>
            </div>
          </Card>
        </div>
      </div>

    </div>
  );
}


export const route: PageMeta = {
  path: "/legion-settings",
  title: "LegionAuto 设置",
  icon: "Settings2",
  group: "主导航",
  app: "legion",
  parent: "/legion",
  order: 40,
  desc: "开机常驻、轮询间隔、历史保留与维护诊断",
  status: "core",
};

export default function LegionSettingsRoute() {
  return <LegionSettingsPage />;
}



