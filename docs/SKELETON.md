# Forui Desktop 骨架地图与页面规范

> 读者：第一次接手这个仓库、需要在 10 分钟内加一个页面的人。
> 结论先行：**只需新建一个 `src/pages/<name>-page.tsx`，导出 `route` 和组件**。
> 路由、侧栏、命令面板、窗口标题都会自动出现；不要手写路由表，不要改 `App.tsx`。

本文所有路径、字段、组件名均已对照当前代码（`src/lib/page-meta.ts`、
`src/lib/page-modules.ts`、`src/components/app-shell.tsx`、`package.json`）核对。
相关文档：

- 新增页面步骤与错误清单：[PAGE-RECIPE.md](./PAGE-RECIPE.md)
- 图标规则：[ICON.md](./ICON.md)
- 侧栏排序/应用聚合：[NAVIGATION.md](./NAVIGATION.md)

---

## 1. 结构地图

### 1.1 启动链

| 顺序 | 文件 | 作用 |
| --- | --- | --- |
| 1 | `index.html` | 挂载点 `#root`；hash 路由，不需要服务端 |
| 2 | `src/main.tsx` | `React.StrictMode` → `App`；引入 `./index.css` |
| 3 | `src/App.tsx` | Provider 树、显示缩放、文档标题、启动日志、Toast |
| 4 | `src/components/app-shell.tsx` | 侧栏 / 拖拽标题区 / 内容区 / 窗口控件 / 命令面板 |
| 5 | `src/components/page-outlet.tsx` | 按 hash 选中页面；应用子页外面套 `PageOverlay` |
| 6 | `src/pages/<name>-page.tsx` | 你的页面 |

`src/App.tsx` 的真实嵌套顺序（改 Provider 前先读这段）：

```tsx
<PreferencesProvider>
  <TooltipProvider delayDuration={250}>
    <ScaledRoot>                 {/* CSS zoom + --fs-* 设备像素对齐 */}
      <ErrorBoundary>
        <AppShell />
      </ErrorBoundary>
      <ToastHost />              {/* sonner，bottom-right */}
    </ScaledRoot>
    <ResizeEdges />              {/* 无边框窗口拖拽边 */}
  </TooltipProvider>
</PreferencesProvider>
```

页面里**不要再包** `PreferencesProvider` / `TooltipProvider` / `ScaledRoot`；直接用
`usePreferences()`、`Tooltip` 即可。

### 1.2 目录树：标出“只在哪里加代码”

```
src/
├─ main.tsx                    入口，不改
├─ App.tsx                     Provider 树，不改
├─ index.css                   设计令牌 + 布局工具类（改前先读 §3.6）
├─ components/
│  ├─ app-shell.tsx            侧栏/内容区外壳，不改（并行开发中）
│  ├─ page-outlet.tsx          路由 -> 页面，不改
│  ├─ page-overlay.tsx         应用子页浮层，直接用，不改
│  ├─ section-header.tsx       页面头，直接用
│  ├─ data-table/              表格家族，直接用
│  └─ ui/                      shadcn 基础件，直接用
├─ lib/
│  ├─ page-meta.ts             PageMeta / icon 白名单 / 注册表，不改
│  ├─ page-modules.ts          import.meta.glob 自动注册，不改
│  ├─ navigation.ts            hash <-> slug，不改
│  ├─ preferences.tsx          偏好（主题/缩放/密度/字体）
│  ├─ display.tsx              useHostTextScale / DisplayMetrics
│  ├─ crisp.ts                 字体像素对齐
│  └─ notify.ts                toast 封装
├─ apps/<domain>/              ✚ 可选：新业务的数据层
│  ├─ types.ts
│  ├─ tauri-bridge.ts          invoke 封装 + mock + 错误归一
│  ├─ store.ts                 useSyncExternalStore 快照 + actions
│  └─ format.ts                纯函数
└─ pages/
   └─ <name>-page.tsx          ✚ 唯一必加的文件
```

### 1.3 路由如何生效（不要手写路由表）

1. `src/lib/page-modules.ts` 用
   `import.meta.glob(["/src/pages/*-page.tsx", "!/src/pages/impose-*-page.tsx"], { eager: true })`
   收集所有页面模块；
