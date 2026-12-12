# 验证记录（Tauri 2 + React 复刻版）

记录时间：2026-12-12 20:27（Asia/Shanghai）
项目根：`E:\WORK\forui_tauri`

## 1. 纯编译验证（全部通过）

| 命令 | 结果 |
| --- | --- |
| `npx tsc -b` | exit 0，无输出（0 error / 0 warning） |
| `npm run build`（`tsc -b && vite build`） | exit 0，2778 modules，`dist/index-*.js` 577.70 kB（gzip 184.97 kB）、`index-*.css` 42.30 kB（gzip 8.14 kB），648 ms |
| `cargo check`（`src-tauri`，PATH 加 `%USERPROFILE%\.cargo\bin`） | exit 0，`Finished dev profile ... in 1m 05s` |

`cargo check` 会用 `tauri::generate_context!` 把 `src-tauri/tauri.conf.json` 与
`capabilities/default.json` 一起编进二进制，因此这次通过也证明：

- `decorations: false` / `shadow: true` / `minWidth 720` / `minHeight 480` /
  `center: true` / `identifier com.forui.tauri` 均被 schema 接受；
- capabilities 里的 8 个 `core:window:allow-*` 权限标识符全部有效。

## 2. 无头 UI 验证（Edge + puppeteer-core，不碰真实鼠标/窗口）

```
$env:SHOOT_BASE="http://localhost:1420/"; npm run shoot
→ { "shots": 21, "pageErrors": [], "failures": [] }   exit 0
```

