import * as React from "react";
import { Check, CircleAlert, Plus, Search } from "lucide-react";

import { SectionHeader } from "@/components/section-header";
import { Tile, TileGroup } from "@/components/tile";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Textarea } from "@/components/ui/textarea";
import { notify } from "@/lib/notify";

const CATEGORIES = ["桌面端", "架构", "交互", "发布"] as const;

const HIGH_PRIORITY = "高优先级";
const NORMAL_PRIORITY = "常规";

interface WorkspaceTask {
  id: string;
  title: string;
  category: string;
  priority: string;
  done: boolean;
}

const INITIAL_TASKS: WorkspaceTask[] = [
  {
    id: "t1",
    title: "完善 Windows 窗口最小尺寸约束",
    category: "桌面端",
    priority: HIGH_PRIORITY,
    done: true,
  },
  {
    id: "t2",
    title: "接入本地 SQLite 数据持久化层",
    category: "架构",
    priority: NORMAL_PRIORITY,
    done: false,
  },
  {
    id: "t3",
    title: "梳理快捷键与键盘焦点流转",
    category: "交互",
    priority: HIGH_PRIORITY,
    done: false,
  },
  {
    id: "t4",
    title: "打包 Windows MSIX 安装包脚本",
    category: "发布",
    priority: NORMAL_PRIORITY,
    done: false,
  },
];

let taskSeq = INITIAL_TASKS.length;