2. `page-meta.ts` 读取每个模块的 `route: PageMeta`，按 `PAGE_GROUP_ORDER` → `order` → `title` 排序；
3. `page-outlet.tsx` 用 `findPage(route) ?? PAGES[0]` 选中页面；
4. `routeFromHash()` 去 `#`、去尾斜杠、**转小写**；所以 `path` 必须小写、无尾斜杠。

推论：

- 文件名必须以 `-page.tsx` 结尾，否则 glob 不匹配；
- 文件必须导出 `route`，否则页面不会注册（组件存在也没用）；
- 组件可以是 `export default`，也可以是**首字母大写的命名导出**（`resolveComponent` 兼容旧页面）；
- 没有手写路由表可改；新增页面不需要动 `navigation.ts`、`App.tsx`、`page-outlet.tsx`。

`src/pages/impose-*-page.tsx` 属于另一个 edition，被 suite 构建的 glob 排除；不要用
`impose-` 前缀命名普通页面。

---

## 2. 页面契约（PageMeta）

### 2.1 全部字段

定义在 `src/lib/page-meta.ts`：

```ts
export interface PageMeta {
  path: string;        // 路由 slug，以 "/" 开头，小写 kebab，无尾斜杠
  title: string;       // 侧栏/命令面板/窗口标题
  icon: string;        // 必须是 ICONS 白名单里的 lucide 名称
  group: PageGroup;    // "主导航" | "工具" | "示例"
  order: number;       // 同组排序；只影响默认顺序
  desc: string;        // 一句话：给谁、解决什么
  status: PageStatus;  // "core" | "keep" | "demo"
  edition?: "suite" | "impose"; // 省略 = 两个 edition 都有
  app?: PageApp;       // 应用归属：tunneldeck | legion | assetvault
  parent?: string;     // 应用子页的父路由，必须等于根页 path
}
```

| 字段 | 必填 | 真实含义与坑 |
| --- | --- | --- |
| `path` | 是 | `findPage` 精确匹配；`routeFromHash` 会小写化。写 `/Foo` 或 `/foo/` 都匹配不到，页面会静默回退到 `PAGES[0]`。 |
| `title` | 是 | 同时用于侧栏、`Ctrl+K`、`document.title`；重复 title 不会报错，但搜索会分不清。 |
| `icon` | 是 | `pageIcon()` 查 `ICONS` 表，**不是**任意 lucide 名；未登记会静默变成 `Box`（见 `ICON.md`）。 |
| `group` | 是 | 必须是 `PAGE_GROUP_ORDER` 的成员；逗号/空格/错字都会让页面从侧栏消失。 |
| `order` | 是 | 数字，小在前；新页面默认放同组末尾。 |
| `desc` | 是 | 一行中文，会出现在命令面板/页面头，建议 12–28 字。 |
| `status` | 是 | 仅作标记：`core` 核心、`keep` 保留、`demo` 演示；目前不参与过滤。 |
| `edition` | 否 | `impose` 页面会被 suite 的 glob 排除；`suite` 页面不会进 impose 构建。 |
| `app` | 否 | 只有三个应用子页需要；普通页面留空。 |
| `parent` | 否 | 只有应用子页需要；根页留空。写错会变成“普通页面 + 不套浮层”或 404 回退。 |

`PageStatus` 没有运行时行为，不要指望 `status: "demo"` 会自动隐藏页面。

### 2.2 两种合法写法

普通页面：

```tsx
import type { PageMeta } from "@/lib/page-meta";

export const route: PageMeta = {
  path: "/foo",
  title: "Foo 面板",
  icon: "Boxes",
  group: "工具",
  order: 60,
  desc: "把 Foo 的输入整理成可导出的结果",
  status: "keep",
};

export default function FooPage() {
  return <div className="page-pad">…</div>;
}
```

应用子页（如 LegionAuto）：

```tsx
export const route: PageMeta = {
  path: "/legion-rules",
  title: "自动化规则",
  icon: "ListChecks",
  group: "主导航",
  order: 20,
  desc: "触发条件 → 目标模式/命令 的规则增删改",
  status: "core",
  edition: "suite",
  app: "legion",
  parent: "/legion",     // 必须等于根页 path
};
```

### 2.3 组件与 props

