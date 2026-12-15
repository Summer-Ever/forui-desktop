# Tenon 榫卯

Windows 桌面端三合一应用：**Tauri 2 + React 19 + TypeScript + Tailwind CSS v4 + shadcn/ui**。
在可复用的 L 形应用骨架中集成 **TunnelDeck**（Cloudflare Tunnel 管理）与 **LegionAuto**（联想性能模式和外接键盘灯自动化）。

![Tenon 榫卯](docs/screenshot.png)

## 功能

- **外壳**：L 形单色底 + 圆角内容块，全程不出现分割线；顶部 36px 纯拖拽区；原生窗口按钮（最小化/最大化/关闭）
- **侧边栏**：可拖拽宽度（200–380px）↔ 一键收成 **56px 图标栏**（方形图标、不可拖宽、分组名可开关、长组名截断 + tooltip）
- **命令面板**：`Ctrl/Cmd + K`，模糊搜索页面与设置项
- **外观设置**：主题色（9 套）、明暗/跟随系统、界面与标题字体（含衬线、等宽）、缩放比例、密度、流畅滚动
- **窗口记忆**：尺寸、位置、最大化状态写入 `window-state.json`，下次启动原样恢复
- **开机自启**：应用设置中可开启登录自启，**静默启动到托盘** 可单独开关；自启写入当前用户 HKCU `Run`，普通启动不请求管理员权限。TunnelDeck 的 `launch_at_login` 也会写入自己的自启值，二者的命令行不同，见下方「权限、自启与单实例」
- **托盘**：显示主窗口 / 退出；`--silent` 或静默开关为真时不弹窗
- **TunnelDeck**：导入和管理 cloudflared 配置、启停隧道、端口探测、进程清理、运行日志与重连；管理员模式下会暂停启动与重连
- **LegionAuto**：锁屏、解锁、登录和电源事件触发联想性能模式；通过本机 KbdLightService 控制外接键盘灯（该服务不随 Tenon 安装，见 [docs/INSTALL.md](docs/INSTALL.md)）
- **默认规则**：仅在 `defaults.json` 与 `rules.json` 都不存在时（首次运行）按固定 ID 一次性导入四条公开规则；已有同 ID 规则不覆盖，用户自己的规则不动。之后只补齐或修复导入标记，不再补导，用户删除的默认规则不会复活。`defaults.json` 损坏时隔离原文件并修复标记，不重放规则
- **安装包**：NSIS，按当前用户安装（安装器本身不请求管理员）；全新安装优先尝试 D–Z 中第一个能创建安装目录的盘，能查询空闲空间时要求 ≥512MB，查询失败则直接采用该盘；都不行回退 `%LOCALAPPDATA%\Tenon`。卸载时结束 `tenon.exe`，并清理 HKCU `Run` 的 `Tenon` 与 `ForuiDesktop` 两个自启值；还会尽力删除旧计划任务 `LegionAuto_Tray`、`Tenon_Autostart`、`Tenon_TunnelDeck_Autostart`（仅尽力，成功与否取决于权限与任务是否存在，不阻塞卸载）

## 权限、自启与单实例

- **管理员权限**：Tenon 默认以中等完整性启动，普通启动、登录自启和后台采样都不会触发 UAC，也不包含 `requireAdministrator` 清单。LegionAuto 切换联想性能模式需要管理员权限；只有用户在 LegionAuto 设置点击「以管理员身份重启」才会弹出 UAC，取消或请求失败时旧窗口继续运行，同意后旧进程退出、新进程以管理员身份接管。管理员模式下 TunnelDeck 暂停启动与重连。详见 [docs/INSTALL.md](docs/INSTALL.md)。
- **自启与静默**：应用设置的「开机自启」写入 HKCU `Run` 值 `Tenon`：`"<当前 exe>" --autostart`；TunnelDeck 的 `launch_at_login` 写入同一键下的 `ForuiDesktop`：`"<当前 exe>" --tray`。`--autostart` 既触发一次登录事件，也让启动直接隐藏到托盘；`--tray` 同样隐藏，`--silent` 或静默设置也会隐藏。本版不注册、不迁移计划任务；卸载脚本会删除 `Tenon` 与 `ForuiDesktop` 两个自启值，并尽力清理旧计划任务 `LegionAuto_Tray`、`Tenon_Autostart`、`Tenon_TunnelDeck_Autostart`（成功与否取决于权限与任务是否存在，不阻塞卸载）。详见 [docs/INSTALL.md](docs/INSTALL.md)。
- **单实例**：Windows 上同一登录会话内用命名事件 `Local\Tenon.SingleInstance.Activate.v1` 保持单实例；再次普通启动只向已有实例发激活信号，已有实例恢复并聚焦窗口（该实例以 `FORUI_HIDDEN=1` 运行时只恢复/聚焦、不显示），不会新开 WebView 或接收任意 IPC。跨登录会话不保证互唤醒，旧版 Forui Desktop 不算同一实例。仅显式管理员重启使用 `--elevated-restart` 接管，最多等待 20 秒。详见 [docs/INSTALL.md](docs/INSTALL.md)。
- **外接键盘灯**：KbdLightService 是外部本机服务，Tenon 不安装、不更新它；仓库只带补丁参考与测试，不是安装器；未安装时键盘灯规则不可用，性能模式规则不受影响。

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

产物：`src-tauri/target/release/bundle/nsis/Tenon_1.2.0_x64-setup.exe`

静默安装：`Tenon_1.2.0_x64-setup.exe /S`，自选目录：`/S /D=D:\Tenon`。

安装、默认规则导入、外接键盘灯服务和安全约束见 [docs/INSTALL.md](docs/INSTALL.md)。仓库根目录的 [AGENTS.md](AGENTS.md) 规定了协助安装和发布时必须遵守的规则。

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
  defaults/          随应用发布的 LegionAuto 默认规则
  nsis/              安装器脚本（installer.nsi / hooks.nsh）
integrations/        外部服务的已验证补丁与测试参考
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

- [CHANGELOG.md](CHANGELOG.md)：1.2.0 发布说明草稿与已知限制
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
