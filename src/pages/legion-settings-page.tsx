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
import type { PageGroup, PageMeta } from "@/lib/page-meta";

import {
  KBD_BRIGHTNESS_LABELS,
  patchLegionSettings,
  pruneLegionHistory,
  refreshLegion,
  registerLegionTasks,
  setLegionElevated,
  setLegionPaused,
  unregisterLegionTasks,
  useLegion,
  useLegionPolling,
} from "@/apps/legion";

const RETENTION_OPTIONS = [
  { value: "30", label: "30 天" },
  { value: "90", label: "90 天" },
  { value: "180", label: "180 天" },
  { value: "0", label: "永久" },
] as const;

const LOG_LINE_OPTIONS = ["100", "200", "400", "800"] as const;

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
  const brightness = brightnessDraft ?? settings?.kbdLightBrightness ?? 2;
  const autoRunning = status ? !status.paused : false;
  const busy = pending !== null;

  const missingTasks = (status?.tasks ?? []).filter((task) => !task.exists);

  return (
    <div className="page-pad h-full overflow-y-auto">
      <SectionHeader
        title="LegionAuto 设置"
        subtitle="开机常驻、轮询节奏、历史保留与维护诊断 —— 对应源程序的 settings.json 字段。"
        trailing={
          <>
            <Badge variant={source === "native" ? "secondary" : "outline"}>
              {source === "native" ? status?.version ?? "本机后端" : "模拟数据"}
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
            description="源程序靠 TrayApp 常驻 + 计划任务在锁屏/登录/电源事件时跑一次性命令"
          >
            <Tile
              icon={<Power />}
              title="开机常驻托盘"
              subtitle="登录 Windows 后自动拉起 LegionAuto 托盘（对应 legion_tasks_register）"
              details={
                <span className="text-xs text-muted-foreground">
                  与基座「设置 → 开机自启」是两套：这里只管 LegionAuto 自身
                </span>
              }
              suffix={
                <Switch
                  aria-label="开机常驻托盘"
                  checked={settings?.autostartTray ?? false}
                  disabled={!settings || pending === "settings"}
                  onCheckedChange={(checked) =>
                    void patchLegionSettings({ autostartTray: checked })
                  }
                />
              }
            />
            <Tile
              icon={<Activity />}
              title="性能模式记录器"
              subtitle="每 2 秒采样一次 SmartFanMode（ModeSampler.ps1 的 IntervalSeconds 默认 2）"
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
                  等价于源程序的 paused 标记文件；恢复后不会补跑暂停期间的事件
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
              subtitle="写 SmartFanMode 需要管理员令牌，未提权时只能读缓存值"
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
                  提权重启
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
                开机时套用的键盘灯亮度；源程序只控制 iot_driver 开关，亮度档位是移植层模型。
              </p>
              <div className="mt-4 flex items-center gap-3">
                <Slider
                  aria-label="键盘灯默认亮度"
                  value={[brightness]}
                  min={0}
                  max={3}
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
                  源程序默认 %LOCALAPPDATA%\LegionAuto，可用环境变量 LEGIONAUTO_DATA_DIR 覆盖。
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
                源程序最多注册 8 个计划任务：6 个基础任务（锁屏/解锁/登录/电源变化 + 记录器 + 托盘）、按需面板、以及可选键盘灯驱动；接线后这里显示真实注册状态。缺失 {missingTasks.length} 个。
              </p>

              <div className="mt-3 flex flex-wrap items-center gap-2">
                {(status?.tasks ?? []).map((task) => (
                  <Badge key={task.name} variant={task.exists ? "secondary" : "outline"}>
                    {task.label}
                    {task.exists ? " · 已注册" : " · 缺失"}
                  </Badge>
                ))}
                {status ? null : <Badge variant="outline">读取中…</Badge>}
              </div>

              <div className="mt-4 flex flex-wrap items-center gap-2">
                <Button
                  size="sm"
                  className="gap-1.5"
                  disabled={busy}
                  onClick={() => void registerLegionTasks()}
                >
                  <CircleCheck className="size-3.5" />
                  注册计划任务
                </Button>
                <Button
                  variant="outline"
                  size="sm"
                  className="gap-1.5"
                  disabled={busy}
                  onClick={() => void unregisterLegionTasks()}
                >
                  <Trash2 className="size-3.5" />
                  卸载计划任务
                </Button>
              </div>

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

      <Alert
        className="mt-5"
        variant="info"
        title="这些开关等后端接线后才会真正生效"
        description="页面已经按 legion_* 命令契约写好调用与降级：命令缺失时自动落到模拟层并在顶部标注「模拟数据」，不会白屏。"
      />
    </div>
  );
}

const LEGION_GROUP = "应用" as unknown as PageGroup;

export const route: PageMeta = {
  path: "/legion-settings",
  title: "LegionAuto 设置",
  icon: "Settings2",
  group: LEGION_GROUP,
  order: 40,
  desc: "开机常驻、轮询间隔、历史保留与维护诊断",
  status: "core",
  edition: "suite",
};

export default function LegionSettingsRoute() {
  return <LegionSettingsPage />;
}