- 组件类型是 `React.ComponentType<Record<string, never>>`，因此**默认不接收任何 props**。
- 只有两个例外由 `src/components/page-outlet.tsx` 注入：
  - `/overview`：`onNavigateToWorkspace: () => void`
  - `/settings`：`focus: { key: SettingsFocusKey; nonce: number } | null`
- 需要全局状态请用 `usePreferences()` 或自己的 store，不要往 `PageMeta` 里塞 props。
- 应用子页（有 `parent`）会被 `PageOverlay` 包住；**页面自己不要再套一层浮层**。

### 2.4 注册表 API（排错时用）

```ts
import {
  PAGES, PAGE_PATHS, DEFAULT_PAGE_PATH,
  findPage, pageIcon, pagesByGroup, pagesForEdition, appSections,
} from "@/lib/page-meta";

findPage("/foo");       // RegisteredPage | undefined
PAGE_PATHS;             // string[]
pagesByGroup();         // { group, pages }[]（已过滤 app/parent，空组消失）
appSections();          // 三个应用的 root + children
```

`DEFAULT_PAGE_PATH`：impose 构建是 `/impose-import`，suite 是 `/overview`。
未知 hash 不会 404，而是渲染 `PAGES[0]`（通常是 `/overview`）。

---

## 3. 布局规范

### 3.1 外壳几何（`app-shell.tsx`）

- 侧栏：默认 240px，可拖 200–380px；收成 56px 图标栏；窗口 < 900px 变抽屉
  （scrim + 宽度 `min(320, max(200, 78% 布局宽))` 的面板）。
- 顶部：36px `data-tauri-drag-region` 纯拖拽区；右上角是原生窗口按钮（`window-controls.tsx`）。
- 内容区：`<main class="content-container relative flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden rounded-tl-[10px] bg-background">`。
- **没有全局状态栏**。状态反馈用：页头 `trailing`、页内 `Alert`、`notify()` toast；侧栏底部只有固定的“关于”和用户卡。
- 内容块与侧栏同色系（无分割线），所以页面自己不要再画外框大卡片。

### 3.2 页面骨架（默认选择）

```tsx
import { Plus } from "lucide-react";

import { SectionHeader } from "@/components/section-header";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Empty } from "@/components/ui/empty";
import type { PageMeta } from "@/lib/page-meta";

export const route: PageMeta = {
  path: "/foo",
  title: "Foo",
  icon: "Boxes",
  group: "工具",
  order: 60,
  desc: "一句话说明",
  status: "keep",
};

export default function FooPage() {
  return (
    <div className="page-pad flex h-full flex-col gap-4 overflow-y-auto">
      <SectionHeader
        title="Foo"
        subtitle="一句话说明这个页面解决什么问题。"
        trailing={
          <Button type="button">
            <Plus aria-hidden="true" />
            新建
          </Button>
        }
      />

      <Card className="min-w-0">
        <CardContent className="pt-6">
          <Empty title="还没有数据" description="点击右上角「新建」开始。" />
        </CardContent>
      </Card>
    </div>
  );
}
```

### 3.3 五种固定搭配

| 场景 | 根节点 | 说明 |
| --- | --- | --- |
| 普通长页（默认） | `page-pad h-full overflow-y-auto` | 整页滚动；卡片之间 `gap-4` |
| 固定工作台（表格/双栏） | `page-pad flex h-full flex-col gap-4 overflow-hidden` | 内部用 `min-h-0 flex-1` 分区，滚动交给表格 |
| 仪表盘 | `page-pad h-full overflow-y-auto` + `kpi-grid` + `split-grid` | 参考 `overview-page.tsx` |
| 应用子页（在 Overlay 里） | `page-pad flex flex-col gap-4` | **不要**加 `h-full overflow-y-auto`，否则双滚动条 |
| 长文/帮助 | 外层 `page-pad flex h-full flex-col overflow-hidden`，内层 `mx-auto max-w-[1000px] overflow-y-auto` | 参考 `help-page.tsx` |

间距：

- Tailwind 的 `--spacing` 是 `4px`；常用 `gap-2`(8) / `gap-3`(12) / `gap-4`(16) / `gap-5`(20) / `gap-6`(24)。
- 页面内边距统一由 `.page-pad` 提供：`20px 24px 28px`；窄容器（<620px）自动变 `16px 16px 24px`。
- 相邻区块用 16 或 20，不要 13/17/23 这种奇数；`mt-1.5` 只用于文本行间微调。

