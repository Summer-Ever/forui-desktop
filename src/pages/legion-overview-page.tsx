/**
 * 页面：LegionAuto 总览 —— 对应源仓库托盘面板 HeaderBar + ModeCard + UsageCard + AutoCard。
 * 参考 https://github.com/Summer-Ever/LegionAuto 的信息架构，UI 全部用本基座既有组件重建。
 */

import {
  Activity,
  ArrowRight,
  BatteryCharging,
  Check,
  CircleAlert,
  CircleCheck,
  Gauge,
  Keyboard,
  Pause,
  Play,
  Power,
  RefreshCw,
  ShieldAlert,
  Timer,
  Wind,
  Zap,
  type LucideIcon,
} from "lucide-react";
import * as React from "react";

import { SectionHeader } from "@/components/section-header";
import { Tile, TileGroup } from "@/components/tile";
import { Alert } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { CircularProgress, Progress } from "@/components/ui/progress";
import { Skeleton } from "@/components/ui/skeleton";
import { Slider } from "@/components/ui/slider";
import { SplitButton } from "@/components/ui/split-button";
import { Switch } from "@/components/ui/switch";
import { hashForRoute } from "@/lib/navigation";
import type { PageMeta } from "@/lib/page-meta";

import {
  KBD_BRIGHTNESS_LABELS,
  MODE_LABELS,
  POWER_MODE_ORDER,
  dayKeyOf,
  eventsForDay,
  formatClock,
  formatShort,
  formatSpan,
  modeFromName,
  rawModeName,
  refreshLegion,
  setLegionElevated,
  setLegionKbdLight,
  setLegionPaused,
  setLegionPowerMode,
  useLegion,
  useLegionPolling,
} from "@/apps/legion";
import type { LegionEventRecord, PowerMode } from "@/apps/legion";

const MODE_ICON: Record<PowerMode, LucideIcon> = {
  quiet: Wind,
  balanced: Gauge,
  performance: Zap,
};

const MODE_HINT: Record<PowerMode, string> = {
  quiet: "降频降压，风扇最安静，适合办公与会议",
  balanced: "性能与噪音折中，默认模式",
  performance: "解除功耗限制，风扇拉满",
};