export function WorkspacePage() {
  const [title, setTitle] = React.useState("");
  const [notes, setNotes] = React.useState("");
  const [category, setCategory] = React.useState<string>(CATEGORIES[0]);
  const [highPriority, setHighPriority] = React.useState(false);
  const [autoAssign, setAutoAssign] = React.useState(true);
  const [search, setSearch] = React.useState("");
  const [tasks, setTasks] = React.useState<WorkspaceTask[]>(INITIAL_TASKS);

  const query = search.trim().toLowerCase();
  const filtered = query
    ? tasks.filter(
        (task) =>
          task.title.toLowerCase().includes(query) ||
          task.category.toLowerCase().includes(query),
      )
    : tasks;

  const active = filtered.filter((task) => !task.done);
  const completed = filtered.filter((task) => task.done);

  function resetForm() {
    setTitle("");
    setNotes("");
    setHighPriority(false);
  }

  function addTask() {
    const trimmed = title.trim();
    if (trimmed === "") {
      notify({
        destructive: true,
        icon: <CircleAlert className="size-3.5" />,
        title: "请输入任务标题",
        description: "任务标题不能为空。",
      });
      return;
    }

    taskSeq += 1;
    setTasks((prev) => [
      {
        id: `t${taskSeq}`,
        title: trimmed,
        category,
        priority: highPriority ? HIGH_PRIORITY : NORMAL_PRIORITY,
        done: false,
      },
      ...prev,
    ]);
    resetForm();

    notify({
      icon: <Check className="size-3.5" />,
      title: "已创建任务",
      description: `"${trimmed}" 已加入当前列表。`,
    });
  }

  function toggleTask(id: string) {
    setTasks((prev) =>
      prev.map((task) =>
        task.id === id ? { ...task, done: !task.done } : task,
      ),
    );
  }

  return (
    <div className="page-pad h-full overflow-y-auto">
      <SectionHeader
        title="工作区"
        subtitle="左侧快速录入表单 + 右侧列表筛选，适配横屏宽视口"
      />

      <div className="workspace-grid mt-5">
        {/* Left column — creation form */}
        <Card className="min-w-0 gap-0 p-0 shadow-sm">
          <div className="flex flex-col p-5">
            <h3 className="font-display text-base font-semibold leading-snug text-foreground">
              快速创建任务
            </h3>

            <div className="mt-4">
              <FieldLabel>任务标题</FieldLabel>
              <Input
                value={title}
                onChange={(event) => setTitle(event.target.value)}
                placeholder="例如：配置 Windows 自动更新通道"
                className="h-9 text-sm"
              />
            </div>

            <div className="mt-3.5">
              <FieldLabel>所属分类</FieldLabel>
              <Select value={category} onValueChange={setCategory}>
                <SelectTrigger className="h-9 text-sm">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {CATEGORIES.map((item) => (
                    <SelectItem
                      key={item}
                      value={item}
                      className="text-sm"
                    >
                      {item}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>

            <div className="mt-3.5">
              <FieldLabel>备注说明</FieldLabel>
              <Textarea
                value={notes}
                onChange={(event) => setNotes(event.target.value)}
                placeholder="补充上下文或验收标准（可选）"
                rows={3}
                className="min-h-[72px] resize-none text-sm"
              />
            </div>

            <label className="mt-3.5 flex cursor-pointer items-start gap-2.5">
              <Checkbox
                checked={highPriority}
                onCheckedChange={(checked) => setHighPriority(checked === true)}
                className="mt-0.5"
              />
              <span className="flex min-w-0 flex-col gap-0.5">
                <span className="text-sm leading-snug text-foreground">
                  标记为高优先级
                </span>
                <span className="text-xs leading-snug text-muted-foreground">
                  将在列表中高亮展示
                </span>
              </span>
            </label>

            <div className="mt-3 flex items-center gap-2.5">
              <Switch
                checked={autoAssign}
                onCheckedChange={setAutoAssign}
                aria-label="自动分配给当前桌面会话"
              />
              <span className="text-sm text-foreground">
                自动分配给当前桌面会话
              </span>
            </div>

            <div className="mt-5 flex items-center justify-end gap-2">
              <Button
                variant="outline"
                className="h-9 px-3 text-sm"
                onClick={resetForm}
              >
                重置
              </Button>
              <Button
                className="h-9 gap-1.5 px-3 text-sm"
                onClick={addTask}
              >
                <Plus className="size-4" />
                添加到列表
              </Button>
            </div>
          </div>
        </Card>

        {/* Right column — search + tabs */}
        <div className="flex min-w-0 flex-col">
          <div className="relative">
            <Search className="pointer-events-none absolute left-2.5 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
            <Input
              value={search}
              onChange={(event) => setSearch(event.target.value)}
              placeholder="搜索任务标题或分类..."
              className="h-9 pl-9 text-sm"
            />
          </div>

          <Tabs defaultValue="all" className="mt-4 flex flex-col">
            <TabsList className="h-auto w-full justify-start gap-1 rounded-none border-b border-border bg-transparent p-0">
              <TabsTrigger value="all" className={tabTriggerClass}>
                {`全部 (${filtered.length})`}
              </TabsTrigger>
              <TabsTrigger value="active" className={tabTriggerClass}>
                {`进行中 (${active.length})`}
              </TabsTrigger>
              <TabsTrigger value="done" className={tabTriggerClass}>
                {`已完成 (${completed.length})`}
              </TabsTrigger>
            </TabsList>

            <TabsContent value="all" className="mt-0">
              <TaskTileList tasks={filtered} onToggle={toggleTask} />
            </TabsContent>
            <TabsContent value="active" className="mt-0">
              <TaskTileList tasks={active} onToggle={toggleTask} />
            </TabsContent>
            <TabsContent value="done" className="mt-0">
              <TaskTileList tasks={completed} onToggle={toggleTask} />
            </TabsContent>
          </Tabs>
        </div>
      </div>
    </div>
  );
}

const tabTriggerClass =
  "rounded-none border-0 border-b-2 border-transparent bg-transparent px-3 py-2 text-sm font-medium text-muted-foreground shadow-none transition-colors data-[state=active]:border-foreground data-[state=active]:bg-transparent data-[state=active]:text-foreground data-[state=active]:shadow-none";

function FieldLabel({ children }: { children: React.ReactNode }) {
  return (
    <span className="mb-1.5 block text-sm font-medium text-foreground">
      {children}
    </span>
  );
}

function TaskTileList({
  tasks,
  onToggle,
}: {
  tasks: WorkspaceTask[];
  onToggle: (id: string) => void;
}) {
  if (tasks.length === 0) {
    return (
      <div className="mt-3 rounded-xl bg-card p-6">
        <p className="text-center text-sm text-muted-foreground">
          暂无匹配的任务条目
        </p>
      </div>
    );
  }

  return (
    <TileGroup className="mt-3">
      {tasks.map((task) => (
        <Tile
          key={task.id}
          icon={
            // The checkbox consumes its own clicks; without this the row-level
            // onPress would toggle the task a second time.
            <span onClick={(event) => event.stopPropagation()}>
              <Checkbox
                checked={task.done}
                onCheckedChange={() => onToggle(task.id)}
                aria-label={task.title}
              />
            </span>
          }
          title={task.title}
          subtitle={task.category}
          details={
            <Badge
              variant={task.priority === HIGH_PRIORITY ? "default" : "secondary"}
            >
              {task.priority}
            </Badge>
          }
          onPress={() => onToggle(task.id)}
        />
      ))}
    </TileGroup>
  );
}

export const route: import("@/lib/page-meta").PageMeta = { path: "/workspace", title: "工作区", icon: "FolderKanban", group: "示例", order: 20, desc: "分栏表单、筛选与列表管理示例", status: "core", edition: "suite" };

/** Registry adapter: the shell mounts pages without props. */
export default function WorkspaceRoute() {
  return <WorkspacePage />;
}

