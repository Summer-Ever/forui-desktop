# 开发者文档索引

面向接手 `forui_tauri` 的同学：先读哪篇、每篇解决什么问题。

| 文档 | 什么时候读 | 内容 |
| --- | --- | --- |
| [SKELETON.md](./SKELETON.md) | 第一次进仓库 / 改布局前 | 启动链、目录地图、PageMeta 契约、布局与颜色令牌、11 类组件片段、数据分层、验证规范 |
| [PAGE-RECIPE.md](./PAGE-RECIPE.md) | 要加页面时 | 10 分钟 Step-by-step + 常见错误清单（路由回退、图标回退、双滚动条等） |
| [NAVIGATION.md](./NAVIGATION.md) | 改侧栏/排序/应用聚合时 | `nav-order.ts` 数据模型、拖拽语义、应用父条目与子页浮层、恢复默认 |
| [ICON.md](./ICON.md) | 选图标/加图标时 | lucide-only、`ICONS` 白名单、16/18/20 尺寸、颜色与空态插图 |

配套文件：

| 路径 | 用途 |
| --- | --- |
| `templates/page/Page.tsx.template` | 最小页面模板（`SectionHeader` + 工具栏 + `Empty` + 注释指引） |
| `templates/page/bridge.ts.template` | `apps/<domain>/tauri-bridge.ts` 模板（`BridgeResult` + mock + 错误归一） |
| `scripts/new-page.mjs` | 页面脚手架；`npm run new:page -- …`，支持 `--dry-run` |

## 30 秒上手

```powershell
npm install
npm run typecheck
npm run tauri dev        # Vite 1420 + Tauri 窗口
```

加一个页面（先 dry-run）：

```powershell
npm run new:page -- --path "/demo" --title "Demo" --icon Boxes --group 工具 --dry-run
npm run new:page -- --path "/demo" --title "Demo" --icon Boxes --group 工具
npm run typecheck
```

真机调试（WebView2 CDP）：

```powershell
$env:WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS='--remote-debugging-port=9222'
npm run tauri dev
# 另开终端：node tools/real-shot.mjs
```

## 三条硬规则

1. 页面只加在 `src/pages/<name>-page.tsx`，导出 `route: PageMeta` + 默认组件；不写路由表。
2. 页面不直接 import `@tauri-apps/api/core`；`invoke` 只出现在 `src/apps/<domain>/tauri-bridge.ts`。
3. 颜色只用 `src/index.css` 的令牌类（`bg-card` / `text-muted-foreground`…），不写 hex/`text-red-500`。

## 维护约定

- 文档与代码不一致时，以 `src/lib/page-meta.ts`、`src/lib/nav-order.ts`、`package.json` 为准，
  并顺手修文档（代码改字段名时请同步改 `SKELETON.md §2`）。
- 新增组件后，在 `SKELETON.md §4` 补一段可复制示例；新增令牌后，在 `§3.6` 表格补一行。
- 图标白名单变化时，同步 `ICON.md` 与 `scripts/new-page.mjs` 的解析结果（脚本自动读源码，无需改脚本）。
