# Tenon 榫卯

Windows 桌面端骨架应用：**Tauri 2 + React 19 + TypeScript + Tailwind CSS v4 + shadcn/ui**。
一个能直接作为产品起点的外壳——L 形无分割线布局、可收成图标栏的侧边栏、命令面板、主题与字体设置、
窗口状态记忆、开机自启与静默启动，以及能装到非 C 盘的 NSIS 安装包。

![Tenon 榫卯](docs/screenshot.png)

## 功能

- **外壳**：L 形单色底 + 圆角内容块，全程不出现分割线；顶部 36px 纯拖拽区；原生窗口按钮（最小化/最大化/关闭）
- **侧边栏**：可拖拽宽度（200–380px）↔ 一键收成 **56px 图标栏**（方形图标、不可拖宽、分组名可开关、长组名截断 + tooltip）
- **命令面板**：`Ctrl/Cmd + K`，模糊搜索页面与设置项
- **外观设置**：主题色（9 套）、明暗/跟随系统、界面与标题字体（含衬线、等宽）、缩放比例、密度、流畅滚动
- **窗口记忆**：尺寸、位置、最大化状态写入 `window-state.json`，下次启动原样恢复
- **开机自启**：写 `HKCU\...\Run`，命令带 `--autostart`；**静默启动到托盘** 可单独开关
- **托盘**：显示主窗口 / 退出；`--silent` 或静默开关为真时不弹窗
- **安装包**：NSIS，默认装到非 C 盘（D→Z 逐个探测空闲空间），带卸载清理（结束进程、删除自启项）

## 相关项目

拼版应用（Tenon Impose）已独立为 [forui-impose](https://github.com/Summer-Ever/forui-impose)：版式、骑马钉/胶装/单页装订、装订预览与 PNG 导出。本仓库只保留三合一 suite。

## 开发

```bash
npm install
npm run tauri dev      # 开发（Vite 1420 + Tauri 窗口）
```

调试时如需连接 WebView2：

```bash
# PowerShell
$env:WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS='--remote-debugging-port=9222'
npm run tauri dev
# 然后连接 http://127.0.0.1:9222
```

## 构建与打包

```bash
npm run build          # tsc -b && vite build
npm run tauri build    # release + NSIS 安装包
```

产物：`src-tauri/target/release/bundle/nsis/Tenon_1.0.0_x64-setup.exe`

静默安装：`Tenon_1.0.0_x64-setup.exe /S`，自选目录：`/S /D=D:\Tenon`。

### 从旧版 Forui Desktop 升级

旧安装器按旧 `productName` 记录卸载项，Tenon 安装包不会原地覆盖它，直接安装会同时留下两套程序。请先在「设置 → 应用」卸载 **Forui Desktop**，再安装 Tenon。

两版共用同一个应用标识 `com.forui.tauri`，数据目录 `%APPDATA%\com.forui.tauri`（台账、素材库索引、窗口状态与偏好）不会随卸载删除，Tenon 首次启动会直接加载原库。

## 目录

```
src/                 React 应用
  components/        外壳、托盘无关的 UI、shadcn/ui 基础件
  pages/             页面（由 page-meta 自动注册，含 routing）
  lib/               偏好、显示度量、诊断、日志、通知
src-tauri/           Rust 侧：窗口状态、自启、静默、托盘、单实例、崩溃兜底
  src/lib.rs         Tauri 命令与窗口生命周期
  nsis/              安装器脚本（installer.nsi / hooks.nsh）
tools/               截图回归与断言脚本（shoot.mjs、verify-autostart.mjs）
```

## 技术栈

| 层 | 选型 |
|---|---|
| 桌面 | Tauri 2（Rust）、WebView2 |
| 前端 | React 19、TypeScript、Vite |
| 样式 | Tailwind CSS v4、shadcn/ui、motion |
| 打包 | NSIS（x64） |

## 字体与清晰度

应用遵循一条硬约束：**不用 `transform: scale()` 或 `backdrop-filter` 缩放 UI**，缩放走 CSS `zoom`
（Chromium 会按设备像素重排文本），字体落在整数设备像素上，避免发虚。

## 开发者文档

- [docs/README.md](docs/README.md)：文档索引与 30 秒上手
- [docs/SKELETON.md](docs/SKELETON.md)：骨架地图、页面契约、布局/颜色令牌、组件与数据层规范
- [docs/PAGE-RECIPE.md](docs/PAGE-RECIPE.md)：10 分钟新增页面 + 常见错误清单
- [docs/NAVIGATION.md](docs/NAVIGATION.md)：侧栏排序、应用聚合与浮层路由
- [docs/ICON.md](docs/ICON.md)：图标白名单与尺寸规范

新增页面：

```bash
npm run new:page -- --path "/demo" --title "Demo" --icon Boxes --group 工具
```

## License

MIT