export function LegionOverviewPage() {
  const { status, rules, settings, stats, events, loading, pending, hint, error, source } =
    useLegion();
  useLegionPolling();

  const [brightnessDraft, setBrightnessDraft] = React.useState<number | null>(null);

  const powerMode = status?.powerMode ?? null;
  const todayKey = dayKeyOf(new Date());
  const todayEvents = React.useMemo(() => eventsForDay(events, todayKey), [events, todayKey]);
  const recentEvents = React.useMemo(
    () => [...todayEvents].reverse().slice(0, 5),
    [todayEvents],
  );
  const enabledRules = rules.filter((rule) => rule.enabled).length;
  const topMode = stats?.modes[0] ?? null;
  const brightness = brightnessDraft ?? status?.kbdLight.brightness ?? 0;
  const autoRunning = status ? !status.paused : false;
  const busy = pending !== null;
  const capabilities = status?.capabilities ?? null;
  const canSetPower = capabilities?.powerModeSet === true;
  const canSetKbd = capabilities?.kbdLight === true;

  const switchMode = (mode: PowerMode) => {
    void setLegionPowerMode(mode);
  };

  return (
    <div className="page-pad h-full overflow-y-auto">
      <SectionHeader
        title="LegionAuto 总览"
        subtitle="把联想拯救者的性能模式、键盘灯与自动切换规则搬到桌面：状态一屏可见，规则一处维护。"
        trailing={
          <>
            <Badge variant={source === "native" ? "secondary" : "outline"}>
              {source === "native" ? "本机实时数据" : "等待后端"}
            </Badge>
            <Button
              variant="outline"
              size="sm"
              className="gap-1.5"
              disabled={busy}
              onClick={() => void refreshLegion()}
            >
              <RefreshCw className="size-3.5" />
              刷新
            </Button>
            <Button
              variant={autoRunning ? "outline" : "default"}
              size="sm"
              className="gap-1.5"
              disabled={!status || pending === "pause"}
              onClick={() => void setLegionPaused(autoRunning)}
            >
              {autoRunning ? <Pause className="size-3.5" /> : <Play className="size-3.5" />}
              {autoRunning ? "暂停自动化" : "恢复自动化"}
            </Button>
            <SplitButton
              label={
                canSetPower
                  ? powerMode
                    ? `切到 ${MODE_LABELS[powerMode]}`
                    : "切换模式"
                  : "切换模式（不可用）"
              }
              disabled={!status || pending === "power" || !canSetPower}
              onClick={() => switchMode(powerMode === "performance" ? "balanced" : "performance")}
              menuLabel="选择性能模式"
              actions={POWER_MODE_ORDER.map((mode) => ({
                label: MODE_LABELS[mode],
                onSelect: () => switchMode(mode),
                disabled: mode === powerMode || !canSetPower,
              }))}
            />
          </>
        }
      />

      {hint ? (
        <Alert
          className="mt-4"
          variant={hint.tone === "error" ? "destructive" : hint.tone === "warn" ? "warning" : "success"}
          title={hint.text}
        />
      ) : null}

      {status && capabilities && (!canSetPower || !canSetKbd) ? (
        <Alert
          className="mt-4"
          variant="warning"
          title="部分能力当前不可用（如实标注，不做假成功）"
          description={capabilities.notes.join("；")}
        />
      ) : null}

      {error ? (
        <Alert
          className="mt-4"
          variant="destructive"
          title="读取 LegionAuto 状态失败"
          description={error}
          action={
            <Button variant="outline" size="sm" onClick={() => void refreshLegion()}>
              重试
            </Button>
          }
        />
      ) : null}

      <div className="kpi-grid mt-5">
        <StatCard
          icon={BatteryCharging}
          label="电源状态"
          value={
            status === null
              ? "—"
              : status.acOnline === null
                ? "未知"
                : status.acOnline
                  ? "接入电源"
                  : "电池供电"
          }
          hint={
            status?.batteryPercent != null ? `电量 ${status.batteryPercent}%` : "电量不可读"
          }
          badge={
            status === null ? "读取中" : status.acOnline ? "AC" : status.acOnline === false ? "BAT" : "N/A"
          }
          loading={loading}
        />
        <StatCard
          icon={powerMode ? MODE_ICON[powerMode] : Gauge}
          label="当前性能模式"
          value={powerMode ? rawModeName(status?.powerModeRaw ?? null) : "—"}
          hint={
            powerMode ? (status?.powerModeDetail ?? MODE_HINT[powerMode]) : "模式读数不可用"
          }
          badge={powerMode ? MODE_LABELS[powerMode] : "未知"}
          loading={loading}
        />
        <StatCard
          icon={Keyboard}
          label="键盘灯"
          value={status?.kbdLight.on ? KBD_BRIGHTNESS_LABELS[brightness] ?? "中" : "关闭"}
          hint="0 关 / 1 低 / 2 中 / 3 高"
          badge={status?.kbdLight.on ? "已点亮" : "熄灭"}
          loading={loading}
        />
        <StatCard
          icon={Activity}
          label="自动切换"
          value={autoRunning ? "运行中" : status ? "已暂停" : "—"}
          hint={`${enabledRules}/${rules.length} 条规则启用`}
          badge={autoRunning ? "已接管" : "手动"}
          loading={loading}
        />
      </div>

      <div className="split-grid mt-5">
        <div className="flex min-w-0 flex-col gap-4">
          <Card className="gap-0 p-0 shadow-sm">
            <div className="flex flex-col p-5">
              <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5">
                <h3 className="font-display min-w-0 flex-1 basis-40 text-base font-semibold leading-snug text-foreground">
                  自动化与驱动
                </h3>
                <Badge variant="outline" className="num">
                  {status?.version ?? "—"}
                </Badge>
              </div>
              <p className="mt-1.5 text-sm leading-relaxed text-muted-foreground">
                源仓库靠计划任务（锁屏/解锁/登录/电源变化各一个）+ 记录器进程驱动切换；这里把它们的健康度折成三行。
              </p>

              <div className="mt-4 flex flex-col">
                <StatusRow label="自动化总开关">
                  <Badge variant={autoRunning ? "secondary" : "outline"}>
                    {autoRunning ? "跟随规则切换" : "已暂停，规则不触发"}
                  </Badge>
                </StatusRow>
                <StatusRow label="当前判定">
                  <Badge variant="outline">
                    {status
                      ? status.powerModeRaw != null
                        ? `SmartFanMode = ${status.powerModeRaw}`
                        : "缓存值未知"
                      : "读取中"}
                  </Badge>
                </StatusRow>
                <StatusRow label="模式读数来源">
                  <Badge variant="outline" className="num" title={status?.powerModeDetail}>
                    {status?.powerModeSource ?? "—"}
                  </Badge>
                </StatusRow>
                <StatusRow label="管理员权限">
                  {status?.elevated ? (
                    <Badge variant="secondary" className="gap-1">
                      <CircleCheck className="size-3" />
                      已提权
                    </Badge>
                  ) : (
                    <Badge variant="destructive" className="gap-1">
                      <ShieldAlert className="size-3" />
                      未提权
                    </Badge>
                  )}
                </StatusRow>
                <StatusRow label="性能记录器">
                  <Badge variant={status?.samplerRunning ? "secondary" : "outline"}>
                    {status?.samplerRunning ? "运行中" : "未运行"}
                  </Badge>
                </StatusRow>
                <StatusRow label="数据目录">
                  <span className="num truncate text-xs text-muted-foreground">
                    {status?.dataDir ?? "—"}
                  </span>
                </StatusRow>
              </div>

              <div className="my-4 h-px w-full bg-border" />

              <div className="flex flex-wrap items-center gap-2">
                <span className="text-xs text-muted-foreground">计划任务</span>
                {(status?.tasks ?? []).map((task) => (
                  <Badge
                    key={task.name}
                    variant={task.exists ? "secondary" : "outline"}
                    className="gap-1"
                  >
                    {task.exists ? <Check className="size-3" /> : <CircleAlert className="size-3" />}
                    {task.label}
                  </Badge>
                ))}
                {status ? null : <Skeleton className="h-5 w-40" />}
              </div>

              <div className="mt-4 flex flex-wrap items-center gap-2">
                <Button
                  variant="outline"
                  size="sm"
                  className="gap-1.5"
                  disabled={busy || status?.elevated === true}
                  onClick={() => void setLegionElevated()}
                >
                  <ShieldAlert className="size-3.5" />
                  如何提权
                </Button>
                <Button
                  variant="ghost"
                  size="sm"
                  className="gap-1.5"
                  onClick={() => {
                    window.location.hash = hashForRoute("/legion-settings");
                  }}
                >
                  <Timer className="size-3.5" />
                  轮询间隔设置
                </Button>
              </div>
            </div>
          </Card>

          <Card className="gap-0 p-0 shadow-sm">
            <div className="flex flex-col p-5">
              <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5">
                <h3 className="font-display min-w-0 flex-1 basis-40 text-base font-semibold leading-snug text-foreground">
                  键盘灯
                </h3>
                <Switch
                  id="legion-kbd-switch"
                  aria-label="键盘灯开关"
                  checked={status?.kbdLight.on ?? false}
                  disabled={!status || pending === "kbd" || !canSetKbd}
                  onCheckedChange={(checked) => void setLegionKbdLight(checked, brightness)}
                />
              </div>
              <p className="mt-1.5 text-sm leading-relaxed text-muted-foreground">
                {canSetKbd
                  ? "通过厂商 KbdLightService 写入「开 / 关」与亮度档位。"
                  : "当前进程读不到厂商键盘灯通道：开关与档位只反映读数，点击不会假装成功。"}
              </p>

              <div className="mt-4 flex items-center gap-3">
                <Slider
                  aria-label="键盘灯亮度"
                  value={[brightness]}
                  min={0}
                  max={3}
                  step={1}
                  disabled={!status || !status.kbdLight.on || pending === "kbd" || !canSetKbd}
                  onValueChange={(next) => setBrightnessDraft(next[0] ?? 0)}
                  onValueCommit={(next) => {
                    setBrightnessDraft(null);
                    void setLegionKbdLight(true, next[0] ?? 0);
                  }}
                />
                <Badge variant="outline" className="num shrink-0">
                  {KBD_BRIGHTNESS_LABELS[brightness] ?? "关"}
                </Badge>
              </div>
              <div className="mt-2 flex justify-between text-xs text-muted-foreground">
                {KBD_BRIGHTNESS_LABELS.map((label) => (
                  <span key={label}>{label}</span>
                ))}
              </div>
            </div>
          </Card>
        </div>

        <div className="flex min-w-0 flex-col gap-4">
          <Card className="gap-0 p-0 shadow-sm">
            <div className="flex flex-col p-5">
              <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5">
                <h3 className="font-display min-w-0 flex-1 basis-40 text-base font-semibold leading-snug text-foreground">
                  今日使用
                </h3>
                <Badge variant="outline" className="num">
                  {stats ? `${stats.switches} 次切换` : "—"}
                </Badge>
              </div>

              <div className="mt-4 flex items-center gap-4">
                {stats ? (
                  <CircularProgress
                    value={topMode?.percent ?? 0}
                    size={92}
                    strokeWidth={8}
                    showLabel
                  />
                ) : (
                  <Skeleton className="size-[92px] rounded-full" />
                )}
                <div className="flex min-w-0 flex-col gap-1">
                  <span className="text-sm font-medium text-foreground">
                    {topMode ? topMode.name : "暂无记录"}
                  </span>
                  <span className="num text-2xl font-bold leading-none tracking-tight text-foreground">
                    {stats ? formatSpan(stats.totalSeconds) : "—"}
                  </span>
                  <span className="text-xs text-muted-foreground">
                    首次 {stats?.first ? formatClock(stats.first) : "—"} · 最后{" "}
                    {stats?.last ? formatClock(stats.last) : "—"}
                  </span>
                </div>
              </div>

              <div className="mt-4 flex flex-col gap-2.5">
                {(stats?.modes ?? []).map((mode) => (
                  <div key={mode.name} className="flex flex-col gap-1">
                    <div className="flex items-baseline gap-2">
                      <span className="min-w-0 flex-1 truncate text-xs text-muted-foreground">
                        {mode.name}
                      </span>
                      <span className="num text-xs text-muted-foreground">
                        {formatSpan(mode.seconds)}
                      </span>
                      <span className="num w-10 text-right text-xs text-foreground">
                        {mode.percent}%
                      </span>
                    </div>
                    <Progress value={mode.percent} />
                  </div>
                ))}
                {stats && stats.modes.length === 0 ? (
                  <p className="text-xs leading-relaxed text-muted-foreground">
                    今天还没有模式切换记录 —— 记录器运行后会自动记录每一次切换。
                  </p>
                ) : null}
                {stats ? null : <Skeleton className="h-10 w-full" />}
              </div>

              {stats && stats.staleHours >= 12 ? (
                <Alert
                  className="mt-4"
                  variant="warning"
                  title={`最后一段已 ${Math.round(stats.staleHours)} 小时未更新`}
                  description="记录器可能已停止，最后一段的时长仅算到当前时间，不代表真实使用。"
                />
              ) : null}
            </div>
          </Card>

          <TileGroup
            label="最近事件"
            description={`${todayKey} · 模拟与环境事件合并展示`}
          >
            {recentEvents.length === 0 ? (
              <Tile
                icon={<CircleAlert />}
                title={loading ? "正在读取事件…" : "今天还没有事件"}
                subtitle={
                  loading ? "首次加载约 1 秒" : "记录器运行后，模式切换、插拔电源都会出现在这里"
                }
              />
            ) : (
              recentEvents.map((event) => <RecentEventTile key={event.id} event={event} />)
            )}
            <Tile
              icon={<ArrowRight />}
              title="打开事件时间线"
              subtitle="按天查看每次切换的电源、电量、风扇与来源"
              onPress={() => {
                window.location.hash = hashForRoute("/legion-history");
              }}
            />
          </TileGroup>
        </div>
      </div>

      {settings ? (
        <p className="mt-4 text-xs leading-relaxed text-muted-foreground">
          轮询间隔 {Math.round(settings.pollMs / 1000)} 秒 · 历史保留{" "}
          {settings.historyRetentionDays === 0
            ? "永久"
            : `${settings.historyRetentionDays} 天`}{" "}
          · 数据由{" "}
          <span className="num">legion_* 命令</span>{" "}
          提供
        </p>
      ) : null}
    </div>
  );
}

