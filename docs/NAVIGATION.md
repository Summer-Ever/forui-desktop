# 侧栏导航契约（Navigation）

> **状态说明（2026-12）**：顺序存储与纯函数（`src/lib/nav-order.ts`）、React 绑定
> （`src/hooks/use-nav-order.ts`、`src/hooks/use-app-expansion.ts`）与侧栏接线
> （`src/components/app-shell.tsx`）均已落库，但仍在并行开发中；若 UI 行为与本文不一致，
> **以 `nav-order.ts` 和 `page-meta.ts` 的类型/函数为准**并回来更新本文。
>
> 已知缺口：恢复默认排序目前只在侧栏分组标题右侧（`data-sidebar-reset-order`），
> 设置页尚未提供入口。

结论先行：

- 侧栏是**三个有序列表**（`主导航` / `工具` / `示例`），应用条目和普通页面条目在同一个
  列表里，所以可以互相拖、可以跨分组拖。
- 三个套件应用（TunnelDeck / LegionAuto / 素材库）各是**一个父条目**，子页嵌在父条目下；
  当前路由所属应用自动展开，其它应用默认收起。
- 自定义顺序存 `localStorage`，键 `forui.nav.order.v1`；没有存储时回退到
  `order` 字段推导出的默认顺序。
- 加页面时：应用的子页写 `app` + `parent`；普通页面只写 `group`。**不要手写侧栏列表。**

---

## 1. 数据模型（`src/lib/nav-order.ts`）

```ts
export type NavEntry =
  | { kind: "app"; app: PageApp }
  | { kind: "page"; path: string };

export type NavOrder = Record<PageGroup, NavEntry[]>;

export interface NavPosition {
  group: PageGroup;
  index: number; // "插入到当前显示在第 index 位的元素之前"
}

export const NAV_ORDER_KEY = "forui.nav.order.v1";
```

条目 key 的文本形式（用于 `data-nav-entry`、拖拽标识）：

- 应用：`app:tunneldeck`、`app:legion`、`app:assetvault`
- 页面：`page:/overview`、`page:/data-table`（带前导 `/`）

`PageGroup` 当前只有三个值（`src/lib/page-meta.ts`）：

```ts
export type PageGroup = "主导航" | "工具" | "示例";
export const PAGE_GROUP_ORDER: PageGroup[] = ["主导航", "工具", "示例"];
```

> 旧版本曾把“应用”当成一个分组；现在不是。应用父条目默认出现在主导航顶部（拖拽后可
> 移到别的分组），普通页面按 `group` 分到三个列表。`pagesByGroup()` 已过滤掉
> `app` / `parent` 页面，**但不过滤 `/about`**；`/about` 由 `nav-order.ts` 的
> `ABOUT_PATH` 在排序层单独排除，侧栏底部固定显示。

### 1.1 持久化格式

`writeNavOrder()` 直接写 `JSON.stringify(NavOrder)`，即：

```json
{
  "主导航": [
    { "kind": "app", "app": "tunneldeck" },
    { "kind": "app", "app": "legion" },
    { "kind": "app", "app": "assetvault" },
    { "kind": "page", "path": "/overview" }
  ],
  "工具": [{ "kind": "page", "path": "/catalog" }],
  "示例": [{ "kind": "page", "path": "/components" }]
}
```

`readNavOrder()` 会先做 `reconcileNavOrder()` 再返回：

- 丢弃未知的 app、未知/重复的页面、`app`/`parent` 页面、`/about`；
- 把新版本新增、但存储里没有的页面补回其 `group` 末尾；
- 把缺失的应用条目补回主导航顶部；
- 存储损坏/不可用时返回 `null`（调用方回退默认顺序），不会抛异常。

`resetNavOrder()` 删除该 localStorage 键；`useNavOrder().reset()` 同时把内存状态切回
`defaultNavOrder()`。

---

## 2. 默认顺序

`defaultNavOrder()` 完全由页面注册表推导：

1. `appSections()` 按 `APP_NAV_ORDER = ["tunneldeck", "legion", "assetvault"]` 产出应用条目，
   只包含“确实注册了根页”的应用；
