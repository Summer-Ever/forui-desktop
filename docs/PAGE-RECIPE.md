# 新增页面：10 分钟 Recipe

> 目标：从起名到真机截图，全程不改路由表、不改 `App.tsx`、不碰并行开发中的外壳。
> 规范细节见 [SKELETON.md](./SKELETON.md)；图标见 [ICON.md](./ICON.md)。

---

## 0. 开始前（30 秒）

```powershell
npm run typecheck     # 先确认基线是绿的；红了先解决，不要带着错加页面
```

确认三件事：

1. 页面只加在 `src/pages/<name>-page.tsx`；
2. 不手写路由表，不 import `page-outlet` / `app-shell`；
3. 不直接 import `@tauri-apps/api/core`（数据走 `src/apps/<domain>/`）。

---

## 1. 起名与路径（1 分钟）

| 项 | 规则 | 例子 |
| --- | --- | --- |
| 文件 | `<slug>-page.tsx`，kebab-case | `foo-page.tsx` |
| `path` | `/` + 单段小写 kebab，无尾斜杠 | `/foo`、`/foo-bar` |
| `title` | 中文优先，≤ 12 字（脚本上限 40） | `Foo 面板` |
| `group` | `主导航` / `工具` / `示例` 三选一 | `工具` |
| `icon` | `ICONS` 白名单里的名字 | `Boxes` |
| `order` | 同组数字，小在前；不填自动 +10 | `60` |

`path` 会经过 `routeFromHash()` 的 `toLowerCase()`；写 `/Foo` 或 `/foo/` 都匹配不到。
`path` 只支持单段：需要 `/foo/bar` 这种二级路径时，不要用脚手架，按“应用子页”手工补
`app` + `parent`（见 §3）。

先看一遍可用图标（14 个）：

```ts
Bell, Box, Boxes, CircleHelp, ClipboardList, FolderKanban, Info, Layers,
LayoutDashboard, ListChecks, ScrollText, Search, Settings2, Table2
```

名单来自 `src/lib/page-meta.ts` 的 `ICONS`；**不是所有 lucide 图标都能用**。

---

## 2. 跑脚手架（1 分钟）

先 dry-run 看内容：

```powershell
npm run new:page -- --path "/foo" --title "Foo 面板" --icon Boxes --group 工具 --dry-run
```

确认无误后去掉 `--dry-run`：

```powershell
npm run new:page -- --path "/foo" --title "Foo 面板" --icon Boxes --group 工具
```

脚本会：

- 生成 `src/pages/foo-page.tsx`（已含 `PageMeta`、`SectionHeader`、工具栏、`Empty`）；
- 自动算 `order`（同组最大 +10）；
- 打印后续步骤，**不会**运行构建、不会改路由表。

可选参数：

```powershell
--order 60 --desc "把 Foo 的输入整理成可导出的结果"
```

脚本会拒绝：

| 输入 | 报错 |
| --- | --- |
| `--path "foo"` | 必须以 `/` 开头 |
| `--path "/Foo"` | 必须全小写 |
| `--path "/foo/bar"` | 只支持单段 kebab-case |
| `--group "应用"` | group 不存在，只能选三个 |
| `--icon "Activity"` | 是 lucide 图标但未登记进 `ICONS`，会回退成 `Box` |
| `--icon "NotAnIcon"` | 不是 lucide 导出 |
| path 已存在 / 文件已存在 | 不会覆盖 |

> 想加新图标：需要改 `src/lib/page-meta.ts` 的 `ICONS`（共享文件，先和当前负责人打招呼），
> 或先复用已有图标。不要为了让脚本通过而改脚本。

---

## 3. 补 `PageMeta`（1 分钟）

打开生成文件，确认这几项：

```tsx
export const route: PageMeta = {
  path: "/foo",
  title: "Foo 面板",
  icon: "Boxes",
  group: "工具",
  order: 60,
  desc: "把 Foo 的输入整理成可导出的结果",
  status: "demo",     // 脚手架默认 demo；核心页改 "core"，长期保留改 "keep"
};
```

- `status` 只是标记，不参与过滤；
- `desc` 会出现在命令面板，写“给谁/解决什么”，不要写“这是一个页面”；
- `title` 重复不会报错，但 `Ctrl+K` 会分不清，改名解决。

### 如果是应用子页

脚手架只生成顶层页。应用子页（`/legion-rules` 这类）请复制现有子页再改：

```tsx
export const route: PageMeta = {
  path: "/foo-rules",
  title: "Foo 规则",
  icon: "ListChecks",
  group: "主导航",
  order: 70,
  desc: "触发条件 → 目标模式 的规则增删改",
  status: "core",
  edition: "suite",
  app: "legion",          // tunneldeck | legion | assetvault
  parent: "/legion",      // 必须等于根页 path
};
```