### 3.4 页面头、工具栏、内容、空/加载/错误

页面头统一 `SectionHeader`（**本仓库没有 `PageHeader` 组件**）：

```tsx
<SectionHeader
  title="隧道"
  subtitle="本地优先的隧道管理。"
  trailing={<Button variant="outline">全部启动</Button>}
/>
```

- `SectionHeader` 已带 `pr-[116px]`，给窗口按钮让位；页面不要再自己在右上角放固定按钮。
- 标题 `text-lg`，副标题 `text-sm text-muted-foreground`；一个页面只用一个 `SectionHeader`。

工具栏 / 筛选栏：

```tsx
<div className="flex flex-wrap items-center gap-2">
  <Button variant="outline">筛选</Button>
  <Button variant="ghost">重置</Button>
  <div className="ml-auto flex items-center gap-2">
    <Button>新建</Button>
  </div>
</div>
```

表格页优先用 `TableToolbar`（搜索 + filters + actions + panel），不要手写第二套。

内容区：

- 卡片用 `rounded-xl bg-card shadow-sm`；列表容器加 `overflow-hidden` 防止圆角漏底。
- 双栏用 `grid gap-4 lg:grid-cols-[3fr_2fr]` 或现成的 `.split-grid`。
- 指标卡用 `.kpi-grid`，数字加 `num` 类（tabular-nums）。

空态：

```tsx
<Empty
  icon={<Inbox className="size-5" />}   // 省略时默认 Inbox
  title="还没有隧道"
  description="从旧配置导入，或新建一条。"
  action={<Button>新建隧道</Button>}
/>
```

加载态：

```tsx
<Card>
  <CardContent className="space-y-3 pt-6">
    <Skeleton className="h-4 w-40" />
    <SkeletonText lines={3} />
  </CardContent>
</Card>
```

错误态：

```tsx
<Alert
  variant="destructive"
  title="读取失败"
  description={error}
  action={<Button size="sm" variant="outline" onClick={retry}>重试</Button>}
/>
```

规则：

- 页面必须有且只有三态之一：ready / loading / error；不要“加载中空白”。
- 错误文案要可操作：发生了什么 + 下一步；不要只显示原始异常。
- 通知用 `notify()`（`@/lib/notify`）；不要在页面里直接 `import { toast } from "sonner"`。

### 3.5 圆角、阴影、层级

- `--radius: 10px`：`rounded-md`≈8、`rounded-lg`≈10、`rounded-xl`≈14、`rounded-2xl`≈16。
- 卡片：`rounded-xl border border-border bg-card shadow-sm`；浮层：`rounded-2xl shadow-2xl`；抽屉：`shadow-xl`。
- z-index 约定（实际用法）：

| z | 用途 |
| --- | --- |
| 10 | 浮层内关闭按钮、侧栏浮标 |
| 20 | 抽屉、应用内确认层 |
| 30 | 移动端遮罩、下拉/气泡 |
| 40 | 移动端抽屉 |
| 50 | `PageOverlay`、命令面板、窗口按钮、Tooltip/Select |

页面内不要用 `z-[999]`；需要盖住浮层时先想清楚层级归属。

### 3.6 颜色令牌：禁止硬编码

`src/index.css` 的 `:root` / `.dark` 定义原始变量，`@theme inline` 映射成 Tailwind 类；
暗色由 `src/lib/theme.ts` 的 `darkTokens()` 按用户设置（0–100 亮度、9 套强调色）运行时覆盖。