2. 每个分组的普通页面按 `PAGES` 的顺序（`order` 升序、同 order 按 title）；
3. 应用条目只放在 `主导航` 顶部，`工具` / `示例` 只有普通页面；
4. `/about` 固定在侧栏底部、不参与排序（`nav-order.ts` 内 `ABOUT_PATH`）。

因此**页面 `order` 只影响默认顺序**；用户拖过之后，以存储的顺序为准。新页面会通过
`reconcileNavOrder()` 追加到所属分组末尾，不会打乱用户已有布局。

---

## 3. 交互契约

### 3.1 应用父条目

- 父条目 = `app` 有值且没有 `parent` 的根页（`appSections()` 的 `root`）。
- 点击父条目 → 进入 `root.path`（TunnelDeck 是 `/tunneldeck/tunnels`，LegionAuto 是
  `/legion`，素材库是 `/assetvault`）。
- 只有存在子页时才显示展开按钮；没有子页的应用不显示箭头。
- 当前路由落在某个应用里时（`useAppExpansion(route)` 用
  `findPage(route)?.app ?? findPage(parent)?.app` 判断），该应用自动展开；用户随后手动
  收起，不会因为同一次路由停留而被强行拉开（该 hook 只在 `route` 变化时追加）。
  `isRouteInApp(route, rootPath)` 只做字符串前缀判断（`/legion` 或 `/legion/...`），
  **不覆盖** `/legion-rules` 这种平铺 slug。
- 当前路由在子页时，父条目仍显示为选中态（具体样式由 `app-shell` 实现）。

### 3.2 子页与浮层

- 子页在 `PageMeta` 里写 `app` + `parent`；`parent` 必须是该应用根页的 `path`。
- 打开子页时，父页保持挂载，子页在 `PageOverlay` 里打开；关闭浮层回到 `parent` 路由。
- 子页自身**不需要**再写 `<PageOverlay>`；`PageOutlet` 会根据 `parent` 自动包一层。
  只有“不注册路由的临时浮层”才手动用 `PageOverlay`。

### 3.3 拖拽排序

- 可拖条目：应用父条目和普通页面条目；子页不单独出现在侧栏，因此不可拖。
- 拖到分组之间：目标分组 + 目标下标；`moveKey(key, group, index)` 或
  `move(from: NavPosition, to: NavPosition)`。
- 下标语义是“插入到当前显示在该下标的元素之前”；同一分组内向后拖时，函数内部会
  补偿被移除的那一行（`insertEntry` 里 `from.index < targetIndex` 时 `index -= 1`）。
- 越界下标会被 clamp；未知 key 原样返回（陈旧拖拽不会破坏顺序）。
- 拖拽结束后调用 `writeNavOrder()` 持久化；`isCustomized` 变为 `true`。

### 3.4 恢复默认排序

- 设置页目前**没有**「恢复默认排序」按钮；入口只在侧栏分组标题右侧
  （`data-sidebar-reset-order`）。
- `useNavOrder().reset()` → `resetNavOrder()` 删除存储 → 立即重渲染为 `defaultNavOrder()`。
- 提示文案统一走 `notify({ title: "已恢复默认排序", … })`。

---

## 4. 公共 API（真实签名）

```ts
// src/lib/nav-order.ts —— 纯函数，不依赖 React
export const NAV_ORDER_KEY: string;
export type NavEntry; export type NavOrder; export interface NavPosition;

export function entryKey(entry: NavEntry): string;
export function parseEntryKey(key: string): NavEntry | null;
export function defaultNavOrder(): NavOrder;
export function reconcileNavOrder(raw: unknown): NavOrder;
export function positionOfKey(order: NavOrder, key: string): NavPosition | null;
export function insertEntry(
  order: NavOrder, entry: NavEntry, targetGroup: PageGroup, targetIndex: number,
): NavOrder;
export function reorderEntry(
  order: NavOrder, key: string, targetGroup: PageGroup, targetIndex: number,
): NavOrder;
export function moveEntryAt(
  order: NavOrder, from: NavPosition, to: NavPosition,
): NavOrder;
export function isDefaultNavOrder(order: NavOrder): boolean;
export function isRouteInApp(route: string, rootPath: string): boolean;
export function readNavOrder(): NavOrder | null;
export function writeNavOrder(order: NavOrder): void;
export function resetNavOrder(): void;
```