interface StatCardProps {
  icon: LucideIcon;
  label: string;
  value: string;
  hint: string;
  badge: string;
  loading: boolean;
}

/** 页内组合（与 overview-page.tsx 的 MetricCard 同一写法），不是新的 UI 组件。 */
function StatCard({ icon: Icon, label, value, hint, badge, loading }: StatCardProps) {
  return (
    <Card className="min-w-0 gap-0 p-0 shadow-sm">
      <div className="flex flex-col p-4">
        <div className="flex items-center gap-2">
          <Icon className="size-4 shrink-0 text-muted-foreground" />
          <span className="min-w-0 flex-1 truncate text-sm text-muted-foreground">{label}</span>
          <Badge variant="outline" className="shrink-0">
            {badge}
          </Badge>
        </div>
        {loading ? (
          <Skeleton className="mt-3 h-7 w-20" />
        ) : (
          <span className="num mt-3 truncate text-2xl font-bold leading-none tracking-tight text-foreground">
            {value}
          </span>
        )}
        <span className="mt-1.5 truncate text-xs text-muted-foreground">{hint}</span>
      </div>
    </Card>
  );
}

interface StatusRowProps {
  label: string;
  children: React.ReactNode;
}

function StatusRow({ label, children }: StatusRowProps) {
  return (
    <div className="flex min-h-9 flex-wrap items-center gap-x-3 gap-y-1 border-b border-border/60 py-1.5 last:border-b-0">
      <span className="w-24 shrink-0 text-xs text-muted-foreground">{label}</span>
      <div className="flex min-w-0 flex-1 items-center justify-end gap-2">{children}</div>
    </div>
  );
}

