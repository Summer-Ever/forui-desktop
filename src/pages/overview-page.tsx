import {
  Bell,
  Check,
  ChevronRight,
  CircleAlert,
  Layers,
  Plus,
  RefreshCw,
  Settings as SettingsIcon,
  Sparkles,
  Terminal,
  type LucideIcon,
} from "lucide-react";

import { SectionHeader } from "@/components/section-header";
import { Tile, TileGroup } from "@/components/tile";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { notify } from "@/lib/notify";

interface OverviewPageProps {
  onNavigateToWorkspace: () => void;
}

const RECENT_ACTIVITY = [
  {
    icon: Check,
    title: "Windows 横屏窗口初始化",
    subtitle: "默认尺寸 1280 × 720",
  },
  {
    icon: Layers,
    title: "FSidebar 侧边导航装配",
    subtitle: "支持分组与吸顶页脚",
  },
  {
    icon: SettingsIcon,
    title: "FTheme 桌面主题注入",
    subtitle: "Neutral Light / Dark Desktop",
  },
] as const;

export function OverviewPage({ onNavigateToWorkspace }: OverviewPageProps) {
  return (
    <div className="page-pad h-full overflow-y-auto">
      <SectionHeader
        title="系统概览"
        subtitle="适用于 Windows 横屏桌面端的多栏信息布局骨架 ← 热重载已生效"
        trailing={
          <>
            <Button
              variant="outline"
              size="sm"
              className="gap-1.5"
              onClick={() =>
                notify({
                  icon: <Check className="size-3.5" />,
                  title: "数据已同步",
                  description: "所有本地模块状态均已是最新版本。",
                })
              }
            >
              <RefreshCw className="size-3.5" />
              刷新状态
            </Button>
            <Button
              size="sm"
              className="gap-1.5"
              onClick={() => {
                onNavigateToWorkspace();
                notify({
                  icon: <Plus className="size-3.5" />,
                  title: "已切换到工作区",
                  description: "在左侧表单填写标题即可创建新的桌面任务。",
                });
              }}
            >
              <Plus className="size-3.5" />
              新建任务
            </Button>
          </>
        }
      />

      {/* Row 1 — landscape KPI cards (4 / 2 / 1 columns, see .kpi-grid) */}
      <div className="kpi-grid mt-5">
        <MetricCard
          icon={Layers}
          label="活跃模块"
          value="12"
          badgeText="运行中"
          badgeVariant="secondary"
        />
        <MetricCard
          icon={Terminal}
          label="本周构建"
          value="48"
          badgeText="+14%"
          badgeVariant="outline"
        />
        <MetricCard
          icon={Bell}
          label="待处理项"
          value="3"
          badgeText="需关注"
          badgeVariant="default"
        />
        <MetricCard
          icon={Sparkles}
          label="平均响应"
          value="18 ms"
          badgeText="正常"
          badgeVariant="secondary"
        />
      </div>

      {/* Row 2 — progress & alert, activity */}
      <div className="split-grid mt-5">
        <div className="flex min-w-0 flex-col gap-4">
          <Card className="gap-0 p-0 shadow-sm">
            <div className="flex flex-col p-5">
              <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5">
                <h3 className="font-display min-w-0 flex-1 basis-40 text-base font-semibold leading-snug text-foreground">
                  当前发布周期进度
                </h3>
                <Badge variant="outline" className="num">
                  72%
                </Badge>
              </div>
              <p className="mt-1.5 text-sm leading-relaxed text-muted-foreground">
                已完成桌面端主题适配与核心导航骨架，剩余测试验证阶段。
              </p>

              <div className="mt-4 h-2 w-full overflow-hidden rounded-full bg-primary/15">
                <div
                  className="h-full rounded-full bg-primary transition-[width] duration-300"
                  style={{ width: "72%" }}
                />
              </div>

              <div className="my-4 h-px w-full bg-border" />

              <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
                <span className="shrink-0 text-sm text-muted-foreground">
                  后台同步任务
                </span>
                <div className="relative h-1.5 min-w-[80px] flex-1 overflow-hidden rounded-full bg-primary/15">
                  <div className="forui-indeterminate absolute inset-y-0 left-0 w-1/3 rounded-full bg-primary" />
                </div>
              </div>
            </div>
          </Card>

          <div className="flex items-start gap-3 rounded-lg bg-card p-4">
            <CircleAlert className="mt-0.5 size-4 shrink-0 text-foreground/70" />
            <div className="flex min-w-0 flex-col gap-0.5">
              <span className="text-sm font-medium text-foreground">
                Forui 设计规范已启用
              </span>
              <span className="text-xs leading-relaxed text-muted-foreground">
                所有页面均基于 context.theme
                颜色与排版令牌构建，支持浅色与深色桌面主题实时切换。
              </span>
            </div>
          </div>
        </div>

        <div className="min-w-0">
          <TileGroup label="最近动态" description="点击条目可触发通知反馈">
            {RECENT_ACTIVITY.map((item) => {
              const Icon = item.icon;
              return (
                <Tile
                  key={item.title}
                  icon={<Icon />}
                  title={item.title}
                  subtitle={item.subtitle}
                  suffix={<ChevronRight className="size-4" />}
                  onPress={() =>
                    notify({
                      icon: <Sparkles className="size-3.5" />,
                      title: item.title,
                      description: "已在概览面板查看该条目详情。",
                    })
                  }
                />
              );
            })}
          </TileGroup>
        </div>
      </div>
    </div>
  );
}

interface MetricCardProps {
  icon: LucideIcon;
  label: string;
  value: string;
  badgeText: string;
  badgeVariant: "default" | "secondary" | "outline";
}

function MetricCard({
  icon: Icon,
  label,
  value,
  badgeText,
  badgeVariant,
}: MetricCardProps) {
  return (
    <Card className="min-w-0 gap-0 p-0 shadow-sm">
      <div className="flex flex-col p-4">
        <div className="flex items-center gap-2">
          <Icon className="size-4 shrink-0 text-muted-foreground" />
          <span className="min-w-0 flex-1 truncate text-sm text-muted-foreground">
            {label}
          </span>
          <Badge variant={badgeVariant} className="shrink-0">
            {badgeText}
          </Badge>
        </div>
        <span className="num mt-3 text-2xl font-bold leading-none tracking-tight text-foreground">
          {value}
        </span>
      </div>
    </Card>
  );
}

export const route: import("@/lib/page-meta").PageMeta = { path: "/overview", title: "概览", icon: "LayoutDashboard", group: "主导航", order: 10, desc: "关键指标、任务进度与系统状态一览", status: "core", edition: "suite" };

/** Registry adapter: the shell mounts pages without props. */
export default function OverviewRoute() {
  return (
    <OverviewPage
      onNavigateToWorkspace={() => {
        window.location.hash = "/workspace";
      }}
    />
  );
}