```ts
// src/hooks/use-nav-order.ts
export interface NavOrderController {
  order: NavOrder;
  move: (from: NavPosition, to: NavPosition) => void;
  moveKey: (key: string, group: PageGroup, index: number) => void;
  reset: () => void;
  isCustomized: boolean;
}
export function useNavOrder(): NavOrderController;
```

```ts
// src/hooks/use-app-expansion.ts
export interface AppExpansionController {
  expanded: PageApp[];
  isExpanded: (app: PageApp) => boolean;
  toggle: (app: PageApp) => void;
  expand: (app: PageApp) => void;
  collapse: (app: PageApp) => void;
}
export function useAppExpansion(route: string): AppExpansionController;
```

应用聚合数据来自：

```ts
// src/lib/page-meta.ts
export interface AppSection {
  app: PageApp;
  title: string;
  icon: LucideIcon;
  root: RegisteredPage;
  children: RegisteredPage[];
}
export function appSections(): AppSection[];
```

---

## 5. 加页面时怎么填

### 普通页面（不出现在应用下）

```ts
export const route: PageMeta = {
  path: "/foo",
  title: "Foo",
  icon: "Boxes",       // 必须是 ICONS 已登记的名字
  group: "工具",        // "主导航" | "工具" | "示例"
  order: 60,           // 只影响默认顺序
  desc: "一句话说明",
  status: "keep",
};
```

### 应用子页

```ts
export const route: PageMeta = {
  path: "/legion-rules",
  title: "LegionAuto 规则",
  icon: "ListChecks",
  group: "主导航",
  order: 20,
  desc: "触发条件 → 目标模式/命令 的规则增删改",
  status: "core",
  edition: "suite",
  app: "legion",          // 归到 LegionAuto 父条目
  parent: "/legion",      // 必须是该应用根页的 path
};
```

注意：

- `parent` 必须精确等于根页 `path`（`findPage` 精确匹配，不带尾斜杠）。
- 同一应用的子页 `group` 仍写“主导航”，但侧栏不会把它们渲染成普通分组项，
  而是挂在应用条目下。
- 新增应用（第四个 app）不是加一个页面能完成的：要改 `PageApp`、`APP_NAV_ORDER`、
  `APP_NAV_META` 三处共享类型，属于架构改动。

---

## 6. 验证清单

数据层（不启动 Tauri 也能验）：

```powershell
npm run typecheck
```

真机/浏览器：

1. 打开 `#/legion-rules`，确认 LegionAuto 父条目自动展开且父条目高亮；
2. 手动收起 LegionAuto，路由不变时不应被强行拉开；
3. 把一个工具页拖到“示例”分组，刷新后顺序仍在；
4. 刷新后新页面（加一个临时页面）出现在所属分组末尾；
5. 点「恢复默认排序」，顺序回到 `order` 推导值，localStorage 键被删除；
6. CDP 检查 localStorage：

```js
// DevTools Console
localStorage.getItem("forui.nav.order.v1");
```

## 7. 常见坑

| 现象 | 原因 | 修法 |
| --- | --- | --- |
| 页面在侧栏不出现 | 文件没有 `route` 导出、分组为空、`edition` 不匹配 | 查 `PAGES`、`pagesByGroup()`；见 `docs/PAGE-RECIPE.md` 错误清单 |
| 应用子页变成了普通侧栏项 | 只写 `group` 没写 `app`，或 `parent` 写错 | 补 `app`，`parent` 精确匹配根页 `path` |
| 应用父条目点击 404 | 根页的 `path` 与 `APP_NAV_META.root` 不一致 | 改根页 `path` 或同步元数据 |
| 拖拽后刷新顺序回退 | 只调了 `reorderEntry` 没 `writeNavOrder` | 走 `useNavOrder().move/moveKey` |
| 拖到同组末尾差一位 | 下标是“插入前”语义，调用方又减了 1 | 传 hover 行下标 / `index + 1`，不要自己补偿 |
| 恢复默认后仍有旧顺序 | 只 `setOrder` 没删 storage | 用 `reset()`（内部 `resetNavOrder()`） |
| 新页面被塞到分组最末 | 正常：`reconcile` 把新页追加到末尾 | 想控制默认位置就调小 `order` |