| 令牌 | Tailwind 用法 | 用途 |
| --- | --- | --- |
| `--background` / `--foreground` | `bg-background text-foreground` | 页面底/正文 |
| `--card` / `--card-foreground` | `bg-card text-card-foreground` | 卡片 |
| `--popover` / `--popover-foreground` | `bg-popover text-popover-foreground` | 浮层、下拉 |
| `--muted` / `--muted-foreground` | `bg-muted text-muted-foreground` | 次要块、说明文字 |
| `--accent` / `--accent-foreground` | `bg-accent text-accent-foreground` | hover 态 |
| `--primary` / `--primary-foreground` | `bg-primary text-primary-foreground` | 主操作、选中 |
| `--secondary` / `--secondary-foreground` | `bg-secondary` | 次按钮 |
| `--destructive` / `--destructive-foreground` | `bg-destructive` | 危险操作/错误 |
| `--border` / `--input` / `--ring` | `border-border` `ring-ring` | 描边与焦点环 |
| `--sidebar` / `--chrome` | `bg-sidebar` `bg-chrome` | 侧栏与窗口背景 |
| `--sidebar-foreground` / `--sidebar-accent` | `text-sidebar-foreground` `hover:bg-sidebar-accent` | 侧栏文字/hover |
| `--sidebar-item` / `--sidebar-item-active-bg/fg` | `text-[var(--sidebar-item)]` / `bg-[var(--sidebar-item-active-bg)]` | 侧栏条目（未映射为类；激活态另有 `text-[var(--sidebar-item-active-fg)]`） |

禁止：

- `text-red-500`、`bg-[#1f2937]`、`border-zinc-200` 这类绕过主题的写法（现有个别旧代码除外，不要扩散）；
- 用 `bg-white` / `text-black`；暗色模式下会刺眼；
- 自己 `if (dark) className="..."`；主题切换应只靠令牌。

没有“success/warning”专用令牌：`Alert` 内部已用 `primary`/`foreground` 处理；
需要成功色时用 `text-primary`，不要新造 `text-green-*`。后续可补语义令牌。

字体：

- 正文 `font-sans`（映射 `--font-ui`），标题 `font-display`（映射 `--font-heading`）；
- 字号统一用 `text-2xs/xs/sm/lg/xl/2xl/3xl`（映射 `--fs-*`，设备像素对齐）；
- 不要用 `text-[13px]` 或 `rem` 自造字号；数字列用 `num` 类。

---

## 4. 组件用法（可直接复制）

### 4.1 Button

```tsx
import { Plus, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";

<Button>保存</Button>
<Button variant="outline" size="sm">取消</Button>
<Button variant="ghost" size="icon" aria-label="删除">
  <Trash2 aria-hidden="true" />
</Button>
<Button variant="destructive">
  <Plus aria-hidden="true" />
  新建
</Button>
```

图标自动 16px（`[&_svg]:size-4`），不用自己写 `className="size-4"`。

### 4.2 Card

```tsx
import {
  Card, CardContent, CardDescription, CardHeader, CardTitle,
} from "@/components/ui/card";

<Card className="min-w-0">
  <CardHeader>
    <CardTitle>运行概览</CardTitle>
    <CardDescription>最近一次同步的统计。</CardDescription>
  </CardHeader>
  <CardContent className="grid gap-3 sm:grid-cols-3">
    <div className="num text-2xl font-bold">12</div>
  </CardContent>
</Card>
```

### 4.3 Badge

```tsx
import { Badge } from "@/components/ui/badge";

<Badge>运行中</Badge>
<Badge variant="secondary">已暂停</Badge>
<Badge variant="outline">草稿</Badge>
<Badge variant="destructive">失败</Badge>
```

### 4.4 SectionHeader

```tsx
import { SectionHeader } from "@/components/section-header";
import { Button } from "@/components/ui/button";

<SectionHeader
  title="素材库"
  subtitle="本地素材的导入、去重与预览。"
  trailing={
    <>
      <Button variant="outline" size="sm">刷新</Button>
      <Button size="sm">导入</Button>
    </>
  }
/>
```

### 4.5 TableToolbar + DataTable