- 有 `parent` 时，`PageOutlet` 会保留父页并自动套 `PageOverlay`；
- 页面自己**不要**再包 `PageOverlay`；
- 应用子页的根节点去掉 `h-full overflow-y-auto`（滚动由浮层容器负责）；
- 新应用（第四个 app）不是加页面能完成的，要改共享类型，先提方案。

---

## 4. 搭页面骨架（3 分钟）

生成物已经是这个结构，按需删改：

```tsx
<div className="page-pad flex h-full flex-col gap-4 overflow-y-auto">
  <SectionHeader title="Foo 面板" subtitle="…" trailing={<Button>新建</Button>} />

  {/* 工具栏 / 筛选栏 */}
  <div className="flex flex-wrap items-center gap-2">
    <Button variant="outline" size="sm">筛选</Button>
    <Button variant="ghost" size="sm">重置</Button>
  </div>

  {/* 内容 */}
  <Card className="min-w-0">
    <CardContent className="pt-6">
      <Empty title="还没有数据" description="点击右上角「新建」开始。" />
    </CardContent>
  </Card>
</div>
```

选择布局：

| 页面类型 | 根节点 |
| --- | --- |
| 普通长页 | `page-pad h-full overflow-y-auto` |
| 固定工作台/表格 | `page-pad flex h-full flex-col gap-4 overflow-hidden` |
| 仪表盘 | `page-pad h-full overflow-y-auto` + `kpi-grid` / `split-grid` |
| 应用子页（Overlay） | `page-pad flex flex-col gap-4`（不要 `h-full`/`overflow`） |
| 长文 | 外层 `overflow-hidden`，内层 `mx-auto max-w-[1000px] overflow-y-auto` |

检查：

- 页面只用一个 `SectionHeader`（仓库没有 `PageHeader`）；
- 标题不自己加右上角固定按钮（`SectionHeader` 已给窗口按钮留 `pr-[116px]`）；
- 空态/加载态/错误态至少覆盖空态，异步数据补 `Skeleton` 与 `Alert`；
- 颜色只用令牌类，见 [SKELETON.md §3.6](./SKELETON.md)。

---

## 5. 接数据（3 分钟，可选）

有后端/异步数据时，不要写在页面里：

```
src/apps/foo/
├─ types.ts
├─ tauri-bridge.ts    // invoke 封装 + mock + 错误归一
├─ store.ts           // useSyncExternalStore 快照 + actions
└─ format.ts          // 纯函数
```

最小步骤：

1. 复制 `templates/page/bridge.ts.template` 到 `src/apps/foo/tauri-bridge.ts`；
2. 改 `FOO_COMMANDS` 命令名与返回类型，mock 数据先给稳定值；
3. 复制 `src/apps/tunneldeck/store.ts` 的 `useSyncExternalStore` 结构到 `store.ts`；
4. 页面只：

```tsx
const state = useFoo();
React.useEffect(() => { void fooActions.load(); }, []);

if (state.status === "loading") return <SkeletonText lines={4} />;
if (state.status === "error") return <Alert variant="destructive" title="加载失败" description={state.error} />;
return <DataTable … />;
```

硬规则：

- 页面/组件里**禁止** `import { invoke } from "@tauri-apps/api/core"`；
- 不在页面里判断 `isTauriHost()` 分叉业务；
- 异步 action 自己捕获错误并写入 `state.error`，别把 rejection 丢给 JSX 事件；
- `mocked: true` 不要当成功提示给最终用户（开发期可加 `Badge variant="outline"` 标注）。

---

## 6. 验证（2 分钟）

```powershell
npm run typecheck
npm run dev          # 浏览器预览；或 npm run tauri dev
```

手工检查：

- [ ] 侧栏出现新页面，分组正确；
- [ ] `#/foo` 直达不空白；
- [ ] `Ctrl+K` 能搜到 title；
- [ ] 刷新后仍能直达（hash 不丢）；
- [ ] 1280×720 与 900×500 无横向滚动；
- [ ] 控制台无 error；
- [ ] 窗口标题显示 `Forui Desktop · <title>`（`useDocumentTitle` 的拼接顺序）。

真机 CDP（Tauri 窗口）：

```powershell
$env:WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS='--remote-debugging-port=9222'
npm run tauri dev
# 另开终端
node tools/real-shot.mjs
```

详细脚本骨架见 [SKELETON.md §6.2](./SKELETON.md)。

---

## 7. 截图归档（30 秒）

- 目录 `.captures/`；
- 命名 `<page>-<宽>x<高>[-dark].png`，如 `foo-1280x720.png`、`foo-900x500-dark.png`；
- 至少两张：1280×720、900×500；涉及表格/双栏再补 1024×600；
- 截图前把 hash 切到页面，深色模式单独截。

---

## 8. 常见错误清单

