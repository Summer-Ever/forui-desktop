/**
 * 任务队列页：进度、状态流转、内联日志与批量操作。
 * 定时器只在挂载期间运行，并在 unmount 时清理；取消操作使用页内确认条，不用弹窗。
 * 何时可删：若产品没有长任务队列，删除本页与 data-table 目录无关，仅需移除路由注册。
 */

import * as React from "react";
import {
  Ban,
  ChevronDown,
  CircleCheck,
  ListChecks,
  Pause,
  Play,
  Plus,
  Terminal,
  Trash2,
} from "lucide-react";

import { BulkBar } from "@/components/data-table/bulk-bar";
import { SectionHeader } from "@/components/section-header";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Switch } from "@/components/ui/switch";
import { notify } from "@/lib/notify";
import { cn } from "@/lib/utils";

export const route = {
  path: "/tasks",
  title: "任务队列",
  icon: "ListChecks",
  group: "示例",
  order: 12,
  desc: "长任务进度与内联日志：开始/暂停/取消、批量操作与完成态",
  status: "keep",
  edition: "suite",
} as const;

/* ------------------------------------------------------------------ */
/* 模型                                                                */
/* ------------------------------------------------------------------ */

type TaskStatus = "pending" | "running" | "paused" | "done" | "cancelled";

interface Task {
  id: string;
  name: string;
  status: TaskStatus;
  progress: number;
  elapsedMs: number;
  logs: string[];
}

const MAX_LOG_LINES = 200;
const TICK_MS = 500;

const STATUS_META: Record<
  TaskStatus,
  { label: string; variant: "default" | "secondary" | "outline" | "destructive" }
> = {
  pending: { label: "待开始", variant: "outline" },
  running: { label: "运行中", variant: "default" },
  paused: { label: "已暂停", variant: "secondary" },
  done: { label: "已完成", variant: "secondary" },
  cancelled: { label: "已取消", variant: "destructive" },
};

const TIME_FORMAT = new Intl.DateTimeFormat("zh-CN", {
  hour: "2-digit",
  minute: "2-digit",
  second: "2-digit",
  hour12: false,
});

function stamp(): string {
  return TIME_FORMAT.format(new Date());
}

function formatElapsed(milliseconds: number): string {
  const totalSeconds = Math.floor(milliseconds / 1000);
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  if (minutes === 0) return `${totalSeconds} 秒`;
  return `${minutes} 分 ${String(seconds).padStart(2, "0")} 秒`;
}

function progressLog(progress: number): string {
  if (progress < 20) return "建立连接并校验凭证";
  if (progress < 40) return "拉取增量数据 128 条";
  if (progress < 60) return "写入索引并校验校验和";
  if (progress < 80) return "生成结果分片 3/4";
  if (progress < 100) return "合并结果并清理临时文件";
  return "提交事务";
}

const INITIAL_TASKS: Task[] = [
  {
    id: "task-import",
    name: "导入 4 月销售数据",
    status: "running",
    progress: 42,
    elapsedMs: 12_400,
    logs: [
      `${stamp()} 建立连接并校验凭证`,
      `${stamp()} 拉取增量数据 128 条`,
      `${stamp()} 写入索引并校验校验和`,
      `${stamp()} 进度 42% · 生成结果分片 3/4`,
    ],
  },
  {
    id: "task-report",
    name: "生成周报快照",
    status: "paused",
    progress: 65,
    elapsedMs: 8_900,
    logs: [
      `${stamp()} 开始执行`,
      `${stamp()} 汇总 5 个数据源`,
      `${stamp()} 已暂停（等待配额释放）`,
    ],
  },
  {
    id: "task-scan",
    name: "依赖漏洞扫描",
    status: "pending",
    progress: 0,
    elapsedMs: 0,
    logs: [`${stamp()} 已排队，等待执行`],
  },
  {
    id: "task-cache",
    name: "清理过期缓存",
    status: "done",
    progress: 100,
    elapsedMs: 31_200,
    logs: [
      `${stamp()} 开始执行`,
      `${stamp()} 扫描 4 个缓存分片`,
      `${stamp()} 任务完成，释放 128 MB`,
    ],
  },
  {
    id: "task-archive",
    name: "归档旧附件",
    status: "cancelled",
    progress: 18,
    elapsedMs: 2_600,
    logs: [`${stamp()} 开始执行`, `${stamp()} 用户取消，保留已迁移数据`],
  },
];