```tsx
import * as React from "react";

import { DataTable } from "@/components/data-table/data-table";
import { TableToolbar } from "@/components/data-table/table-toolbar";
import type { DataTableColumn, SortState } from "@/components/data-table/types";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";

interface Row {
  id: string;
  name: string;
  size: number;
}

const columns: DataTableColumn<Row>[] = [
  { key: "name", header: "名称", cell: (row) => row.name, sortValue: (row) => row.name },
  { key: "size", header: "大小", cell: (row) => row.size, sortValue: (row) => row.size, align: "right", width: 96 },
];

export function DemoTable({ rows }: { rows: Row[] }) {
  const [query, setQuery] = React.useState("");
  const [sort, setSort] = React.useState<SortState | null>(null);
  const visible = rows.filter((row) => row.name.includes(query));

  return (
    <Card className="min-w-0 overflow-hidden">
      <TableToolbar
        query={query}
        onQueryChange={setQuery}
        placeholder="搜索名称…"
        actions={<Button size="sm">新建</Button>}
      />
      <DataTable
        columns={columns}
        rows={visible}
        rowKey={(row) => row.id}
        sort={sort}
        onSortChange={setSort}
        status="ready"
        emptyTitle="还没有数据"
        emptyDescription="新建一条后会出现在这里。"
      />
    </Card>
  );
}
```

`DataTable` 自带空/加载/错误三态；不要在外面再包一层 `Empty`。

### 4.6 Empty

```tsx
import { Inbox } from "lucide-react";

import { Button } from "@/components/ui/button";
import { Empty } from "@/components/ui/empty";

<Empty
  icon={<Inbox className="size-5" />}
  title="还没有导入记录"
  description="支持拖入文件夹，或从右上角选择目录。"
  action={<Button variant="outline">选择目录</Button>}
/>
```

### 4.7 Skeleton / SkeletonText

```tsx
import { Skeleton, SkeletonText } from "@/components/ui/skeleton";

<div className="space-y-3">
  <Skeleton className="h-5 w-48" />
  <SkeletonText lines={4} />
</div>
```

### 4.8 Alert

```tsx
import { Alert } from "@/components/ui/alert";

<Alert variant="warning" title="生成前请确认" description="有 2 个页面未绑定纸张。" />
<Alert variant="destructive" title="保存失败" description={message} />
```

### 4.9 Sheet（页内右侧抽屉）

```tsx
import { Button } from "@/components/ui/button";
import { Sheet } from "@/components/ui/sheet";

<div className="relative min-h-0 flex-1 overflow-hidden">
  <Sheet
    open={open}
    onOpenChange={setOpen}
    title="条目详情"
    description="只读预览"
    footer={<Button onClick={save}>保存</Button>}
  >
    <div className="p-4 text-sm">…</div>
  </Sheet>
</div>
```

`Sheet` 是无遮罩、绝对定位的，**父容器必须有 `relative` 和高度**，否则会撑不开。

### 4.10 PageOverlay（应用子页/临时浮层）

```tsx
import { PageOverlay } from "@/components/page-overlay";

<PageOverlay
  open={open}
  title="临时详情"
  parentPath="/catalog"
  onClose={() => setOpen(false)}
  maxWidth={980}
>
  <div className="page-pad">…</div>
</PageOverlay>
```

已注册的应用子页**不用手写**这一段：`PageOutlet` 会根据 `parent` 自动包。手写只用于
“不注册路由的临时浮层”。`PageOverlay` 内部已经处理滚动、Esc、遮罩、脏数据确认。

### 4.11 确认框（现状）

仓库**没有** `ConfirmDialog`/`AlertDialog` 封装。删除类操作用浏览器确认：

```tsx
import { notify } from "@/lib/notify";

if (!window.confirm("删除后不可恢复，确定继续？")) return;
await deleteRow(id);
notify({ title: "已删除", description: "记录已移除。" });
```

浮层关闭的“放弃修改”确认由 `PageOverlay` 内置（`dirty` + `confirmText`），不要重复实现。
后续若要统一视觉，建议新增 `ConfirmDialog`（本仓库目前没有该组件）。

---

## 5. 数据层：`bridge → store → format`

### 5.1 分层

```
页面 (pages/*-page.tsx)
  │  只读 store、只调 actions
  ▼
store.ts       快照 + 订阅 + 异步 action（没有 Zustand）
  ▼
backend 接口   页面可替换的契约（backend.ts）
  ├─ tauri-backend.ts  真实 invoke
  └─ mock-backend.ts   内存/localStorage 模拟
  ▼
tauri-bridge.ts  invoke 封装（若项目不拆 backend 接口，则这一层直接对页面）
```

三个实际范例：

- `src/apps/tunneldeck/`：`backend.ts` 定义 `TunnelDeckBackend` 接口；`tauri-backend.ts` 包
  `invoke`；`mock-backend.ts` 开发态；`store.ts` 用 `useSyncExternalStore` 管快照和 2s 轮询。
