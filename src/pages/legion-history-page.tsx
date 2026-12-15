/**
 * 页面：LegionAuto 事件时间线与运行日志 —— 对应源仓库托盘面板 HistoryView + LogView。
 * 表头沿用源程序 CSV 的列：时间 / 事件 / 原模式 / 新模式 / 电源 / 电量% / 风扇 / 前台进程 / 来源。
 */

import {
  Clock,
  Download,
  FileClock,
  History,
  RefreshCw,
  ScrollText,
  Timer,
} from "lucide-react";
import * as React from "react";

import { DataTable } from "@/components/data-table/data-table";
import { TablePagination } from "@/components/data-table/table-pagination";
import { TableToolbar } from "@/components/data-table/table-toolbar";
import type { DataTableColumn, SortState, TableDensity } from "@/components/data-table/types";
import { SectionHeader } from "@/components/section-header";
import { Alert } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { DatePicker } from "@/components/ui/date-picker";
import { ScrollArea } from "@/components/ui/scroll-area";
import { SegmentedControl } from "@/components/ui/segmented";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { hashForRoute } from "@/lib/navigation";
import type { PageMeta } from "@/lib/page-meta";

import {
  addDays,
  clockOfDay,
  dayKeyOf,
  eventsForDay,
  formatClock,
  formatShort,
  formatSpan,
  refreshLegion,
  refreshLegionLogs,
  setLegionDay,
  useLegion,
  useLegionPolling,
} from "@/apps/legion";
import type { LegionEventRecord } from "@/apps/legion";

const PAGE_SIZE_OPTIONS = [10, 20, 50];