截图目录：`E:\WORK\forui_tauri\.captures\`（机器可读断言明细见 `report.json`）

| 文件 | 视口 | 断言 |
| --- | --- | --- |
| `overview-1280x720.png` | 1280×720 | KPI 4 列；页标题即窗口第一行（`h2.top = 20`）；无横向溢出 |
| `overview-noframebar-1280x720.png` | 1280×720 | 取窗口边栏后：`h2.top = 20`、三枚窗口按钮 `clusterRight = 1276`（`clientWidth 1280`）、`top = 4`、尺寸 `32×28` |
| `overview-1024x600.png` | 1024×600 | 无横向溢出（KPI 收成 2 列） |
| `overview-900x500.png` | 900×500 | 无横向溢出（900 时仍为固定侧栏边界值） |
| `overview-760x520.png` | 760×520 | 侧栏自动折叠 + 左上浮动展开按钮；无横向溢出 |
| `overview-noframebar-860x560.png` | 860×560 | `<900` 折叠态：`aside` 宽 0、浮动按钮 `top-2`、窗口按钮 `clusterRight = 856`（`clientWidth 860`） |
| `overview-compact-800x560.png` | 800×560 | 紧凑模式不显示固定侧栏（`aside` 宽 0） |
| `drawer-open-800x560.png` | 800×560 | 点击浮动按钮后抽屉展开（`aside` > 0） |
| `sidebar-drag-380.png` | 1280×720 | 拖到最大宽度 = 380 px |
| `sidebar-drag-200.png` | 1280×720 | 拖到最小宽度 = 200 px，且 `localStorage["forui:sidebarWidth"] = "200"` |
| `sidebar-collapsed.png` | 1280×720 | 点折叠按钮后 `aside` 宽 0 |
| `overview-dark.png` | 1280×720 | 主题按钮「跟随系统 → 浅色 → 深色」两击后 `html.dark` 生效 |
| `overview-system-dark.png` | 1280×720 | `prefers-color-scheme: dark` 模拟下自动进入深色 |
| `workspace-1280x720/900x500/760x520.png` | 三种 | 表单 + 搜索 / Tabs / 任务列表；无横向溢出 |
| `settings-1280x720/1024x600/900x500/760x520.png` | 四种 | 三段式主题选择、双滑块、密度 Select、二段式重置按钮；无横向溢出 |

其它自动断言：

- 21 张截图对应的每个视口都满足 `scrollWidth <= clientWidth`（无横向滚动条），`devicePixelRatio === 1`；
- **每个页面 / 每个视口**都断言「页标题就是窗口第一行」：`h2.getBoundingClientRect().top < 40`（实测 20；改前是 36 px 占位带 + 20 px 内边距 = 56）；
- **每个页面 / 每个视口**都断言三枚窗口按钮浮在右上角：`max(button.right) >= clientWidth - 8`（实测 1276 / 1280）且每个 `button.top <= 8`（实测 4），按钮尺寸 32×28、无边框无背景；
- 页标题行（`SectionHeader`）与侧栏产品块都带 `data-tauri-drag-region`：DOM 断言总处数 ≥ 2，且 `h2` 的祖先链上存在该属性（点空白处拖窗、点文字/按钮不拖）；
- 指标数字字体 = `"Segoe UI", "Microsoft YaHei UI", system-ui, ...` + `tabular-nums`（不再是 Georgia 衬线）；
- 标题字体 = `Georgia, "Noto Serif SC", ...`；
- `document.fonts.check('16px "Microsoft YaHei UI"', "系统概览")` → true（中文字体可用，截图无豆腐块）；
- 21 条中文文案逐字存在（导航 / 概览 / 工作区 / 设置 / 本地桌面会话 / Administrator /
  系统概览 / 适用于 Windows 横屏桌面端的多栏信息布局骨架 ← 热重载已生效 / 活跃模块 /
  本周构建 / 待处理项 / 平均响应 / 当前发布周期进度 /
  已完成桌面端主题适配与核心导航骨架，剩余测试验证阶段。/ 后台同步任务 /
  Forui 设计规范已启用 / 最近动态 / 点击条目可触发通知反馈 / Windows 横屏窗口初始化 /
  FSidebar 侧边导航装配 / FTheme 桌面主题注入）；
- 页面零 console error / zero pageerror / zero HTTP 4xx+。

### 2.1 L 形外壳：无分隔线、无假标题、内容块独立成块

- 根容器 `bg-chrome`（新令牌：浅色 `oklch(0.965 0.002 286.32)`，深色
  `oklch(0.269 0.006 286.033)`），侧栏与顶带同色；内容块 `bg-background` +
  `rounded-tl-[10px]`，只有左上角内凹圆角，**没有任何描边**。
- 侧栏 `aside` 去掉了 `border-r`（`borderRightWidth === "0px"`），内容块也没有 `border-l`；
  层次完全靠底色差。`Card` / `Tile` / 提示条的 `border` 一并删掉，浅色下 `--card` 改成
  `oklch(0.985 0 0)`，卡片在白底上靠色块而非描边浮起。
- 顶部保留 36 px 高、`bg-chrome` 的空带，只承担两件事：`data-tauri-drag-region` 拖窗、
  承载三枚原生窗口按钮；**没有标题文字、没有背景渐变、没有分隔线**。内容是 `main` 里
  一个独立色块，所以窗口第一眼看到的是"侧栏 + 顶部一条底色 + 圆角内容块"，不是一个假标题栏。
- 实测（`tools\shoot.mjs`，1280×720，dpr 1.25，`forui.fontScale=1.28`）：

  | 断言 | 实测 |
  | --- | --- |
  | aside / main 无分隔线 | `borderRightWidth = 0px`、`borderLeftWidth = 0px` |
  | 侧栏（chrome）与内容靠底色区分 | 浅色 `band = oklch(0.965 0.002 286.32)` vs `main = oklch(1 0 0)`；深色 `band = oklch(0.269 0.006 286.033)` vs `main = oklch(0.141 0.005 285.823)` |
  | 页标题不被顶带压住、也不压窗口按钮 | `h2.top = 56`（= 36 顶带 + 20 内边距） |
  | 内容块圆角 | `borderTopLeftRadius = 10px` |
  | "后台同步任务"进度行不溢出卡片 | `progressRight = 830 ≤ cardRight = 850` |

  截图：`.captures\shell-light.png`、`.captures\shell-dark.png`、
  `.captures\sidebar-collapsed.png`（折叠后左上角 `x≈20, y≈18` 有展开按钮）。

### 2.2 文字锐利不变量（用户反馈"文字和图形模糊"的主修复）

**原则：锐利是"设备像素"属性，不是 CSS 像素属性。** 一个字形框落在整数个设备像素上，
轮廓才按网格光栅化；落在 17.5 或 17.92 就会重采样发虚。

- 缩放只用 CSS `zoom`（`src/components/ui/*` 全部继承），**全仓库零 `transform: scale`**、
  零 `filter: blur/backdrop-blur`（侧栏抽屉的 `backdrop-blur` 已换成 `bg-foreground/25`，
  因为模糊层会把整扇窗口重采样）。
- 字号一律走令牌：`--fs-2xs … --fs-3xl` 由 `src/lib/crisp.ts` 的
  `crispVariables({ zoom, dpr, textScale })` 算出，`round(x * zoom * dpr) / (zoom * dpr)`
  取整到设备像素；`--hairline = round(1 * dpr) / (zoom * dpr)` 保证 1 设备像素细线。
  页面里 0 处 `text-[13px]` 之类硬编码。
- 真实窗口实测（`node tools\real-shot.mjs` → CDP，PID 42936 的 WebView2）：
  `inner 854×532`、`dpr 1.875`、`zoom 0.666667`、`deviceFactor 1.25`、
  `--fs-sm 17.6px`（×1.25 = **22 设备像素**）、`--fs-md 20.8px`（26）、
  `--fs-2xl 30.4px`（38）、`--hairline 0.8px`（= 1 设备像素）。
- 无头矩阵 `tools\shoot.mjs`：`fontScale ∈ {0.8,1,1.28}` × `uiScale ∈ {1,1.25,1.5}`
  共 9 组 × 4 页 = **34 张截图，0 失败、0 console error、0 pageerror**；
  每组都断言 `fontSize × zoom × dpr` 为整数、无 `transform`/`filter` 祖先、
  `--device-factor == zoom × dpr`。

### 2.3 真实窗口抓图（CDP，未动鼠标/未切焦点）

`tools\real-shot.mjs` 连 `http://127.0.0.1:9222` 的 WebView2（由用户/主 agent 以
`WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS=--remote-debugging-port=9222` 启动），
`Page.captureScreenshot` 出图，不抓屏、不抢焦点：

- `.captures\real-shell-light.png`（1602×998，字体 1.28，浅色，系统主题）
- `.captures\real-shell-dark.png`（同一窗口，`forui.themeMode=dark`）
- `.captures\real-window-noframebar.png`（PID 33580 时期的 PrintWindow 抓图，历史记录）

## 3. 只能在真机上人工验证的部分（本次**未**验证）

1. **WebView2 是否能起来**：本轮已由主 agent 手动 `npm run tauri dev` 起成功（PID 42936，
   带 `--remote-debugging-port=9222`），本轮所有"真实窗口"数字与截图都出自它；但**冷启动**仍
   需用户自己再跑一次确认（本会话不再反复拉起进程，避免踩 `HRESULT(0x8000FFFF) 灾难性故障`）。
2. **无边框窗口的自绘按钮**：最小化 / 最大化-还原 / 关闭，以及双击页标题行 / 侧栏产品块的空白处
   最大化、按住该处拖窗（`data-tauri-drag-region` + `core:window:allow-start-dragging`）。
3. **边缘缩放热区**：`decorations: false` 后原生缩放边框是否仍在；若不在，`resize-edges.tsx`
   的 8 个 5 px 热区会接管（同样只能人工拖拽验证）。
4. **125% DPI + 系统文字 150% 的真实补偿**：`systemTextScale` 仅在 Tauri 里不等于 1，
   浏览器里恒为 1，因此 `App.tsx` 的 `viewport / (uiScale / systemTextScale)` 只验证了 scale=1 分支。

## 6. 本轮新增页面与能力（命令面板 / 诊断 / 关于 / 边界 / 日志）

路由由 2 条扩到 5 条：`#/overview`、`#/workspace`、`#/diagnostics`、`#/about`、`#/settings`
（`src/lib/navigation.ts`，含 `logs → diagnostics` 别名；侧栏、命令面板、深链共用一张表）。

### 6.1 无头矩阵（`.captures/`，Edge + puppeteer-core）

```
$env:SHOOT_BASE="http://127.0.0.1:1421/"; node tools\shoot.mjs
{"shots": 50, "pageErrors": [], "failures": []}
```

覆盖：5 条路由 × 多视口、深浅色、100/128/150% 字体 × 界面缩放矩阵、
命令面板（Ctrl K 打开、三组 14 项、输入框字号=触发器字号、无 blur/无滤镜/无 transform、
Esc 关闭、Enter 执行导航、设置深链高亮并滚动入视野）、
诊断页（复制全部内容校验、日志行 > 0、过滤「导航」后行数严格变少、
触发测试错误 → 页内边界「这块出错了」→ 重试恢复）。

### 6.2 真实窗口（CDP 9222，`tools\real-shot.mjs`）

| 字段 | 值 |
| --- | --- |
| 截图 | `.captures/real-window-about.png`（1602×902 设备像素）、`.captures/real-window-diagnostics.png`（深色） |
| Tauri | 2.13.0 |
| WebView2 | 158.0.0.0 |
| DPI | 125%（`deviceFactor 1.25`）、fontScale 1.28 → 正文 20px、`--fs-sm` 18px |
| 版本一致性 | 侧栏 v1.0 = 关于页 版本 tile v1.0（`APP_VERSION`）、清单 1.0.0 |

真实窗口里 `getVersion()` 返回 1.0.0（`src-tauri/tauri.conf.json` 与 `Cargo.toml` 已由 0.1.0 改为 1.0.0），
与侧栏徽标一致。

### 6.3 编译

`npx tsc -b` exit 0；`npm run build` exit 0，`✓ built in 673ms`（仅 chunk > 500 kB 提示）。

### 6.4 未覆盖 / 已知限制

- 命令面板、日志、复制诊断的**剪贴板副作用**在无头环境只校验了文本拼接与按钮存在，
  真实粘贴未逐条验证。
- `检查更新` 为本地占位 toast（「已是最新版本」），未接真实更新服务。
- 日志为内存环形缓冲（500 条），重启即清空——这是设计，不是缺陷。