- `src/apps/assetvault/`：`tauri-bridge.ts` 直接暴露命令函数，返回值 `BridgeResult<T>`，
  `mocked` 标记是否走 mock；页面自己管理 UI 状态。
- `src/apps/legion/`：`api.ts` + `store.ts` + `derive.ts` 分层。

新页面照抄**最接近**的那个，不要混搭。

### 5.2 `tauri-bridge.ts` 职责

1. **唯一允许 import `@tauri-apps/api/core` 的地方**（页面、组件一律禁止裸调 `invoke`）。
2. 命令名常量化：`export const FOO_COMMANDS = { list: "foo_list" } as const;`
3. 参数/返回值类型化；Tauri 2 会把 JS camelCase 参数映射到 Rust snake_case。
4. mock 检测：统一用 `isTauriHost()`（`@/lib/tauri-host`，判断 `__TAURI_INTERNALS__`），
   不在页面里写 `window.__TAURI__`。
5. 错误归一：把后端错误转成带命令名的 `Error`，页面只展示 `error.message`。

最小实现参考 `templates/page/bridge.ts.template`：

```ts
export interface BridgeResult<T> {
  data: T;
  mocked: boolean;
}

async function call<T>(command: string, args?: Record<string, unknown>): Promise<BridgeResult<T>> {
  if (!isTauriHost()) return { data: mock<T>(), mocked: true };
  try {
    const module = await import("@tauri-apps/api/core");
    return { data: await module.invoke<T>(command, args), mocked: false };
  } catch (error) {
    throw new Error(`${command}: ${messageOf(error)}`);
  }
}
```

注意现有两套范例的差异：

- TunnelDeck 只在“命令未注册”时降级 mock（`isUnknownCommand`），业务错误照常抛；
- AssetVault 每个调用前判断 `bridgeAvailable()`，返回 `mocked: true`，**没有**统一 try/catch 归一。

新代码用模板的 `BridgeResult` + 单一 `call()`，不要两套混用。

### 5.3 store 约定（本项目没有 Zustand）

`package.json` 里没有 `zustand`；现有 store 的范式是
`useSyncExternalStore` + 模块级快照 + 私有 `commit()`：

```ts
let state: FooState = INITIAL;
const listeners = new Set<() => void>();

function commit(patch: Partial<FooState>): void {
  state = { ...state, ...patch };
  for (const listener of listeners) listener();
}

export function useFoo(): FooState {
  return React.useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    () => state,
  );
}

export const fooActions = {
  async load(): Promise<void> {
    commit({ status: "loading", error: null });
    try {
      const { data } = await bridge.list();
      commit({ status: "ready", rows: data });
    } catch (error) {
      commit({ status: "error", error: messageOf(error) });
    }
  },
};
```

约定：

- 快照必须是稳定引用；只在 `commit` 里整体替换。
- 页面不直接 `commit`，只调 `fooActions.*`。
- action 内部捕获并写入 `error`，不要把 promise rejection 丢给 JSX 事件。
- 轮询/订阅在页面 `useEffect` 清理，参考 `tunneldeck/store.ts` 的 2 秒轮询。

### 5.4 format 纯函数

- `format.ts` 只做展示转换：时间、字节、百分比、截断、排序 key。
- 不 import React、不读 `window`、不发请求；输入输出同类型可测。
- 数字展示加 `num` 类；中文日期用 `Intl.DateTimeFormat("zh-CN")`，不要手写补零。

### 5.5 禁止

- 页面里 `import { invoke } from "@tauri-apps/api/core"`；
- 组件里判断 `isTauriHost()` 后分叉业务逻辑（应下沉到 bridge）；
- 把 `mocked` 当成功提示展示给最终用户（仅开发期可见，或用 `Badge variant="outline"` 标注“演示数据”）。

---

## 6. 验证规范

### 6.1 提交前命令

```powershell
npm run typecheck        # tsc -b（等价 npx tsc -b）
npm run lint             # oxlint
npm run build            # tsc -b && node scripts/build-web.mjs suite
npm run build:web:impose # 改到 impose edition 时
```

Rust 侧（需要本机 Rust 工具链，且不要与并行执行器抢锁时运行）：