| 现象 | 真实原因 | 修法 |
| --- | --- | --- |
| 访问 `#/foo` 显示首页/概览，不是 404 | **本骨架没有 404**：`PageOutlet` 用 `findPage(route) ?? PAGES[0]` 静默回退。原因通常是 `path` 大小写/尾斜杠、`route` 未导出、文件名不是 `*-page.tsx`、或 `PAGES` 排序后第一条不是你的页 | 查 `findPage("/foo")`；确认文件名、`route` 导出、path 小写无尾斜杠；`Ctrl+K` 能否搜到 |
| 侧栏没有新页面 | `group` 拼错、`route` 缺失、`edition` 不匹配、文件名 glob 不匹配 | 用 `pagesByGroup()` 打印分组；确认 `group` 是三个之一；impose 页不要用 suite 名字 |
| 图标显示成方框 | `icon` 不在 `ICONS` 14 个白名单里，`pageIcon()` 静默回退 `Box` | 换白名单图标，或协调后把它加进 `page-meta.ts` 的 `ICONS` |
| 分组写错但没报错 | 从变量/JSON 动态拼的字符串绕过了 TS 字面量检查 | 写字符串字面量；跑 `npm run typecheck` |
| 页面撑出滚动条/双滚动 | 根节点 `h-full overflow-y-auto`，但外层（`main`、`PageOverlay`）已经 `overflow-hidden`/`overflow-y-auto`；Overlay 子页最常见 | 普通路由页保留 `h-full overflow-y-auto`；Overlay 子页去掉这两个类，交给浮层滚 |
| 页面底部被裁掉 | 根节点没有 `min-h-0` 的 flex 子项，或用了 `h-screen` 而不是 `h-full` | 固定工作台用 `flex h-full min-h-0 flex-col overflow-hidden`；滚动区 `min-h-0 flex-1` |
| 表格/卡片圆角漏底 | 卡片内容没有 `overflow-hidden` | 外层 `Card` 加 `overflow-hidden` |
| 明明调了后端却拿到假数据 | 浏览器预览没有 Tauri，`isTauriHost()` 为 false 走了 mock；或命令未注册，TunnelDeck 自动降级 | 用 `npm run tauri dev`；看 `mocked` / 控制台警告；确认 Rust 命令名 |
| 页面里 `invoke` 在浏览器报错 | Tauri API 只在 WebView 里存在 | 下沉到 `tauri-bridge.ts`，由 `isTauriHost()` 决定 mock |
| 应用子页不套浮层/直接整页打开 | 只写了 `group` 没写 `app`，或 `parent` 与根页 `path` 不一致 | 补 `app`，`parent` 精确等于根页 path |
| 应用展开状态不对 | `parent` 指向了不存在的 path，或路由不在该 app 下 | `findPage(parent)` 必须存在；展开判断看页面的 `app` / `parent`（`useAppExpansion`），不是 `isRouteInApp` 前缀 |
| 改了页面但窗口标题不变 | `useDocumentTitle` 用 `findPage(slug.toLowerCase())`；页面未注册或 path 不匹配 | 先让 `findPage` 命中 |
| 加了新图标后 TS 过但 UI 回退 | 只 import 了 lucide，没登记 `ICONS` | 必须同时改 `ICONS` 映射；仅 import 不够 |
| `npm run new:page` 不认参数 | npm 会把 `--` 后的参数透传；漏了 `--` 会被 npm 吃掉 | 写成 `npm run new:page -- --path "/foo" …` |
| 构建产物旧 | README 第 39 行注释仍写 `vite build`，实际是 `scripts/build-web.mjs` | 以 `package.json` 为准；`npm run build` / `npm run build:web:impose` |
| 暗色下颜色刺眼 | `bg-white` / `text-black` / `text-red-500` 绕过令牌 | 用 `bg-background`/`text-foreground`/`text-destructive` 等令牌类 |
| 字体发虚 | 用了 `transform: scale()` 或自造 `rem` 字号 | 缩放走 `display.tsx` 的 CSS zoom；字号用 `text-sm` 等 `--fs-*` 工具类 |

---

## 9. 10 分钟清单（打印版）

```
[ ] npm run typecheck 绿
[ ] 定 path/title/group/icon/order
[ ] dry-run 看内容
[ ] npm run new:page -- --path "/foo" --title "…" --icon Boxes --group 工具
[ ] 补 desc/status（应用子页补 app+parent）
[ ] 选根布局（长页/工作台/仪表盘/Overlay/长文）
[ ] SectionHeader + 工具栏 + 内容 + 空态
[ ] 异步数据走 apps/<domain>（bridge → store）
[ ] npm run typecheck
[ ] #/foo 直达、Ctrl+K、1280×720、900×500
[ ] 截图 .captures/foo-1280x720.png
```
