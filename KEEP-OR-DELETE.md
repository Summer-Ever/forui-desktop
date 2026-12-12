# 删留指南（KEEP-OR-DELETE）

> 本文件由 `tools/gen-catalog.mjs` 从 `src/catalog/*.ts` 自动生成，请勿手改。
> 给下一个 AI 的行动指南：先读这里，再读 `COMPONENTS.md`；要删东西时按下面的步骤走。

统计：共 **51** 条（core 13 / keep 34 / demo 4），来自 3 个 catalog 文件。

## 这个仓库是什么

Tauri 2 + Vite 8 + React 19 + Tailwind v4 + shadcn/ui 的 **Windows 桌面骨架**。
没有后端、没有数据库、没有网络请求：数据只在 `localStorage`（`forui.*` 键）和内存日志里。
路由是 hash 路由（`#/overview`），页面由 `src/pages/*-page.tsx` 自动注册，侧栏和命令面板都从注册表生成。

## 三层状态的含义

| 状态 | 含义 | 下一个 AI 该做什么 |
| --- | --- | --- |
| `core` | 产品地基：删掉会导致构建失败或布局/主题/路由崩坏 | 不要删；改它之前先跑 `npx tsc -b` |
| `keep` | 可用的标准功能/脚手架；只有整个场景被砍才删 | 保留；要精简时连页面、路由、catalog 条目一起删 |
| `demo` | 示例内容，用来抄或删 | 确认没有引用后按「何时删」删掉，并更新 catalog |

## 新增一个页面（不改路由表）

1. 新建 `src/pages/xxx-page.tsx`。
2. 同时导出 `route` 和默认组件：

```tsx
import type { PageMeta } from "@/lib/page-meta";

export const route: PageMeta = {
  path: "/xxx", title: "标题", icon: "Box", group: "工具", order: 50,
  desc: "一句话说明用途", status: "keep",
};

export default function XxxPage() { return <div className="page-pad">…</div>; }
```

3. 不用改 `App.tsx` / `src/components/app-shell.tsx`：`src/lib/page-meta.ts` 的 glob 会自动收录；没有 `route` 的文件会被忽略。
4. `icon` 只能取 `src/lib/page-meta.ts` 里 `ICONS` 映射过的名字（未映射的名字会退化成方块图标）：当前已映射：`Bell`、`Box`、`Boxes`、`CircleHelp`、`ClipboardList`、`FolderKanban`、`Info`、`Layers`、`LayoutDashboard`、`ListChecks`、`ScrollText`、`Search`、`Settings2`、`Table2`。
5. 在 `src/catalog/*.ts` 里补一条 `entries`，然后运行 `node tools/gen-catalog.mjs`，让本文件和 `COMPONENTS.md` 同步。

## 删掉一个页面

1. 确认没有别的文件 import 它：侧栏/命令面板只通过 glob 引用文件本身。
2. 删除 `src/pages/xxx-page.tsx`——路由、侧栏、命令面板会一起消失（因为都是 glob 生成的）。
3. 在 `src/catalog/*.ts` 删掉对应条目，运行 `node tools/gen-catalog.mjs`。
4. 如果它是 `overview` 之外的默认首页候选，确认 `PAGES[0]` 仍然存在；`DEFAULT_PAGE_PATH` 取注册表第一条，空表会回退 `/overview`。

## 删掉一个组件或示例

- 先全局搜索引用（含 `import`、`<Name`、路由表、catalog 条目），再删文件。
- 删 `src/components/ui/**` 前确认没有别的组件间接依赖；`ui/` 是共享层，删一个按钮可能连带断一堆页面。
- `src-tauri/**`、`src/App.tsx`、`src/index.css` 的令牌、`app-shell` 属于地基，删改前必须问人。
- 删完跑三步验证：`npx tsc -b`、`npm run build`、`node tools/gen-catalog.mjs`。

## 地基文件（不要动）

| 文件 | 为什么不能删 |
| --- | --- |
| `src/main.tsx` | React 入口，挂载 App 与样式。 |
| `src/App.tsx` | 组合 Preferences、主题、DPI、Tooltip 与外壳，所有页面都挂在它下面。 |
| `src/components/app-shell.tsx` | 侧栏、窗口拖动区、hash 路由渲染与命令面板宿主。 |
| `src/lib/page-meta.ts` | 页面自注册契约：glob 收集 `*-page.tsx` 的 route，并给图标兜底。 |
| `src/lib/preferences.tsx` | 全部偏好设置、localStorage 持久化与深浅色切换。 |
| `src/lib/theme.ts` | 强调色与 dark class 的实际应用。 |
| `src/lib/navigation.ts` | hash ↔ slug 转换与 App 标题/版本字符串。 |
| `src/lib/logs.ts` | 内存日志环形缓冲（500 条），诊断页与通知页共用。 |
| `src/lib/diagnostics.ts` | 诊断快照、格式化与剪贴板导出。 |
| `src/lib/crisp.ts` | DPI/缩放变量；高 DPI 下文字清晰的关键。 |
| `src/lib/display.tsx` | 窗口尺寸与断点上下文。 |
| `src/lib/notify.ts` | Sonner toast 封装。 |
| `src/lib/ui-focus.ts` | 设置项 id 与名称，命令面板与搜索页共用。 |
| `src/lib/utils.ts` | `cn()` class 合并。 |
| `src/components/section-header.tsx` | 每页统一的 h2 标题 + 右侧主操作布局。 |
| `src/index.css` | 设计令牌（颜色/字号/圆角/间距）与 `.page-pad` 等工具类；换主题先改这里。 |
| `src-tauri` | Tauri 壳：窗口、权限、打包配置。只有改窗口行为时才动。 |
| `tools/gen-catalog.mjs` | 本清单的生成脚本，改完 catalog 条目必须重跑。 |

## 当前标记为 demo（可优先删）

| 名称 | 文件 | 何时删 |
| --- | --- | --- |
| 全局搜索页（示例） | `src/pages/search-page.tsx` | 示例页，可删。命令面板（Ctrl+K）已覆盖日常检索；要精简示例时删掉本页与侧栏示例分组里的入口即可。 |
| ContextMenu | `src/components/ui/context-menu.tsx` | 示例性质；若列表操作都已放到行尾按钮/下拉，可连同 demo 删掉 |
| HoverCard | `src/components/ui/hover-card.tsx` | 示例性质；若信息都能放进行内、没有悬浮预览需求，可删 |
| Skeleton | `src/components/ui/skeleton.tsx` | 若数据都是本地同步读取、不存在加载态，可连同 demo 删掉 |

## 按状态统计

| 状态 | 数量 |
| --- | --- |
| core | 13 |
| keep | 34 |
| demo | 4 |
| **合计** | **51** |

## 每次改完的验证

```powershell
npx tsc -b                 # 类型检查
npm run build              # tsc + vite 构建
node tools/gen-catalog.mjs # 重新生成这两份文档
```

如果本文件与 `COMPONENTS.md` 冲突，以 `src/catalog/*.ts` 为准，然后重跑生成脚本。