function createInitialTasks(): Task[] {
  return INITIAL_TASKS.map((task) => ({ ...task, logs: [...task.logs] }));
}

/* ------------------------------------------------------------------ */
/* 内联日志                                                            */
/* ------------------------------------------------------------------ */

interface LogPanelProps {
  lines: string[];
  autoScroll: boolean;
  onToggleAutoScroll: (checked: boolean) => void;
}

function LogPanel({ lines, autoScroll, onToggleAutoScroll }: LogPanelProps) {
  const scrollRef = React.useRef<HTMLDivElement>(null);

  React.useEffect(() => {
    const element = scrollRef.current;
    if (element && autoScroll) {
      element.scrollTop = element.scrollHeight;
    }
  }, [lines, autoScroll]);

  return (
    <div className="border-t border-border px-4 py-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="flex items-center gap-1.5 text-xs text-muted-foreground">
          <Terminal className="size-3.5" aria-hidden="true" />
          内联日志 · 最多保留 {MAX_LOG_LINES} 行
        </p>
        <label className="flex items-center gap-2 text-xs text-muted-foreground">
          自动滚动
          <Switch
            checked={autoScroll}
            onCheckedChange={onToggleAutoScroll}
            aria-label="自动滚动日志"
          />
        </label>
      </div>
      <div
        ref={scrollRef}
        className="mt-2 max-h-48 overflow-y-auto rounded-lg bg-background p-2 font-mono text-xs leading-relaxed"
        aria-live="off"
      >
        {lines.length === 0 ? (
          <p className="px-1 text-muted-foreground">暂无日志</p>
        ) : (
          <ol className="space-y-0.5">
            {lines.map((line, index) => (
              <li
                key={`${index}-${line}`}
                className="whitespace-pre-wrap break-all text-muted-foreground"
              >
                {line}
              </li>
            ))}
          </ol>
        )}
      </div>
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* 页面                                                                */
/* ------------------------------------------------------------------ */

export default function TasksPage() {
  const [tasks, setTasks] = React.useState<Task[]>(createInitialTasks);
  const [selected, setSelected] = React.useState<ReadonlySet<string>>(
    () => new Set<string>(),
  );
  const [expanded, setExpanded] = React.useState<ReadonlySet<string>>(
    () => new Set(["task-import"]),
  );
  const [autoScrollMap, setAutoScrollMap] = React.useState<
    Record<string, boolean>
  >({});
  const [cancelTarget, setCancelTarget] = React.useState<string | null>(null);
  const taskCounter = React.useRef(1);

  /* 定时推进运行中的任务；卸载时清理，避免内存泄漏与卸载后 setState */
  React.useEffect(() => {
    const timer = window.setInterval(() => {
      setTasks((previous) => {
        let changed = false;
        const next = previous.map((task) => {
          if (task.status !== "running") return task;
          changed = true;
          const step = 1 + Math.floor(Math.random() * 3);
          const progress = Math.min(100, task.progress + step);
          const elapsedMs = task.elapsedMs + TICK_MS;
          const logs = [
            ...task.logs,
            `${stamp()} 进度 ${progress}% · ${progressLog(progress)}`,
          ].slice(-MAX_LOG_LINES);

          if (progress >= 100) {
            logs.push(`${stamp()} 任务完成，用时 ${formatElapsed(elapsedMs)}`);
            return {
              ...task,
              status: "done" as TaskStatus,
              progress: 100,
              elapsedMs,
              logs: logs.slice(-MAX_LOG_LINES),
            };
          }
          return { ...task, progress, elapsedMs, logs };
        });
        return changed ? next : previous;
      });
    }, TICK_MS);

    return () => window.clearInterval(timer);
  }, []);

  /* 任务被移除后同步清理选择，避免批量操作作用到不存在的 id */
  React.useEffect(() => {
    setSelected((previous) => {
      const ids = new Set(tasks.map((task) => task.id));
      const next = new Set(
        [...previous].filter((id) => ids.has(id)),
      );
      return next.size === previous.size ? previous : next;
    });
  }, [tasks]);

  const runningCount = tasks.filter((task) => task.status === "running").length;
  const doneCount = tasks.filter((task) => task.status === "done").length;
  const endedCount = tasks.filter(
    (task) => task.status === "done" || task.status === "cancelled",
  ).length;
  const allEnded = tasks.length > 0 && endedCount === tasks.length;
  const allSelected =
    tasks.length > 0 && tasks.every((task) => selected.has(task.id));
  const someSelected =
    !allSelected && tasks.some((task) => selected.has(task.id));

  const appendLog = (task: Task, line: string): string[] =>
    [...task.logs, `${stamp()} ${line}`].slice(-MAX_LOG_LINES);

  const setStatus = (id: string, status: TaskStatus, line: string) => {
    setTasks((previous) =>
      previous.map((task) =>
        task.id === id
          ? { ...task, status, logs: appendLog(task, line) }
          : task,
      ),
    );
  };

  const startTask = (task: Task) =>
    setStatus(task.id, "running", "开始执行");
  const pauseTask = (task: Task) => setStatus(task.id, "paused", "已暂停");
  const resumeTask = (task: Task) =>
    setStatus(task.id, "running", "继续执行");

  const restartTask = (task: Task) => {
    setTasks((previous) =>
      previous.map((current) =>
        current.id === task.id
          ? {
              ...current,
              status: "running",
              progress: 0,
              elapsedMs: 0,
              logs: appendLog(current, "重新开始，进度归零"),
            }
          : current,
      ),
    );
    setExpanded((previous) => new Set(previous).add(task.id));
  };

  const confirmCancel = (task: Task) => {
    setStatus(task.id, "cancelled", "任务已取消");
    setCancelTarget(null);
    notify({
      title: "任务已取消",
      description: `「${task.name}」保留已产生的日志，进度不再推进。`,
      destructive: true,
    });
  };

  const toggleRow = (id: string) => {
    setSelected((previous) => {
      const next = new Set(previous);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const toggleAll = () => {
    setSelected(() =>
      allSelected ? new Set<string>() : new Set(tasks.map((task) => task.id)),
    );
  };

  const batchPause = () => {
    const targets = tasks.filter(
      (task) => selected.has(task.id) && task.status === "running",
    );
    if (targets.length === 0) {
      notify({
        title: "所选任务没有正在运行的",
        description: "只有运行中的任务可以暂停。",
      });
      return;
    }
    const targetIds = new Set(targets.map((task) => task.id));
    setTasks((previous) =>
      previous.map((task) =>
        targetIds.has(task.id) && task.status === "running"
          ? { ...task, status: "paused", logs: appendLog(task, "已暂停（批量）") }
          : task,
      ),
    );
    notify({
      title: `已暂停 ${targets.length} 个任务`,
      description: "可单独点「继续」恢复，或重新勾选后批量继续。",
    });
  };

  const clearCompleted = () => {
    if (doneCount === 0) return;
    setTasks((previous) =>
      previous.filter((task) => task.status !== "done"),
    );
    notify({
      title: `已清除 ${doneCount} 个已完成任务`,
      description: "清除只移除记录，不影响已经写入的数据。",
    });
  };

  const completeAll = () => {
    setTasks((previous) =>
      previous.map((task) =>
        task.status === "done" || task.status === "cancelled"
          ? task
          : {
              ...task,
              status: "done" as TaskStatus,
              progress: 100,
              logs: appendLog(task, "演示：标记为已完成"),
            },
      ),
    );
    setCancelTarget(null);
  };

  const resetQueue = () => {
    setTasks(createInitialTasks());
    setSelected(new Set<string>());
    setExpanded(new Set(["task-import"]));
    setAutoScrollMap({});
    setCancelTarget(null);
    taskCounter.current = 1;
  };

  const addTask = () => {
    const label = taskCounter.current;
    taskCounter.current += 1;
    const task: Task = {
      id: `task-new-${Date.now()}-${label}`,
      name: `新任务 ${label}`,
      status: "pending",
      progress: 0,
      elapsedMs: 0,
      logs: [`${stamp()} 已创建，等待开始`],
    };
    setTasks((previous) => [task, ...previous]);
    notify({
      title: "已新建任务",
      description: `「${task.name}」处于待开始状态，点「开始」即可运行。`,
    });
  };

  const toggleExpanded = (id: string) => {
    setExpanded((previous) => {
      const next = new Set(previous);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  return (
    <div className="page-pad h-full overflow-y-auto">
      <SectionHeader
        title="任务队列"
        subtitle="进度每 0.5s 推进一次；日志内联展开、可关自动滚动；取消走页内确认条，所有计时器在卸载时清理。"
        trailing={
          <>
            <Button
              variant="outline"
              size="sm"
              onClick={completeAll}
              disabled={tasks.length === 0 || allEnded}
            >
              <CircleCheck className="size-4" aria-hidden="true" />
              全部完成
            </Button>
            <Button size="sm" onClick={addTask}>
              <Plus className="size-4" aria-hidden="true" />
              新建任务
            </Button>
          </>
        }
      />

      {allEnded ? (
        <div
          role="status"
          className="mt-4 flex flex-wrap items-center gap-3 rounded-xl border border-border bg-card px-4 py-3 shadow-sm"
        >
          <CircleCheck className="size-5 text-primary" aria-hidden="true" />
          <div className="min-w-0 flex-1">
            <p className="text-sm font-medium text-foreground">队列已全部结束</p>
            <p className="text-xs leading-relaxed text-muted-foreground">
              完成 {doneCount} 个 · 取消 {tasks.length - doneCount} 个；可清除已完成记录，或重置示例队列。
            </p>
          </div>
          <Button
            type="button"
            size="sm"
            variant="outline"
            onClick={clearCompleted}
            disabled={doneCount === 0}
          >
            <Trash2 className="size-4" aria-hidden="true" />
            清除已完成
          </Button>
          <Button type="button" size="sm" variant="ghost" onClick={resetQueue}>
            重置示例队列
          </Button>
        </div>
      ) : null}

      {tasks.length === 0 ? (
        <div className="mt-4 flex flex-col items-center gap-3 rounded-xl bg-card px-6 py-12 text-center shadow-sm">
          <ListChecks className="size-6 text-muted-foreground" aria-hidden="true" />
          <p className="text-sm font-medium text-foreground">队列已清空</p>
          <p className="max-w-sm text-sm leading-relaxed text-muted-foreground">
            已完成任务被清除后队列会变空；可以重新载入示例，或用右上角「新建任务」开始。
          </p>
          <Button size="sm" variant="outline" onClick={resetQueue}>
            载入示例任务
          </Button>
        </div>
      ) : (
        <>
          <div className="mt-4 overflow-hidden rounded-xl bg-card shadow-sm">
            <div className="flex flex-wrap items-center gap-2 px-4 py-2.5">
              <Checkbox
                checked={allSelected ? true : someSelected ? "indeterminate" : false}
                onCheckedChange={toggleAll}
                aria-label="全选任务"
              />
              <span className="text-sm text-foreground">全选</span>
              <span className="text-xs text-muted-foreground">
                共 <span className="num">{tasks.length}</span> 个任务 · 运行中{" "}
                <span className="num">{runningCount}</span> · 已完成{" "}
                <span className="num">{doneCount}</span>
              </span>
              <div className="ml-auto flex flex-wrap items-center gap-1.5">
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  className="h-7 px-2 text-xs"
                  onClick={batchPause}
                  disabled={selected.size === 0}
                >
                  <Pause className="size-3.5" aria-hidden="true" />
                  批量暂停
                </Button>
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  className="h-7 px-2 text-xs"
                  onClick={clearCompleted}
                  disabled={doneCount === 0}
                >
                  <Trash2 className="size-3.5" aria-hidden="true" />
                  清除已完成
                </Button>
              </div>
            </div>
            <BulkBar
              count={selected.size}
              unit="个任务"
              onClear={() => setSelected(new Set<string>())}
            >
              <Button
                type="button"
                variant="outline"
                size="sm"
                className="h-7 px-2 text-xs"
                onClick={batchPause}
              >
                <Pause className="size-3.5" aria-hidden="true" />
                批量暂停
              </Button>
            </BulkBar>
          </div>

          <ul className="mt-3 flex flex-col gap-3">
            {tasks.map((task) => {
              const meta = STATUS_META[task.status];
              const isExpanded = expanded.has(task.id);
              const isRunning = task.status === "running";
              const isCancelled = task.status === "cancelled";
              const isEnded = task.status === "done" || isCancelled;

              return (
                <li
                  key={task.id}
                  className="overflow-hidden rounded-xl bg-card shadow-sm"
                >
                  <div className="flex flex-wrap items-start gap-3 p-4">
                    <Checkbox
                      checked={selected.has(task.id)}
                      onCheckedChange={() => toggleRow(task.id)}
                      aria-label={`选择任务 ${task.name}`}
                      className="mt-0.5"
                    />
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <button
                          type="button"
                          onClick={() => toggleExpanded(task.id)}
                          aria-expanded={isExpanded}
                          className="flex min-w-0 items-center gap-1.5 rounded-sm text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/50"
                        >
                          <ChevronDown
                            className={cn(
                              "size-4 shrink-0 text-muted-foreground transition-transform",
                              isExpanded && "rotate-180",
                            )}
                            aria-hidden="true"
                          />
                          <span className="truncate text-sm font-medium text-foreground">
                            {task.name}
                          </span>
                        </button>
                        <Badge variant={meta.variant}>{meta.label}</Badge>
                      </div>

                      <div className="mt-2 flex items-center gap-3">
                        <div className="h-1.5 min-w-[120px] flex-1 overflow-hidden rounded-full bg-primary/15">
                          <div
                            className={cn(
                              "h-full rounded-full transition-[width] duration-500",
                              isCancelled
                                ? "bg-muted-foreground/40"
                                : "bg-primary",
                            )}
                            style={{ width: `${task.progress}%` }}
                          />
                        </div>
                        <span className="num w-9 text-right text-xs text-muted-foreground">
                          {task.progress}%
                        </span>
                      </div>

                      <div className="mt-1.5 flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-muted-foreground">
                        <span>
                          耗时{" "}
                          <span className="num">
                            {formatElapsed(task.elapsedMs)}
                          </span>
                        </span>
                        <span>
                          日志 <span className="num">{task.logs.length}</span> 行
                        </span>
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center gap-1.5">
                      {task.status === "pending" ? (
                        <Button
                          type="button"
                          size="sm"
                          variant="outline"
                          className="h-7 px-2 text-xs"
                          onClick={() => startTask(task)}
                        >
                          <Play className="size-3.5" aria-hidden="true" />
                          开始
                        </Button>
                      ) : null}
                      {isRunning ? (
                        <Button
                          type="button"
                          size="sm"
                          variant="outline"
                          className="h-7 px-2 text-xs"
                          onClick={() => pauseTask(task)}
                        >
                          <Pause className="size-3.5" aria-hidden="true" />
                          暂停
                        </Button>
                      ) : null}
                      {task.status === "paused" ? (
                        <Button
                          type="button"
                          size="sm"
                          variant="outline"
                          className="h-7 px-2 text-xs"
                          onClick={() => resumeTask(task)}
                        >
                          <Play className="size-3.5" aria-hidden="true" />
                          继续
                        </Button>
                      ) : null}
                      {isEnded ? (
                        <Button
                          type="button"
                          size="sm"
                          variant="outline"
                          className="h-7 px-2 text-xs"
                          onClick={() => restartTask(task)}
                        >
                          <Play className="size-3.5" aria-hidden="true" />
                          重新开始
                        </Button>
                      ) : null}
                      {!isEnded ? (
                        <Button
                          type="button"
                          size="sm"
                          variant="ghost"
                          className="h-7 px-2 text-xs text-destructive hover:text-destructive"
                          onClick={() =>
                            setCancelTarget((current) =>
                              current === task.id ? null : task.id,
                            )
                          }
                          aria-expanded={cancelTarget === task.id}
                        >
                          <Ban className="size-3.5" aria-hidden="true" />
                          取消
                        </Button>
                      ) : null}
                    </div>
                  </div>

                  {cancelTarget === task.id ? (
                    <div
                      role="group"
                      aria-label="取消任务确认"
                      className="mx-4 mb-3 flex flex-wrap items-center gap-2 rounded-lg border border-destructive/40 bg-destructive/5 px-3 py-2"
                    >
                      <p className="min-w-0 flex-1 text-xs text-foreground">
                        取消后进度与自动推进停止，已产生的日志会保留。确定取消「
                        {task.name}」？
                      </p>
                      <Button
                        type="button"
                        size="sm"
                        variant="destructive"
                        className="h-7 px-2 text-xs"
                        onClick={() => confirmCancel(task)}
                      >
                        确认取消
                      </Button>
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        className="h-7 px-2 text-xs"
                        onClick={() => setCancelTarget(null)}
                      >
                        保留任务
                      </Button>
                    </div>
                  ) : null}

                  {isExpanded ? (
                    <LogPanel
                      lines={task.logs}
                      autoScroll={autoScrollMap[task.id] !== false}
                      onToggleAutoScroll={(checked) =>
                        setAutoScrollMap((previous) => ({
                          ...previous,
                          [task.id]: checked,
                        }))
                      }
                    />
                  ) : null}
                </li>
              );
            })}
          </ul>
        </>
      )}
    </div>
  );
}