```powershell
cd src-tauri
cargo test
```

> 说明：`package.json` 的 `build` 已经是 `tsc -b && node scripts/build-web.mjs suite`；
> 根 `README.md` 第 39 行注释仍写“vite build”，以 `package.json` 为准。

### 6.2 真机 CDP（Tauri 窗口）

启动时给 WebView2 开调试端口：

```powershell
$env:WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS='--remote-debugging-port=9222'
npm run tauri dev
```

连接：`http://127.0.0.1:9222`。现成脚本：

- `tools/real-shot.mjs`：连 9222，截图 + 收集视口/字体信息；
- `tools/cdp.mjs audit|eval|shot|console`：最小 CDP 工具；
- `tools/shoot.mjs`：不连 Tauri，直接用 Edge headless 跑 Vite `1420` 的截图回归。

最小 puppeteer 脚本骨架（`puppeteer-core` 已在 devDependencies）：

```js
// node .tmp/cdp-page-check.mjs "/foo" 1280 720
import puppeteer from "puppeteer-core";

const [route = "/overview", width = "1280", height = "720"] = process.argv.slice(2);
const browser = await puppeteer.connect({
  browserURL: "http://127.0.0.1:9222",
  defaultViewport: null,
});
const pages = await browser.pages();
const page = pages.find((p) => p.url().includes("1420")) ?? pages[0];
await page.bringToFront().catch(() => {});
await page.setViewport({ width: Number(width), height: Number(height), deviceScaleFactor: 1 });
await page.evaluate((hash) => { window.location.hash = hash; }, route);
await new Promise((resolve) => setTimeout(resolve, 350));

const facts = await page.evaluate(() => ({
  title: document.title,
  h2: document.querySelector("h2")?.textContent?.trim() ?? null,
  bodyOverflow: getComputedStyle(document.body).overflow,
  docScrollX: document.documentElement.scrollWidth > window.innerWidth,
  docScrollY: document.documentElement.scrollHeight > window.innerHeight,
}));
console.log(JSON.stringify(facts, null, 2));

await page.screenshot({ path: `.captures/${route.replaceAll("/", "") || "root"}-${width}x${height}.png` });
await browser.disconnect();
```

断言建议：

- `document.title` 包含页面 `title`；
- 页面 `h2` 存在且非空（`SectionHeader` 的标题）；
- 根节点不产生横向滚动（`scrollWidth <= innerWidth`）；
- 控制台无 error（可监听 `page.on("console")` / `pageerror`）。

### 6.3 截图归档

- 目录：`.captures/`（已有 200+ 张历史截图，不要删）。
- 命名：`<page>-<width>x<height>[-dark].png`，例如
  `workspace-1280x720.png`、`settings-900x500.png`、`overview-dark.png`。
- 至少覆盖 1280×720 和窄屏 900×500（断点 999/619 附近）。
- 截图前把 hash 切到页面；深色模式用 `page.emulateMediaFeatures` 或应用内设置。

### 6.4 新增页面的最小验收

```powershell
npm run typecheck
npm run new:page -- --path "/demo" --title "Demo" --icon Boxes --group 工具 --dry-run
node .tmp/cdp-page-check.mjs "/demo" 1280 720
```

- 侧栏出现 Demo，且分组正确；
- `#/demo` 直达不空白、不跳回 `/overview`；
- 命令面板 `Ctrl+K` 能搜到；
- 1280×720 / 900×500 无横向滚动、无控制台错误。

---

## 7. 一页速查

1. 复制 `templates/page/Page.tsx.template` 或跑 `npm run new:page -- --path "/foo" --title "Foo" --icon Boxes --group 工具`；
2. 文件名 `foo-page.tsx`，`route.path="/foo"`，组件默认导出；
3. 页面根：`page-pad h-full overflow-y-auto`（Overlay 子页去掉这两个）；
4. 头用 `SectionHeader`，列表用 `TableToolbar + DataTable`，空/加载/错误三态齐全；
5. 颜色只用令牌类，间距用 4 的倍数，图标只从 `ICONS` 选；
6. 数据走 `apps/<domain>/`，页面不裸调 `invoke`；
7. `npm run typecheck` → 真机 CDP → 截图归档。
