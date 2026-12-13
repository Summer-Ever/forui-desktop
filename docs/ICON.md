# 图标规范（Icon）

结论先行：

1. **只用 `lucide-react`**，不引入第二套图标库、不用 emoji 当图标、不手写 `<svg>` 业务图标。
2. 页面/应用入口图标不是直接写组件，而是写**图标名字符串**；这个名字必须先在
   `src/lib/page-meta.ts` 的 `ICONS` 映射里登记，否则**静默回退成 `Box`**。
3. 尺寸只有三档：**16 / 18 / 20 px**；颜色一律继承 `currentColor`，用设计令牌的
   `text-*` 类，禁止写 `#hex`、`text-amber-500` 这类调色板类。
4. 应用安装包/窗口图标（`src-tauri/icons/*`）不属于本文范围；本文只讲界面内图标。

依据：`src/lib/page-meta.ts`、`src/components/section-header.tsx`、
`src/components/ui/empty.tsx`、`src/components/tile.tsx`、`src/components/ui/button.tsx`。

---

## 1. 四类图标，别混用

| 类型 | 配置位置 | 形状 | 谁改 |
| --- | --- | --- | --- |
| 应用入口图标（侧栏 app 条目） | `APP_NAV_META`（`src/lib/page-meta.ts`） | `LucideIcon` 组件 | 改导航结构时由维护者改 |
| 页面图标（侧栏普通页 / 命令面板） | `PageMeta.icon` | **字符串**，如 `"Table2"` | 加页面的人改 |
| 按钮/工具条里的功能图标 | 组件 JSX | 直接 import 组件，如 `<Plus />` | 页面作者 |
| 空态插图 | `<Empty icon={...}>` | 一个 20px 的 lucide 图标，套在 40px 圆底里 | 页面作者 |

> 页面图标为什么是字符串：页面通过 `import.meta.glob` 自动注册，glob 无法解析动态
> lucide import，所以 `page-meta.ts` 维护了一张显式映射表。**不是所有 lucide 图标都能直接用。**

### 1.1 当前允许的页面图标（`ICONS` 共 14 个）

`Bell` `Box` `Boxes` `CircleHelp` `ClipboardList` `FolderKanban` `Info` `Layers`
`LayoutDashboard` `ListChecks` `ScrollText` `Search` `Settings2` `Table2`

```ts
// ✅ 正确：名字在 ICONS 里
export const route: PageMeta = { /* … */ icon: "Table2" };

// ❌ 错误：lucide 有 Activity，但 ICONS 没登记 → 侧栏显示成 Box，且没有报错
export const route: PageMeta = { /* … */ icon: "Activity" };

// ❌ 类型错误：icon 字段是 string，不是组件
export const route: PageMeta = { /* … */ icon: Table2 };
```

要新增一个页面图标（例如 `Rocket`）：

1. 在 `src/lib/page-meta.ts` 顶部的 lucide import 里加 `Rocket`；
2. 在 `ICONS` 映射里加 `Rocket,`；
3. 再在 `PageMeta.icon` 里写 `"Rocket"`。

这两步都在 `src/` 下，属于共享改动；并行开发时先和负责人确认，别在自己的页面 PR 里
顺手改共享映射（容易和别人的改动冲突）。

`npm run new:page` 会从 `ICONS` 读取真实列表并在参数非法时直接报错，不会生成一个
“看起来有图标、实际显示 Box”的页面。

---

## 2. 尺寸：16 / 18 / 20

| 尺寸 | Tailwind | 用在哪 | 例子 |
| --- | --- | --- | --- |
| 16px | `size-4`（按钮内由 `[&_svg]:size-4` 自动兜底） | 按钮、导航行、工具条、表格操作 | `<Plus />` 放在 `<Button>` 里 |
| 18px | `size-[18px]` | 高密度信息块/指标卡的前缀图标 | `src/components/tile.tsx` 的 `tile-suffix` 前缀 |
| 20px | `size-5`（`Empty` 内部 `[&>svg]:size-5`） | 空态插图、引导卡 | `<Empty icon={<Inbox />} … />` |

补充：

