import * as React from "react";
import {
  ArrowLeft,
  ArrowRight,
  CircleAlert,
  CircleCheck,
  Copy,
  Eye,
  Heart,
  Minus,
  Pencil,
  Plus,
  RotateCcw,
  Save,
  Search,
  Trash2,
  X,
} from "lucide-react";

import {
  CATEGORY_ORDER,
  STATUS_LABELS,
  entries,
  type ComponentCategory,
  type ComponentName,
  type ComponentStatus,
} from "@/catalog/components";
import { Alert } from "@/components/ui/alert";
import { Avatar, AvatarGroup } from "@/components/ui/avatar";
import { Badge } from "@/components/ui/badge";
import { Breadcrumb } from "@/components/ui/breadcrumb";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardFooter,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import { Combobox, type ComboboxOption } from "@/components/ui/combobox";
import {
  ContextMenu,
  type ContextMenuItem,
} from "@/components/ui/context-menu";
import { DatePicker } from "@/components/ui/date-picker";
import { Empty } from "@/components/ui/empty";
import { HoverCard } from "@/components/ui/hover-card";
import { Input } from "@/components/ui/input";
import { Pagination } from "@/components/ui/pagination";
import { CircularProgress, Progress } from "@/components/ui/progress";
import { Resizable } from "@/components/ui/resizable";
import { ScrollArea } from "@/components/ui/scroll-area";
import {
  SegmentedControl,
  type SegmentedOption,
} from "@/components/ui/segmented";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Separator } from "@/components/ui/separator";
import { Sheet } from "@/components/ui/sheet";
import { Skeleton, SkeletonText } from "@/components/ui/skeleton";
import { Slider } from "@/components/ui/slider";
import { SplitButton } from "@/components/ui/split-button";
import { Stepper } from "@/components/ui/stepper";
import { Switch } from "@/components/ui/switch";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { TagInput } from "@/components/ui/tag-input";
import { Textarea } from "@/components/ui/textarea";
import { TimePicker } from "@/components/ui/time-picker";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import type { PageMeta } from "@/lib/page-meta";
import { PageOverlay } from "@/components/page-overlay";
import { notify } from "@/lib/notify";

const STATUS_VARIANT: Record<
  ComponentStatus,
  "default" | "secondary" | "outline"
> = {
  core: "default",
  keep: "secondary",
  demo: "outline",
};

const STATUS_COUNTS = {
  core: entries.filter((entry) => entry.status === "core").length,
  keep: entries.filter((entry) => entry.status === "keep").length,
  demo: entries.filter((entry) => entry.status === "demo").length,
};

/* -------------------------------------------------------------------------- */
/* 基础                                                                        */
/* -------------------------------------------------------------------------- */

function ButtonDemo() {
  const [count, setCount] = React.useState(0);

  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center gap-2">
        <Button onClick={() => setCount((current) => current + 1)}>
          默认按钮
        </Button>
        <Button variant="secondary">次要</Button>
        <Button variant="outline">描边</Button>
        <Button variant="ghost">幽灵</Button>
        <Button variant="destructive">危险</Button>
        <Button variant="link">链接</Button>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <Button size="sm">sm</Button>
        <Button>default</Button>
        <Button size="lg">lg</Button>
        <Button size="icon" aria-label="添加">
          <Plus />
        </Button>
        <Button disabled>禁用</Button>
        <span className="num text-xs text-muted-foreground">
          点击次数 {count}
        </span>
      </div>
    </div>
  );
}

function BadgeDemo() {
  const [online, setOnline] = React.useState(true);

  return (
    <div className="flex flex-wrap items-center gap-2">
      <Badge>default</Badge>
      <Badge variant="secondary">secondary</Badge>
      <Badge variant="destructive">destructive</Badge>
      <Badge variant="outline">outline</Badge>
      <Badge variant={online ? "default" : "outline"}>
        {online ? "运行中" : "已停止"}
      </Badge>
      <Button
        size="sm"
        variant="ghost"
        onClick={() => setOnline((current) => !current)}
      >
        切换状态
      </Button>
    </div>
  );
}

function AvatarDemo() {
  return (
    <div className="flex flex-wrap items-center gap-4">
      <div className="flex items-center gap-2">
        <Avatar fallback="YU" />
        <Avatar fallback="AD" size="sm" />
        <Avatar fallback="QA" size="lg" />
        <Avatar
          src="/this-file-does-not-exist.png"
          alt="损坏图片回退"
          fallback="EB"
        />
      </div>
      <Separator orientation="vertical" className="h-6" />
      <AvatarGroup>
        <Avatar fallback="YU" />
        <Avatar fallback="AD" />
        <Avatar fallback="QA" />
        <Avatar fallback="+5" className="text-2xs" />
      </AvatarGroup>
    </div>
  );
}

function CardDemo() {
  const [votes, setVotes] = React.useState(12);

  return (
    <Card className="max-w-sm shadow-none">
      <CardHeader className="p-4 pb-2">
        <CardTitle className="text-sm">本周构建</CardTitle>
        <CardDescription className="text-xs">
          卡片只负责分组，不负责交互。
        </CardDescription>
      </CardHeader>
      <CardContent className="p-4 py-2">
        <p className="num text-2xl font-semibold">{votes}</p>
        <p className="text-2xs text-muted-foreground">次成功 · 0 次失败</p>
      </CardContent>
      <CardFooter className="gap-2 p-4 pt-2">
        <Button size="sm" variant="outline" onClick={() => setVotes((v) => v + 1)}>
          <Heart /> 加一
        </Button>
        <Button size="sm" variant="ghost" onClick={() => setVotes(12)}>
          重置
        </Button>
      </CardFooter>
    </Card>
  );
}