function RecentEventTile({ event }: { event: LegionEventRecord }) {
  const mode = modeFromName(event.to);
  const Icon = mode ? MODE_ICON[mode] : Power;
  const fromText = event.from ?? "启动";
  return (
    <Tile
      icon={<Icon />}
      title={
        <span className="flex min-w-0 items-center gap-1.5">
          <span className="num text-xs text-muted-foreground">{formatShort(event.at)}</span>
          <span className="truncate">
            {fromText} → {event.to}
          </span>
        </span>
      }
      subtitle={
        <span className="num">
          {event.power === "AC" ? "AC" : event.power === "BAT" ? "电池" : "电源未知"}
          {event.battery != null ? ` ${event.battery}%` : ""}
          {` · 风扇 ${event.fan1 ?? "–"} / ${event.fan2 ?? "–"}`}
          {` · ${event.source}`}
        </span>
      }
      suffix={<ArrowRight className="size-4" />}
      onPress={() => {
        window.location.hash = hashForRoute("/legion-history");
      }}
    />
  );
}


export const route: PageMeta = {
  path: "/legion",
  title: "LegionAuto 总览",
  icon: "LayoutDashboard",
  group: "主导航",
  app: "legion",
  order: 10,
  desc: "当前电源状态、性能模式、键盘灯与自动切换总览",
  status: "core",
  edition: "suite",
};

export default function LegionOverviewRoute() {
  return <LegionOverviewPage />;
}