- 14px（`size-3.5`）只用于行内元信息（时间、计数、次级标签），不要拿它当按钮图标。
- 图标本身不要写 `w-5 h-5` 和 `size-5` 混用；统一 `size-*`。
- 图标-only 按钮必须给 `aria-label`（或可见文字 + `sr-only`），并配 `Tooltip`；
  纯装饰图标加 `aria-hidden="true"`。

```tsx
import { Plus, RefreshCw } from "lucide-react";

import { Button } from "@/components/ui/button";

<Button size="sm">
  <Plus aria-hidden="true" />
  新建
</Button>

<Button size="icon" variant="ghost" aria-label="刷新">
  <RefreshCw aria-hidden="true" />
</Button>
```

`Button` 的 base class 已包含 `[&_svg]:size-4 [&_svg]:shrink-0`，所以按钮里的图标
**不用再写尺寸**；写了反而可能和 `size-4` 打架。

---

## 3. 颜色：只用令牌，不碰调色板

lucide 图标默认 `stroke="currentColor"`，所以颜色由父级文字色决定：

| 语义 | 写法 | 场景 |
| --- | --- | --- |
| 默认 | `text-foreground`（或不写，继承） | 正文/按钮内 |
| 次要 | `text-muted-foreground` | 搜索框、说明、空态图标 |
| 强调 | `text-primary` | 成功、选中、主操作 |
| 危险 | `text-destructive` | 删除、错误 |
| 侧栏 | `text-sidebar-foreground` / `text-sidebar-primary` | 应用壳内部 |

```tsx
// ✅
<Search className="size-4 text-muted-foreground" aria-hidden="true" />

// ❌ 硬编码颜色：主题/暗色/强调色切换时不会跟着变
<Search className="size-4 text-zinc-400" />
<Search style={{ color: "#71717a" }} />
<Search className="size-4 text-amber-500" />
```

设计令牌定义在 `src/index.css` 的 `:root` / `.dark` / `html[data-accent]`，颜色变量名
见 `docs/SKELETON.md` 第 3.6 节。需要“警告色”时用 `<Alert variant="warning">`，
不要自己挑一个 amber。

---

## 4. 应用图标 vs 页面图标 vs 空态插图

### 应用图标（侧栏 app 条目）

- 来源：`APP_NAV_META`，当前三个应用固定为 `Boxes`（TunnelDeck）、
  `LayoutDashboard`（LegionAuto）、`Boxes`（素材库）。
- 加应用/改图标属于导航结构调整，不在“加一个页面”的范围内。
- 应用图标不写在页面的 `PageMeta` 里；页面只写 `app: "tunneldeck" | "legion" | "assetvault"`。

### 页面图标

- 写在 `PageMeta.icon`，只影响侧栏/命令面板/窗口标题旁边的图标。
- 子页面（`parent`）通常复用父应用的图标语义，但可以不同；不要为了“好看”频繁换。

### 空态插图

`Empty` 会把传入图标套进 40px 圆底，并把 svg 限制为 20px：

```tsx
import { Inbox } from "lucide-react";

import { Empty } from "@/components/ui/empty";

<Empty
  icon={<Inbox />}          // 只传一个 lucide 组件，不要传 <img> / 大插画
  title="还没有数据"
  description="导入或新建后，这里会出现列表。"
/>
```

不要：

- 传多色 SVG / PNG 插画（`Empty` 的圆底只适合单色线性图标）；
- 在 `Empty` 外再包一层 `text-primary` 之类的颜色（空态图标应保持
  `text-muted-foreground`，由 `Empty` 自己控制）；
- 用 emoji（`📭`）代替图标：不同系统字体渲染不一致，且无法继承颜色。

---

## 5. 自检清单

- [ ] `PageMeta.icon` 是 `ICONS` 里的名字，不是组件、不是小写。
- [ ] 页面内图标来自 `lucide-react`，没有手写 `<svg>`、没有 emoji。
- [ ] 尺寸只用 `size-4` / `size-[18px]` / `size-5`（按钮内交给 Button 的 `[&_svg]`）。
- [ ] 颜色只用 `text-foreground` / `text-muted-foreground` / `text-primary` /
      `text-destructive` 等令牌类，没有 `#hex`、`text-zinc-*`、`text-amber-*`。
- [ ] 图标-only 按钮有 `aria-label`；装饰图标有 `aria-hidden`。
- [ ] 空态只传单个 lucide 图标给 `<Empty icon={...}>`。