function SeparatorDemo() {
  return (
    <div className="flex max-w-md flex-col gap-3">
      <div className="flex flex-col gap-1 text-xs">
        <span className="font-medium">构建配置</span>
        <span className="text-muted-foreground">目标平台、产物目录与签名</span>
      </div>
      <Separator />
      <div className="flex h-5 items-center gap-3 text-xs">
        <span>概览</span>
        <Separator orientation="vertical" />
        <span>设置</span>
        <Separator orientation="vertical" />
        <span>日志</span>
      </div>
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/* 表单                                                                        */
/* -------------------------------------------------------------------------- */

function InputDemo() {
  const id = React.useId();
  const [value, setValue] = React.useState("forui_tauri");

  return (
    <div className="grid max-w-xl gap-3 sm:grid-cols-2">
      <div className="flex flex-col gap-1.5">
        <label htmlFor={id} className="text-xs font-medium">
          项目名
        </label>
        <div className="relative">
          <Input
            id={id}
            value={value}
            maxLength={24}
            onChange={(event) => setValue(event.target.value)}
            className="pr-8"
          />
          {value ? (
            <button
              type="button"
              aria-label="清空输入"
              onClick={() => setValue("")}
              className="absolute right-2 top-1/2 -translate-y-1/2 rounded-sm text-muted-foreground transition-colors hover:text-foreground"
            >
              <X className="size-3.5" />
            </button>
          ) : null}
        </div>
        <span className="num text-2xs text-muted-foreground">
          {value.length}/24 · 受控输入
        </span>
      </div>
      <div className="flex flex-col gap-1.5">
        <label className="text-xs font-medium">禁用态</label>
        <Input value="不可编辑" disabled readOnly />
        <span className="text-2xs text-muted-foreground">
          与 DatePicker / TimePicker 共用边框与焦点样式
        </span>
      </div>
    </div>
  );
}

function TextareaDemo() {
  const id = React.useId();
  const [value, setValue] = React.useState("把发布说明写在这里…");

  return (
    <div className="flex max-w-xl flex-col gap-1.5">
      <label htmlFor={id} className="text-xs font-medium">
        发布说明
      </label>
      <Textarea
        id={id}
        value={value}
        maxLength={160}
        rows={3}
        onChange={(event) => setValue(event.target.value)}
      />
      <span className="num self-end text-2xs text-muted-foreground">
        {value.length}/160
      </span>
    </div>
  );
}

const LOG_KINDS = ["日志", "指标", "追踪"] as const;

function CheckboxDemo() {
  const [checked, setChecked] = React.useState<string[]>(["日志"]);

  const toggle = (item: string, next: boolean | "indeterminate") => {
    setChecked((current) =>
      next
        ? [...current, item]
        : current.filter((value) => value !== item),
    );
  };

  return (
    <div className="flex flex-col gap-2">
      {LOG_KINDS.map((item) => (
        <label key={item} className="flex w-fit items-center gap-2 text-xs">
          <Checkbox
            checked={checked.includes(item)}
            onCheckedChange={(next) => toggle(item, next)}
          />
          <span>{item}</span>
        </label>
      ))}
      <div className="flex items-center gap-2">
        <Button
          size="sm"
          variant="ghost"
          onClick={() =>
            setChecked(checked.length === LOG_KINDS.length ? [] : [...LOG_KINDS])
          }
        >
          {checked.length === LOG_KINDS.length ? "清空" : "全选"}
        </Button>
        <span className="text-2xs text-muted-foreground">
          已选 {checked.length} / {LOG_KINDS.length}
        </span>
      </div>
    </div>
  );
}

function SwitchDemo() {
  const [enabled, setEnabled] = React.useState(true);
  const [follow, setFollow] = React.useState(false);

  return (
    <div className="flex flex-col gap-3">
      <label className="flex w-fit items-center gap-2 text-xs">
        <Switch checked={enabled} onCheckedChange={setEnabled} />
        <span>启用自动同步</span>
        <span className="text-2xs text-muted-foreground">
          {enabled ? "开" : "关"}
        </span>
      </label>
      <label className="flex w-fit items-center gap-2 text-xs">
        <Switch checked={follow} onCheckedChange={setFollow} />
        <span>跟随系统主题</span>
        <span className="text-2xs text-muted-foreground">
          {follow ? "开" : "关"}
        </span>
      </label>
    </div>
  );
}

function SliderDemo() {
  const [value, setValue] = React.useState(64);
  const [range, setRange] = React.useState<number[]>([20, 70]);

  return (
    <div className="flex max-w-md flex-col gap-4">
      <div className="flex flex-col gap-1.5">
        <div className="flex items-center justify-between text-xs">
          <span>界面缩放</span>
          <span className="num text-muted-foreground">{value}%</span>
        </div>
        <Slider
          aria-label="界面缩放"
          value={[value]}
          min={50}
          max={150}
          step={5}
          onValueChange={(next) => setValue(next[0] ?? 50)}
        />
      </div>
      <div className="flex flex-col gap-1.5">
        <div className="flex items-center justify-between text-xs">
          <span>采样区间</span>
          <span className="num text-muted-foreground">
            {range[0]}–{range[1]}
          </span>
        </div>
        <Slider
          aria-label="采样区间"
          value={range}
          min={0}
          max={100}
          step={1}
          onValueChange={setRange}
        />
      </div>
    </div>
  );
}

function SelectDemo() {
  const [theme, setTheme] = React.useState("system");

  return (
    <div className="flex max-w-sm flex-col gap-1.5">
      <label className="text-xs font-medium">主题</label>
      <Select value={theme} onValueChange={setTheme}>
        <SelectTrigger aria-label="主题">
          <SelectValue placeholder="选择主题" />
        </SelectTrigger>
        <SelectContent>
          <SelectItem value="light">浅色</SelectItem>
          <SelectItem value="dark">深色</SelectItem>
          <SelectItem value="system">跟随系统</SelectItem>
        </SelectContent>
      </Select>
      <span className="text-2xs text-muted-foreground">
        当前值：{theme} · 选项少时不加搜索
      </span>
    </div>
  );
}

const CITY_OPTIONS: readonly ComboboxOption[] = [
  { value: "shanghai", label: "上海", hint: "华东 · 延迟 12ms" },
  { value: "beijing", label: "北京", hint: "华北 · 延迟 18ms" },
  { value: "shenzhen", label: "深圳", hint: "华南 · 延迟 21ms" },
  { value: "hangzhou", label: "杭州", hint: "华东 · 延迟 15ms" },
  { value: "chengdu", label: "成都", hint: "西南 · 延迟 32ms" },
  { value: "wuhan", label: "武汉", hint: "华中 · 延迟 25ms" },
  { value: "xian", label: "西安", hint: "西北 · 延迟 35ms" },
  { value: "osaka", label: "大阪", hint: "日本 · 延迟 48ms" },
  { value: "singapore", label: "新加坡", hint: "东南亚 · 延迟 56ms" },
];

function ComboboxDemo() {
  const [city, setCity] = React.useState<string | null>("shanghai");

  return (
    <div className="flex max-w-sm flex-col gap-1.5">
      <label className="text-xs font-medium">部署区域</label>
      <Combobox
        options={CITY_OPTIONS}
        value={city}
        onValueChange={setCity}
        placeholder="选择区域"
        searchPlaceholder="搜索城市或延迟…"
        aria-label="部署区域"
      />
      <span className="text-2xs text-muted-foreground">
        输入「华」或「18」即可过滤，↑↓ + 回车选择。
      </span>
    </div>
  );
}

type Range = "day" | "week" | "month";

const RANGE_OPTIONS: readonly SegmentedOption<Range>[] = [
  { value: "day", label: "日" },
  { value: "week", label: "周" },
  { value: "month", label: "月" },
];

function SegmentedDemo() {
  const [range, setRange] = React.useState<Range>("week");

  return (
    <div className="flex flex-col gap-2">
      <SegmentedControl
        options={RANGE_OPTIONS}
        value={range}
        onValueChange={setRange}
        label="时间范围"
      />
      <span className="text-2xs text-muted-foreground">
        当前范围：{range === "day" ? "按日" : range === "week" ? "按周" : "按月"}
      </span>
    </div>
  );
}

function TagInputDemo() {
  const [tags, setTags] = React.useState<string[]>(["tauri", "react"]);

  return (
    <div className="flex max-w-md flex-col gap-1.5">
      <label className="text-xs font-medium">筛选标签</label>
      <TagInput
        value={tags}
        onValueChange={setTags}
        maxTags={6}
        placeholder="输入标签后回车…"
      />
      <span className="text-2xs text-muted-foreground">
        回车 / 逗号成标签，退格删除最后一个，重复项自动忽略。
      </span>
    </div>
  );
}

function DatePickerDemo() {
  const [date, setDate] = React.useState("");

  return (
    <div className="flex max-w-xs flex-col gap-1">
      <DatePicker
        value={date}
        onValueChange={setDate}
        label="开始日期"
        hint={date ? `已选 ${date}` : "原生日期面板，样式与 Input 一致"}
      />
    </div>
  );
}

function TimePickerDemo() {
  const [time, setTime] = React.useState("09:30");

  return (
    <div className="flex max-w-xs flex-col gap-1">
      <TimePicker
        value={time}
        onValueChange={setTime}
        step={300}
        label="每日构建时间"
        hint="5 分钟步进；留空表示不启用定时。"
      />
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/* 反馈                                                                        */
/* -------------------------------------------------------------------------- */

function AlertDemo() {
  const [visible, setVisible] = React.useState(true);

  return (
    <div className="flex max-w-xl flex-col gap-2">
      {visible ? (
        <Alert
          title="有可用更新"
          description="关闭应用后自动安装，当前工作不会丢失。"
        />
      ) : (
        <p className="text-xs text-muted-foreground">信息提示已关闭。</p>
      )}
      <Alert
        variant="success"
        title="构建成功"
        description="产物已写入 dist/，共 12 个文件。"
      />
      <Alert
        variant="warning"
        title="签名即将过期"
        description="证书还有 7 天到期，请提前续期。"
      />
      <Alert
        variant="destructive"
        title="同步失败"
        description="无法连接更新服务器（ERR_NETWORK）。"
        action={
          <Button
            size="sm"
            variant="outline"
            onClick={() => notify({ title: "已重新尝试同步" })}
          >
            重试
          </Button>
        }
      />
      <Button
        size="sm"
        variant="ghost"
        className="self-start"
        onClick={() => setVisible((current) => !current)}
      >
        {visible ? "关闭信息提示" : "恢复信息提示"}
      </Button>
    </div>
  );
}

function ProgressDemo() {
  const [value, setValue] = React.useState(45);
  const [indeterminate, setIndeterminate] = React.useState(false);

  return (
    <div className="flex max-w-xl flex-col gap-3">
      <div className="flex items-center gap-3">
        <Progress
          value={value}
          indeterminate={indeterminate}
          className="flex-1"
        />
        <span className="num w-10 text-right text-xs text-muted-foreground">
          {indeterminate ? "…" : `${value}%`}
        </span>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <Button
          size="sm"
          variant="outline"
          onClick={() => setValue((current) => Math.max(0, current - 10))}
        >
          <Minus /> 10
        </Button>
        <Button
          size="sm"
          variant="outline"
          onClick={() => setValue((current) => Math.min(100, current + 10))}
        >
          <Plus /> 10
        </Button>
        <label className="ml-1 flex items-center gap-2 text-xs">
          <Switch
            checked={indeterminate}
            onCheckedChange={setIndeterminate}
          />
          <span>不确定态</span>
        </label>
        <CircularProgress value={value} size={52} className="ml-auto" />
      </div>
    </div>
  );
}

function EmptyDemo() {
  const [created, setCreated] = React.useState(false);

  if (created) {
    return (
      <div className="flex items-center justify-between gap-2 rounded-lg border border-border bg-card px-3 py-2 text-xs">
        <span>已创建任务「导出日志」</span>
        <Button
          size="sm"
          variant="ghost"
          onClick={() => setCreated(false)}
        >
          撤销
        </Button>
      </div>
    );
  }

  return (
    <Empty
      className="max-w-xl"
      title="还没有任务"
      description="创建第一个任务后，运行记录与日志会出现在这里。"
      action={
        <Button size="sm" onClick={() => setCreated(true)}>
          <Plus /> 新建任务
        </Button>
      }
    />
  );
}

function ToastDemo() {
  return (
    <div className="flex flex-wrap gap-2">
      <Button
        size="sm"
        onClick={() =>
          notify({
            icon: <CircleCheck />,
            title: "已保存",
            description: "偏好设置已写入本地。",
          })
        }
      >
        <CircleCheck /> 成功提示
      </Button>
      <Button
        size="sm"
        variant="destructive"
        onClick={() =>
          notify({
            icon: <CircleAlert />,
            title: "保存失败",
            description: "磁盘只读，请更换目录。",
            destructive: true,
          })
        }
      >
        <CircleAlert /> 危险提示
      </Button>
      <span className="self-center text-2xs text-muted-foreground">
        提示出现在右下角，3–5 秒自动消失，不阻塞操作。
      </span>
    </div>
  );
}

function TooltipDemo() {
  const items = [
    { label: "收藏", tip: "收藏到常用", icon: <Heart /> },
    { label: "复制", tip: "复制组件 ID", icon: <Copy /> },
    { label: "删除", tip: "删除后不可恢复", icon: <Trash2 /> },
  ];

  return (
    <div className="flex flex-wrap items-center gap-2">
      {items.map((item) => (
        <Tooltip key={item.label}>
          <TooltipTrigger asChild>
            <Button variant="outline" size="icon" aria-label={item.label}>
              {item.icon}
            </Button>
          </TooltipTrigger>
          <TooltipContent>{item.tip}</TooltipContent>
        </Tooltip>
      ))}
      <span className="text-2xs text-muted-foreground">
        悬停 250ms 后出现，图标按钮必配。
      </span>
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/* 导航                                                                        */
/* -------------------------------------------------------------------------- */

const BREADCRUMB_TRAIL = ["工作台", "组件库", "基础", "Button"];

function BreadcrumbDemo() {
  const [level, setLevel] = React.useState(BREADCRUMB_TRAIL.length - 1);

  const items = BREADCRUMB_TRAIL.slice(0, level + 1).map((label, index) => ({
    label,
    onClick: index === level ? undefined : () => setLevel(index),
  }));

  return (
    <div className="flex flex-col gap-2">
      <Breadcrumb items={items} />
      <span className="text-2xs text-muted-foreground">
        点任意上层可回跳；当前第 {level + 1} 层。
      </span>
    </div>
  );
}

function TabsDemo() {
  return (
    <Tabs defaultValue="overview" className="max-w-md">
      <TabsList>
        <TabsTrigger value="overview">概览</TabsTrigger>
        <TabsTrigger value="config">配置</TabsTrigger>
        <TabsTrigger value="logs">日志</TabsTrigger>
      </TabsList>
      <TabsContent value="overview" className="text-xs text-muted-foreground">
        最近一次构建成功，耗时 42s。
      </TabsContent>
      <TabsContent value="config" className="text-xs text-muted-foreground">
        目标平台 windows-x86_64，产物目录 dist/。
      </TabsContent>
      <TabsContent value="logs" className="text-xs text-muted-foreground">
        12:00:03 编译完成 · 12:00:05 打包完成。
      </TabsContent>
    </Tabs>
  );
}

function PaginationDemo() {
  const [page, setPage] = React.useState(3);

  return (
    <div className="flex flex-col gap-2">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="text-xs text-muted-foreground">
          第 {page} 页 · 每页 3 条
        </span>
        <Pagination page={page} pageCount={12} onPageChange={setPage} />
      </div>
      <span className="text-2xs text-muted-foreground">
        示例条目：构建 #{128 - (page - 1) * 3}
      </span>
    </div>
  );
}

const STEP_ITEMS = [
  { title: "选择目标", description: "Windows / macOS" },
  { title: "签名", description: "证书与口令" },
  { title: "打包", description: "生成安装包" },
  { title: "发布", description: "上传与公告" },
];

function StepperDemo() {
  const [current, setCurrent] = React.useState(1);

  return (
    <div className="flex flex-col gap-3">
      <Stepper
        steps={STEP_ITEMS}
        current={current}
        onStepClick={setCurrent}
      />
      <div className="flex flex-wrap items-center gap-2">
        <Button
          size="sm"
          variant="outline"
          disabled={current === 0}
          onClick={() => setCurrent((value) => Math.max(0, value - 1))}
        >
          <ArrowLeft /> 上一步
        </Button>
        <Button
          size="sm"
          variant="outline"
          disabled={current === STEP_ITEMS.length - 1}
          onClick={() =>
            setCurrent((value) => Math.min(STEP_ITEMS.length - 1, value + 1))
          }
        >
          下一步 <ArrowRight />
        </Button>
        <span className="text-2xs text-muted-foreground">
          当前：{STEP_ITEMS[current]?.title}
        </span>
      </div>
    </div>
  );
}

function SplitButtonDemo() {
  const [last, setLast] = React.useState("尚未操作");

  return (
    <div className="flex flex-wrap items-center gap-3">
      <SplitButton
        label={
          <>
            <Save className="size-4" /> 保存
          </>
        }
        onClick={() => setLast("保存")}
        actions={[
          { label: "另存为…", onSelect: () => setLast("另存为") },
          { label: "导出 JSON", onSelect: () => setLast("导出 JSON") },
          {
            label: "丢弃草稿",
            destructive: true,
            onSelect: () => setLast("丢弃草稿"),
          },
        ]}
      />
      <span className="text-2xs text-muted-foreground">最近动作：{last}</span>
    </div>
  );
}

function ContextMenuDemo() {
  const [last, setLast] = React.useState("尚未操作");

  const items: ContextMenuItem[] = [
    {
      label: "查看详情",
      icon: <Eye />,
      shortcut: "↵",
      onSelect: () => setLast("查看详情"),
    },
    {
      label: "复制 ID",
      icon: <Copy />,
      shortcut: "⌘C",
      onSelect: () => setLast("复制 ID"),
    },
    {
      label: "重命名",
      icon: <Pencil />,
      onSelect: () => setLast("重命名"),
    },
    {
      label: "删除",
      icon: <Trash2 />,
      destructive: true,
      separatorBefore: true,
      onSelect: () => setLast("删除"),
    },
  ];

  return (
    <div className="flex flex-col gap-2">
      <ContextMenu items={items} label="条目操作">
        <div
          data-demo-context
          className="flex h-24 items-center justify-center rounded-lg border border-dashed border-border bg-muted/30 text-xs text-muted-foreground"
        >
          在此区域内右键（或 Shift+F10）打开菜单
        </div>
      </ContextMenu>
      <span className="text-2xs text-muted-foreground">最近动作：{last}</span>
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/* 数据展示                                                                    */
/* -------------------------------------------------------------------------- */

function SkeletonDemo() {
  const [loading, setLoading] = React.useState(true);

  return (
    <div className="flex max-w-md flex-col gap-2">
      <label className="flex w-fit items-center gap-2 text-xs">
        <Switch checked={loading} onCheckedChange={setLoading} />
        <span>模拟加载中</span>
      </label>
      {loading ? (
        <div className="flex flex-col gap-3 rounded-lg border border-border p-3">
          <div className="flex items-center gap-2">
            <Skeleton className="size-8 rounded-full" />
            <div className="flex-1 space-y-1.5">
              <Skeleton className="h-3 w-1/3" />
              <Skeleton className="h-2.5 w-1/2" />
            </div>
          </div>
          <SkeletonText lines={2} />
        </div>
      ) : (
        <div className="rounded-lg border border-border p-3 text-xs">
          <p className="font-medium">构建 #128 已完成</p>
          <p className="text-muted-foreground">耗时 42s · 12 个文件</p>
        </div>
      )}
    </div>
  );
}

function HoverCardDemo() {
  return (
    <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
      <span>负责人</span>
      <HoverCard
        trigger={
          <button
            type="button"
            className="rounded-md border border-border bg-card px-2 py-1 text-xs font-medium text-foreground transition-colors hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/50"
          >
            @yuki
          </button>
        }
      >
        <div className="flex flex-col gap-1">
          <p className="text-sm font-medium text-foreground">yuki</p>
          <p className="text-xs text-muted-foreground">
            前端 · 3 个仓库 · 上周活跃
          </p>
          <p className="text-2xs text-muted-foreground">
            悬停或聚焦触发，移开即消失。
          </p>
        </div>
      </HoverCard>
      <span>悬停查看概要。</span>
    </div>
  );
}

function ScrollAreaDemo() {
  return (
    <ScrollArea maxHeight={150} className="max-w-md">
      <div className="flex flex-col gap-0.5 p-1">
        {Array.from({ length: 24 }).map((_, index) => (
          <p
            key={index}
            className="num rounded px-2 py-0.5 text-2xs text-muted-foreground hover:bg-accent"
          >
            12:00:{String(index).padStart(2, "0")} · build step{" "}
            {String(index + 1).padStart(2, "0")} done
          </p>
        ))}
      </div>
    </ScrollArea>
  );
}

/* -------------------------------------------------------------------------- */
/* 布局                                                                        */
/* -------------------------------------------------------------------------- */

function ResizableDemo() {
  return (
    <Resizable
      height={170}
      startLabel="组件"
      endLabel="说明"
      start={
        <ul className="flex flex-col gap-1">
          <li>Button</li>
          <li>Combobox</li>
          <li>Sheet</li>
        </ul>
      }
      end={
        <p className="leading-relaxed">
          拖拽中间分隔条调整比例，双击复位，聚焦后按左右方向键微调（Shift
          加速）。
        </p>
      }
    />
  );
}

function SheetDemo() {
  const [open, setOpen] = React.useState(true);

  return (
    <div className="flex flex-col gap-2">
      <div className="flex items-center gap-2">
        <Button
          size="sm"
          variant="outline"
          onClick={() => setOpen((current) => !current)}
        >
          {open ? "关闭抽屉" : "打开抽屉"}
        </Button>
        <span className="text-2xs text-muted-foreground">
          页内定位、无遮罩，Esc 关闭。
        </span>
      </div>
      <Sheet
        open={open}
        onOpenChange={setOpen}
        title="构建 #128"
        description="windows-x86_64 · 42s"
        width={280}
        containerClassName="h-56 rounded-lg border border-border"
        background={
          <div className="flex h-full flex-col gap-1 p-3 text-xs">
            <p className="mb-1 font-medium">构建列表</p>
            {["#128 成功", "#127 成功", "#126 失败"].map((row) => (
              <div
                key={row}
                className="flex items-center justify-between rounded-md border border-border bg-card px-2 py-1.5"
              >
                <span>{row}</span>
                <Eye className="size-3.5 text-muted-foreground" />
              </div>
            ))}
          </div>
        }
        footer={
          <>
            <Button
              size="sm"
              variant="outline"
              onClick={() => setOpen(false)}
            >
              取消
            </Button>
            <Button
              size="sm"
              onClick={() => {
                setOpen(false);
                notify({ title: "已重新运行 #128" });
              }}
            >
              重新运行
            </Button>
          </>
        }
      >
        <div className="flex flex-col gap-2 text-xs">
          <p className="font-medium text-foreground">产物</p>
          <p className="text-muted-foreground">
            dist/forui_0.1.0_x64-setup.exe
          </p>
          <Separator />
          <p className="font-medium text-foreground">步骤</p>
          <p className="text-muted-foreground">
            编译 28s · 打包 9s · 签名 5s
          </p>
        </div>
      </Sheet>
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/* 画廊主体                                                                    */
/* -------------------------------------------------------------------------- */

const OVERLAY_SNIPPET = `// 路由驱动：PageMeta 里给子页加 parent="app"，打开即浮在父页之上
<PageOverlay
  open                       // 受控开关；路由驱动时由 PageOutlet 注入
  title="导入"
  parentPath="/assetvault"   // 关闭时回到的父路由
  dirty={pendingCount > 0}   // 有未保存内容 → 关闭前确认
  onClose={() => setOpen(false)}  // 缺省则写回 parentPath 的 hash
>
  <AssetImportPage />
</PageOverlay>`;

function OverlayPageDemo() {
  const [open, setOpen] = React.useState(false);
  const [dirty, setDirty] = React.useState(false);

  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center gap-3">
        <Button size="sm" onClick={() => setOpen(true)}>
          打开浮层页
        </Button>
        <label className="flex w-fit items-center gap-1.5 text-xs text-muted-foreground">
          <Checkbox
            checked={dirty}
            onCheckedChange={(next) => setDirty(next === true)}
          />
          <span>模拟未保存内容（dirty）</span>
        </label>
      </div>
      <p className="text-2xs leading-relaxed text-muted-foreground">
        面板窗随窗口自适应，四周始终保留约 12px 灰边；点灰区或按 Esc
        返回父页，dirty=true 时先弹确认。下面的代码片段就是本卡片的用法。
      </p>
      <pre
        data-overlay-snippet
        className="overflow-x-auto rounded-md border border-border bg-muted/40 p-3 text-[length:var(--fs-2xs)] leading-relaxed text-muted-foreground"
      >
        <code>{OVERLAY_SNIPPET}</code>
      </pre>
      <PageOverlay
        open={open}
        title="浮层页 OverlayPage"
        parentPath="/components"
        dirty={dirty}
        onClose={() => setOpen(false)}
      >
        <div className="flex flex-col gap-3 p-4">
          <p className="text-sm">
            这是一个受控浮层：父页「组件画廊」仍在下面，面板浮在灰底之上。
          </p>
          <ul className="list-disc pl-5 text-sm text-muted-foreground">
            <li>面板尺寸自适应窗口，四周保留 12px 灰边，内容在面板内滚动</li>
            <li>点灰区或按 Esc 关闭；dirty=true 时先弹确认对话框</li>
            <li>路由驱动时只要在 PageMeta 里写 parent 字段，PageOutlet 自动接管</li>
          </ul>
          <div className="flex items-center gap-2">
            <Button size="sm" variant="outline" onClick={() => setOpen(false)}>
              关闭浮层
            </Button>
            <Button
              size="sm"
              variant="ghost"
              onClick={() => {
                setOpen(false);
                notify({ title: "浮层已关闭", description: "父页仍在原处。" });
              }}
            >
              关闭并提示
            </Button>
          </div>
        </div>
      </PageOverlay>
    </div>
  );
}

const DEMOS: Record<ComponentName, React.ComponentType> = {
  Button: ButtonDemo,
  Badge: BadgeDemo,
  Avatar: AvatarDemo,
  Card: CardDemo,
  Separator: SeparatorDemo,
  Input: InputDemo,
  Textarea: TextareaDemo,
  Checkbox: CheckboxDemo,
  Switch: SwitchDemo,
  Slider: SliderDemo,
  Select: SelectDemo,
  Combobox: ComboboxDemo,
  Segmented: SegmentedDemo,
  TagInput: TagInputDemo,
  DatePicker: DatePickerDemo,
  TimePicker: TimePickerDemo,
  Alert: AlertDemo,
  Progress: ProgressDemo,
  Empty: EmptyDemo,
  Toast: ToastDemo,
  Tooltip: TooltipDemo,
  Breadcrumb: BreadcrumbDemo,
  Tabs: TabsDemo,
  Pagination: PaginationDemo,
  Stepper: StepperDemo,
  SplitButton: SplitButtonDemo,
  ContextMenu: ContextMenuDemo,
  Skeleton: SkeletonDemo,
  HoverCard: HoverCardDemo,
  ScrollArea: ScrollAreaDemo,
  Resizable: ResizableDemo,
  Sheet: SheetDemo,
  OverlayPage: OverlayPageDemo,
};

interface GalleryGroup {
  category: ComponentCategory;
  items: (typeof entries)[number][];
}

function scrollToCategory(category: ComponentCategory) {
  document
    .getElementById(`cat-${category}`)
    ?.scrollIntoView({ behavior: "smooth", block: "start" });
}

export const route = {
  path: "/components",
  title: "组件",
  icon: "Boxes",
  group: "示例",
  order: 20,
  desc: "全部基础组件的真实示例与删留建议",
  status: "core",
  edition: "suite",
} as const satisfies PageMeta;

export default function ComponentsPage() {
  const [query, setQuery] = React.useState("");
  const [demoOnly, setDemoOnly] = React.useState(false);
  const [removableOnly, setRemovableOnly] = React.useState(false);

  const hasFilters = query.trim() !== "" || demoOnly || removableOnly;

  const resetFilters = () => {
    setQuery("");
    setDemoOnly(false);
    setRemovableOnly(false);
  };

  const filtered = React.useMemo(() => {
    const keyword = query.trim().toLowerCase();
    return entries.filter((entry) => {
      if (keyword && !entry.name.toLowerCase().includes(keyword)) return false;
      if (demoOnly && entry.status !== "demo") return false;
      if (removableOnly && entry.status === "core") return false;
      return true;
    });
  }, [query, demoOnly, removableOnly]);

  const groups = React.useMemo<GalleryGroup[]>(
    () =>
      CATEGORY_ORDER.map((category) => ({
        category,
        items: filtered.filter((entry) => entry.category === category),
      })).filter((group) => group.items.length > 0),
    [filtered],
  );

  return (
    <div
      className="page-pad h-full overflow-y-auto"
      data-components-gallery
      data-component-count={entries.length}
    >
      <div className="mx-auto flex w-full max-w-[1120px] flex-col gap-5 pb-12">
        <header className="flex flex-col gap-3">
          <div className="flex flex-wrap items-end justify-between gap-3">
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <h1 className="text-3xl font-semibold tracking-tight">
                  组件画廊
                </h1>
                <Badge variant="outline" className="num">
                  {entries.length} 个
                </Badge>
              </div>
              <p className="mt-1 max-w-[64ch] text-sm leading-relaxed text-muted-foreground">
                每个组件都给出用途、可真实操作的示例和删留建议。先看左侧分类，
                再用下面的筛选缩小范围；下拉、菜单、抽屉都是页内绝对定位，
                需要「父页留在下面、子页浮在上面」的整页浮层时用 OverlayPage。
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-1.5">
              <Badge>core {STATUS_COUNTS.core}</Badge>
              <Badge variant="secondary">keep {STATUS_COUNTS.keep}</Badge>
              <Badge variant="outline">demo {STATUS_COUNTS.demo}</Badge>
            </div>
          </div>

          <Separator />

          <div className="flex flex-wrap items-center gap-x-4 gap-y-3">
            <div className="relative w-full sm:w-64">
              <Search className="pointer-events-none absolute left-2.5 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
              <Input
                value={query}
                onChange={(event) => setQuery(event.target.value)}
                placeholder="按组件名搜索…"
                aria-label="搜索组件"
                className="h-8 pl-8 pr-8 text-xs"
              />
              {query ? (
                <button
                  type="button"
                  aria-label="清空搜索"
                  onClick={() => setQuery("")}
                  className="absolute right-2 top-1/2 -translate-y-1/2 rounded-sm text-muted-foreground transition-colors hover:text-foreground"
                >
                  <X className="size-3.5" />
                </button>
              ) : null}
            </div>

            <label className="flex items-center gap-2 text-xs">
              <Switch checked={demoOnly} onCheckedChange={setDemoOnly} />
              <span>只看 demo</span>
            </label>
            <label className="flex items-center gap-2 text-xs">
              <Switch
                checked={removableOnly}
                onCheckedChange={setRemovableOnly}
              />
              <span>只看可删</span>
            </label>

            <span className="num text-2xs text-muted-foreground">
              显示 {filtered.length} / {entries.length}
            </span>

            {hasFilters ? (
              <Button
                size="sm"
                variant="ghost"
                onClick={resetFilters}
                className="h-7 px-2 text-xs"
              >
                <RotateCcw /> 清除筛选
              </Button>
            ) : null}
          </div>
        </header>

        <div className="flex items-start gap-6">
          <aside className="sticky top-3 hidden w-40 shrink-0 self-start lg:block">
            <nav
              aria-label="组件分类"
              className="flex flex-col gap-0.5 rounded-xl border border-border bg-card p-2 shadow-sm"
            >
              <p className="px-2 py-1 text-2xs font-medium uppercase tracking-wide text-muted-foreground">
                分类
              </p>
              {groups.map((group) => (
                <button
                  key={group.category}
                  type="button"
                  onClick={() => scrollToCategory(group.category)}
                  className="flex items-center justify-between gap-2 rounded-md px-2 py-1.5 text-left text-xs text-muted-foreground transition-colors hover:bg-accent hover:text-accent-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/50"
                >
                  <span>{group.category}</span>
                  <span className="num text-2xs text-muted-foreground">
                    {group.items.length}
                  </span>
                </button>
              ))}
              <Separator className="my-1" />
              <p className="px-2 pb-1 text-2xs leading-relaxed text-muted-foreground">
                共 {entries.length} 个组件
                <br />
                无弹窗 · 无遮罩
              </p>
            </nav>
          </aside>

          <div className="flex min-w-0 flex-1 flex-col gap-7">
            {groups.length === 0 ? (
              <Empty
                icon={<Search />}
                title="没有匹配的组件"
                description="换个组件名，或者关掉「只看 demo / 只看可删」开关。"
                action={
                  <Button size="sm" variant="outline" onClick={resetFilters}>
                    <RotateCcw /> 清除筛选
                  </Button>
                }
              />
            ) : (
              groups.map((group) => (
                <section
                  key={group.category}
                  id={`cat-${group.category}`}
                  className="scroll-mt-4"
                >
                  <div className="mb-3 flex items-center gap-2">
                    <h2 className="text-sm font-semibold">
                      {group.category}
                    </h2>
                    <span className="num text-2xs text-muted-foreground">
                      {group.items.length}
                    </span>
                    <Separator className="flex-1" />
                  </div>

                  <div className="flex flex-col gap-3">
                    {group.items.map((entry) => {
                      const Demo = DEMOS[entry.name];
                      return (
                        <article
                          key={entry.name}
                          data-component-section
                          data-component={entry.name}
                          data-status={entry.status}
                          className="rounded-xl border border-border bg-card p-4 shadow-sm"
                        >
                          <div className="flex flex-wrap items-center gap-2">
                            <h3 className="text-sm font-semibold">
                              {entry.name}
                            </h3>
                            <Badge
                              variant={STATUS_VARIANT[entry.status]}
                              title={STATUS_LABELS[entry.status]}
                            >
                              {entry.status}
                            </Badge>
                            <code className="truncate text-2xs text-muted-foreground">
                              {entry.file}
                            </code>
                          </div>
                          <p className="mt-1 text-xs leading-relaxed text-muted-foreground">
                            {entry.use}
                          </p>

                          <div className="mt-3 rounded-lg border border-border bg-background p-3">
                            <Demo />
                          </div>

                          <p className="mt-2 text-2xs leading-relaxed text-muted-foreground">
                            <span className="font-medium text-foreground/70">
                              何时删：
                            </span>
                            {entry.remove}
                          </p>
                        </article>
                      );
                    })}
                  </div>
                </section>
              ))
            )}

            <p className="text-2xs leading-relaxed text-muted-foreground">
              提示：本页所有交互都发生在页面内部；下拉、右键菜单、悬浮卡与抽屉均为绝对定位，
              不创建遮罩层，也不 lock 页面滚动。组件源码均在 src/components/ui/ 下，
              删留判断以每个文件顶部的注释与本页 catalog 为准。
            </p>
          </div>
        </div>
      </div>
    </div>
  );
}