export function LegionHistoryPage() {
  const { events, stats, logs, day, eventsLoading, loading, refreshing, error, pending } = useLegion();
  useLegionPolling();

  const [query, setQuery] = React.useState("");
  const [powerFilter, setPowerFilter] = React.useState("all");
  const [modeFilter, setModeFilter] = React.useState("all");
  const [sort, setSort] = React.useState<SortState | null>({ key: "at", direction: "desc" });
  const [density, setDensity] = React.useState<TableDensity>("standard");
  const [page, setPage] = React.useState(1);
  const [pageSize, setPageSize] = React.useState(10);

  const todayKey = dayKeyOf(new Date());
  const yesterdayKey = dayKeyOf(addDays(new Date(), -1));

  // store 保存的是全部历史事件；历史页必须先在本地时区按所选日期筛出当天事件，
  // 否则表格、筛选选项、行数与“最近一条”会串到其它日期。
  const dayEvents = React.useMemo(() => eventsForDay(events, day), [events, day]);

  const modeOptions = React.useMemo(() => {
    const names = new Set(dayEvents.map((event) => event.to));
    return ["all", ...[...names].sort()];
  }, [dayEvents]);

  const filtered = React.useMemo(() => {
    const needle = query.trim().toLowerCase();
    return dayEvents.filter((event) => {
      if (powerFilter !== "all" && event.power !== powerFilter) return false;
      if (modeFilter !== "all" && event.to !== modeFilter) return false;
      if (needle === "") return true;
      return [event.proc, event.title, event.source, event.from ?? "", event.to]
        .join(" ")
        .toLowerCase()
        .includes(needle);
    });
  }, [dayEvents, modeFilter, powerFilter, query]);

  const sorted = React.useMemo(() => {
    if (!sort) return filtered;
    const { key, direction } = sort;
    const factor = direction === "asc" ? 1 : -1;
    return [...filtered].sort((left, right) => {
      const a = sortString(left, key);
      const b = sortString(right, key);
      return a.localeCompare(b) * factor;
    });
  }, [filtered, sort]);

  const pageCount = Math.max(1, Math.ceil(sorted.length / pageSize));
  const safePage = Math.min(page, pageCount);
  const pageRows = sorted.slice((safePage - 1) * pageSize, safePage * pageSize);

  React.useEffect(() => {
    setPage(1);
  }, [query, powerFilter, modeFilter, pageSize, day]);

  const columns: DataTableColumn<LegionEventRecord>[] = [
    {
      key: "at",
      header: "时间",
      width: 96,
      sortValue: (row) => row.at,
      cell: (row) => <span className="num">{clockOfDay(row.at)}</span>,
    },
    {
      key: "kind",
      header: "事件",
      width: 84,
      sortValue: (row) => row.kind,
      cell: (row) => (
        <Badge variant={row.kind === "switch" ? "secondary" : "outline"}>
          {row.kind === "switch" ? "切换" : row.kind === "start" ? "启动" : "停止"}
        </Badge>
      ),
    },
    {
      key: "from",
      header: "原模式",
      width: 110,
      sortValue: (row) => row.from ?? "",
      cell: (row) => (
        <span className="text-muted-foreground">{row.from ?? "—"}</span>
      ),
    },
    {
      key: "to",
      header: "新模式",
      width: 110,
      sortValue: (row) => row.to,
      cell: (row) => <span className="font-medium">{row.to}</span>,
    },
    {
      key: "power",
      header: "电源",
      width: 76,
      sortValue: (row) => row.power ?? "",
      cell: (row) => (
        <Badge variant="outline">{row.power === "AC" ? "AC" : row.power === "BAT" ? "电池" : "—"}</Badge>
      ),
    },
    {
      key: "battery",
      header: "电量%",
      width: 72,
      align: "right",
      sortValue: (row) => row.battery ?? -1,
      cell: (row) => <span className="num">{row.battery ?? "—"}</span>,
    },
    {
      key: "fan",
      header: "风扇 1 / 2",
      width: 116,
      align: "right",
      sortValue: (row) => row.fan1 ?? -1,
      cell: (row) => (
        <span className="num text-muted-foreground">
          {row.fan1 ?? "—"} / {row.fan2 ?? "—"}
        </span>
      ),
    },
    {
      key: "proc",
      header: "前台进程",
      width: 200,
      sortValue: (row) => row.proc,
      cell: (row) => (
        <div className="flex min-w-0 flex-col">
          <span className="num truncate">{row.proc || "—"}</span>
          {row.title ? (
            <span className="truncate text-xs text-muted-foreground">{row.title}</span>
          ) : null}
        </div>
      ),
    },
    {
      key: "source",
      header: "来源",
      width: 180,
      sortValue: (row) => row.source,
      cell: (row) => <span className="truncate text-muted-foreground">{row.source}</span>,
    },
  ];

  return (
    <div className="page-pad h-full overflow-y-auto">
      <SectionHeader
        title="LegionAuto 事件与日志"
        subtitle="记录器每次切换都会写一行 CSV；这里按天回放，并展示日志末尾若干行。"
        trailing={
          <>
            <Badge variant={refreshing ? "outline" : "secondary"} className="num">
              {refreshing ? "同步中" : `${dayEvents.length} 行`}
            </Badge>
            <Button
              variant="outline"
              size="sm"
              className="gap-1.5"
              disabled={pending !== null}
              onClick={() => void refreshLegion()}
            >
              <RefreshCw className="size-3.5" />
              刷新
            </Button>
          </>
        }
      />

      {error ? (
        <Alert
          className="mt-4"
          variant="destructive"
          title="读取事件失败"
          description={error}
          action={
            <Button variant="outline" size="sm" onClick={() => void refreshLegion()}>
              重试
            </Button>
          }
        />
      ) : null}

      <div className="kpi-grid mt-5">
        <SummaryCard
          icon={History}
          label="这一天切换"
          value={stats ? `${stats.switches} 次` : "—"}
          hint={stats ? `共 ${stats.records} 条记录` : "读取中"}
        />
        <SummaryCard
          icon={Timer}
          label="使用时长"
          value={stats ? formatSpan(stats.totalSeconds) : "—"}
          hint={stats?.staleHours ? `最后一段 ${Math.round(stats.staleHours)} 小时未更新` : "分段累加"}
        />
        <SummaryCard
          icon={Clock}
          label="首条 / 末条"
          value={stats?.first ? formatClock(stats.first) : "—"}
          hint={stats?.last ? `末条 ${formatClock(stats.last)}` : "当天无记录"}
        />
        <SummaryCard
          icon={FileClock}
          label="记录器"
          value={loading ? "…" : logs.length > 0 ? "有日志" : "无日志"}
          hint={`日志末尾 ${logs.length} 行`}
        />
      </div>

      <div className="mt-5 flex flex-wrap items-end gap-3">
        <div className="w-44">
          <DatePicker
            label="日期"
            value={day}
            max={todayKey}
            onValueChange={(value) => {
              if (value) void setLegionDay(value);
            }}
          />
        </div>
        <Button
          variant={day === todayKey ? "secondary" : "outline"}
          size="sm"
          onClick={() => void setLegionDay(todayKey)}
        >
          今天
        </Button>
        <Button
          variant={day === yesterdayKey ? "secondary" : "outline"}
          size="sm"
          onClick={() => void setLegionDay(yesterdayKey)}
        >
          昨天
        </Button>
        <div className="min-w-0 flex-1" />
        {stats ? (
          <div className="flex flex-wrap items-center gap-2">
            {stats.modes.slice(0, 3).map((mode) => (
              <Badge key={mode.name} variant="outline" className="num">
                {mode.name} {mode.percent}%
              </Badge>
            ))}
          </div>
        ) : null}
      </div>

      <Tabs defaultValue="timeline" className="mt-4">
        <TabsList>
          <TabsTrigger value="timeline" className="gap-1.5">
            <History className="size-3.5" />
            事件时间线
          </TabsTrigger>
          <TabsTrigger value="logs" className="gap-1.5">
            <ScrollText className="size-3.5" />
            运行日志
          </TabsTrigger>
        </TabsList>

        <TabsContent value="timeline">
          <Card className="gap-0 p-0 shadow-sm">
            <TableToolbar
              query={query}
              onQueryChange={setQuery}
              placeholder="搜索前台进程、窗口标题或来源"
              searchLabel="搜索事件"
              filters={
                <>
                  <div className="w-32">
                    <Select value={powerFilter} onValueChange={setPowerFilter}>
                      <SelectTrigger className="h-8" aria-label="电源筛选">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="all">全部电源</SelectItem>
                        <SelectItem value="AC">接入电源</SelectItem>
                        <SelectItem value="BAT">电池供电</SelectItem>
                      </SelectContent>
                    </Select>
                  </div>
                  <div className="w-36">
                    <Select value={modeFilter} onValueChange={setModeFilter}>
                      <SelectTrigger className="h-8" aria-label="目标模式筛选">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        {modeOptions.map((name) => (
                          <SelectItem key={name} value={name}>
                            {name === "all" ? "全部模式" : name}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </div>
                </>
              }
              actions={
                <>
                  <SegmentedControl
                    label="行高"
                    size="sm"
                    value={density}
                    onValueChange={(value) => setDensity(value as TableDensity)}
                    options={[
                      { value: "compact", label: "紧凑" },
                      { value: "standard", label: "标准" },
                    ]}
                  />
                  <Button
                    variant="outline"
                    size="sm"
                    className="gap-1.5"
                    onClick={() => {
                      window.location.hash = hashForRoute("/legion-settings");
                    }}
                  >
                    <Download className="size-3.5" />
                    导出与清理在设置页
                  </Button>
                </>
              }
            />

            <div className="px-4 pb-2 pt-2">
              <DataTable
                columns={columns}
                rows={pageRows}
                rowKey={(row) => row.id}
                sort={sort}
                onSortChange={setSort}
                density={density}
                status={eventsLoading ? "loading" : "ready"}
                emptyTitle="这一天还没有记录"
                emptyDescription="记录器运行后，锁屏、插拔电源与手动切换都会写进 CSV。"
                emptyAction={
                  <Button variant="outline" size="sm" onClick={() => void setLegionDay(todayKey)}>
                    回到今天
                  </Button>
                }
                caption="LegionAuto 模式切换事件"
              />
            </div>

            <TablePagination
              page={safePage}
              pageSize={pageSize}
              total={sorted.length}
              pageSizeOptions={PAGE_SIZE_OPTIONS}
              onPageChange={setPage}
              onPageSizeChange={setPageSize}
            />
          </Card>
        </TabsContent>

        <TabsContent value="logs">
          <Card className="gap-0 p-0 shadow-sm">
            <div className="flex flex-wrap items-center gap-2 border-b border-border px-4 py-3">
              <h3 className="font-display min-w-0 flex-1 text-sm font-semibold text-foreground">
                运行日志（末尾若干行）
              </h3>
              <Badge variant="outline" className="num">
                {logs.length} 行
              </Badge>
              <Button
                variant="outline"
                size="sm"
                className="gap-1.5"
                onClick={() => void refreshLegionLogs()}
              >
                <RefreshCw className="size-3.5" />
                重新读取
              </Button>
            </div>
            <ScrollArea maxHeight={420} className="px-4 py-3">
              {logs.length === 0 ? (
                <p className="text-sm text-muted-foreground">
                  （暂无日志）记录器与托盘进程启动后会往 legion-auto.log 追加内容。
                </p>
              ) : (
                <div className="flex flex-col gap-1">
                  {logs.map((line) => (
                    <div key={line.id} className="flex items-start gap-2 text-xs">
                      <span className="num shrink-0 text-muted-foreground">
                        {formatClock(line.at)}
                      </span>
                      <Badge
                        variant={
                          line.level === "error"
                            ? "destructive"
                            : line.level === "warn"
                              ? "outline"
                              : "secondary"
                        }
                        className="shrink-0"
                      >
                        {line.level}
                      </Badge>
                      <span className="shrink-0 text-muted-foreground">{line.scope}</span>
                      <span className="min-w-0 break-all text-foreground">{line.message}</span>
                    </div>
                  ))}
                </div>
              )}
            </ScrollArea>
            <div className="px-4 pb-4">
              <Alert
                variant="info"
                title="只读取日志末尾若干行"
                description="日志超过 1 MB 会自动轮转到 legion-auto.log.1；行数可在设置页调整。"
              />
            </div>
          </Card>
        </TabsContent>
      </Tabs>

      <p className="mt-4 text-xs leading-relaxed text-muted-foreground">
        最近一条：{dayEvents.length > 0 ? formatShort(dayEvents[dayEvents.length - 1]?.at) : "—"} ·
        数据目录与 CSV 由后端 <span className="num">legion_history_day</span> 提供
      </p>
    </div>
  );
}

function sortString(row: LegionEventRecord, key: string): string {
  if (key === "at") return row.at;
  if (key === "battery") return String(row.battery ?? -1).padStart(4, "0");
  if (key === "fan") return String(row.fan1 ?? -1).padStart(6, "0");
  return String((row as unknown as Record<string, unknown>)[key] ?? "");
}

interface SummaryCardProps {
  icon: React.ComponentType<{ className?: string }>;
  label: string;
  value: string;
  hint: string;
}

function SummaryCard({ icon: Icon, label, value, hint }: SummaryCardProps) {
  return (
    <Card className="min-w-0 gap-0 p-0 shadow-sm">
      <div className="flex flex-col p-4">
        <div className="flex items-center gap-2">
          <Icon className="size-4 shrink-0 text-muted-foreground" />
          <span className="min-w-0 flex-1 truncate text-sm text-muted-foreground">{label}</span>
        </div>
        <span className="num mt-3 truncate text-xl font-bold leading-none tracking-tight text-foreground">
          {value}
        </span>
        <span className="mt-1.5 truncate text-xs text-muted-foreground">{hint}</span>
      </div>
    </Card>
  );
}


export const route: PageMeta = {
  path: "/legion-history",
  title: "LegionAuto 事件",
  icon: "ScrollText",
  group: "主导航",
  app: "legion",
  parent: "/legion",
  order: 30,
  desc: "按天回放模式切换事件与运行日志",
  status: "core",
};

export default function LegionHistoryRoute() {
  return <LegionHistoryPage />;
}




