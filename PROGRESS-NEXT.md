# 进度快照（2026-12-12 22:26，用户重启电脑前保存）

> 下次开会话先读这个文件，然后按"恢复步骤"直接接上。项目：`E:\WORK\forui_tauri`（Tauri 2.13 + Vite + React 19 + TS + Tailwind v4 + shadcn/ui）。

## 一句话状态

Tauri 桌面壳已完整复刻并通过集成验收（67 张无头截图 0 失败、`tsc -b` exit 0）；**正在收尾三件事**：托盘 + NSIS 安装包、窗口尺寸记忆、默认窗口高度。最后一项配置已改，但**尚未重启窗口生效**。

## 已完成（都有实测证据）

1. **四个并行域全部交付**：`pages-shell` / `pages-data` / `pages-ui` / `tauri-app`，共 51 条目录条目（`COMPONENTS.md` 82 行、`KEEP-OR-DELETE.md` 106 行）。
2. **侧栏三项用户整改**（拖动跟手 1:1、分组标题改静态标签只有「示例」可折叠、搜索栏换成图标）已在真实窗口验收。
3. **命令面板深链修复**：`setRoute(settingsPath)`，`shoot.mjs` → `{"shots":67,"pageErrors":[],"failures":[]}` exit 0。
4. **UI 100% 基准线重设（用户选 B）**：`UI_SCALE_BASELINE = 1.09`，`zoom = 存值 × 1.09 / systemTextScale`，一次性迁移标记 `forui.uiScaleBaseline`；实测观感零位移（`--ui-scale 0.7293`、`--device-factor 1.3675` 不变），滑杆显示 100%。
   - 改的文件：`src/lib/preferences.tsx`（`UI_SCALE_BASELINE`、`KEYS.uiScaleBaseline`、`readUiScaleBaseline()`）、`src/App.tsx`（import + 公式）。
5. **默认窗口高度**：`src-tauri/tauri.conf.json` 的 `app.windows[0]` 已从 `height: 720 / minHeight: 480` 改为 `height: 820 / minHeight: 560`。**未生效**（窗口创建参数，必须重启窗口/重建）。

## 进行中（重启后要接着做）

### A. `rust-life` 执行中的任务（可能已部分落盘，务必先 `git`/读文件确认）
1. **托盘**：`Cargo.toml` 加 `features = ["tray-icon"]`；`src-tauri/src/lib.rs` 建托盘（菜单「打开主界面/退出」、左键唤回）、`QUITTING` 标志、`CloseRequested → prevent_close + hide`、单实例补 `show()`、`FORUI_HIDDEN=1` 仍不显示。
2. **NSIS 安装包**：`src-tauri/tauri.conf.json` 的 `bundle` 段**已写好**（`targets:["nsis"]`、`installMode:"currentUser"`、`installerHooks:"nsis/hooks.nsh"`、`template:"nsis/installer.nsi"`、`languages:["SimpChinese","English"]`、`startMenuFolder:"Forui Desktop"`、`windows.allowDowngrades:false`、`webviewInstallMode: embedBootstrapper`）；`src-tauri/nsis/installer.nsi`（下载自 tag `tauri-cli-v2.13.0` 后加 `PickDeferredInstallDir`）与 `src-tauri/nsis/hooks.nsh`（PREINSTALL/PREUNINSTALL `taskkill`）**是否已落盘未确认**。
3. **窗口尺寸记忆**（用户新需求）：Rust 侧 `window-state.json` 落 `app_config_dir()`，`show()` 之前恢复（最大化→先 set_size 再 maximize；位置要校验在显示器工作区内）；`Resized/Moved` 节流 500ms 写盘；`CloseRequested` 先写再 hide；最小化跳过；存逻辑像素。

### B. 安装包验收清单（9 条，要数字）
`cargo build` 0 error → `npm run tauri build` 出 `src-tauri\target\release\bundle\nsis\*-setup.exe` → `/S` 静默安装断言 `D:\Forui Desktop\forui_tauri.exe` + `HKCU:\Software\Microsoft\Windows\CurrentVersion\Uninstall\Forui Desktop` 的 `DisplayVersion/InstallLocation/UninstallString` → 版本改 1.0.1 重建再装断言**同一目录、无第二份** → 先起应用再装断言退出码 0 且旧进程被杀 → `uninstall.exe /S` 断言目录/注册表/快捷方式全清 → 版本改回 1.0.0 出最终包。

### C. 收尾
- 整仓集成：`npx tsc -b` exit 0、`npm run build`、`SHOOT_BASE=http://localhost:1420/ node tools\shoot.mjs` 全过、每页截图。
- `git init` + 打基线提交（项目目前**没有 git 仓库**，无版本控制可回滚，这是风险点）。
- 重启后**真实开一次窗口**给用户看（用户硬规则：每次改完 UI 必须让他看到真实窗口，不能只给无头截图）。

## 重启瞬间的磁盘实况（22:26:25 实测，重启后先以此为准）

- `src-tauri\nsis\hooks.nsh` 495 B、`src-tauri\nsis\installer.nsi` 24437 B —— **已落盘**。
- `src-tauri\Cargo.toml` 已是 `tauri = { version = "2.13.0", features = ["tray-icon"] }` —— **已改**。
- `src-tauri\src\lib.rs` 202 行，含 `TrayIconBuilder::with_id("main-tray")`(114)、`QUITTING.store(true)`(123)、`api.prevent_close()`(169)，文件头注释已更新为新约定 —— **托盘已落盘**。
- **窗口尺寸记忆尚未落盘**：`lib.rs` 里搜不到 `window-state`/`window_state` 标记 → 这项要从零补。

## 恢复步骤（重启后照着做）

```powershell
cd E:\WORK\forui_tauri
# 1. 先看 rust-life 到底改到哪了
Get-Content PROGRESS-NEXT.md
Get-ChildItem src-tauri\nsis -ErrorAction SilentlyContinue
Select-String -Path src-tauri\src\lib.rs -Pattern 'tray|window-state|QUITTING' | Select-Object -First 10
Select-String -Path src-tauri\Cargo.toml -Pattern 'tray-icon'
# 2. 类型检查 + 构建
npx tsc -b
# 3. 起窗口（无头，避免弹窗）
$env:FORUI_HIDDEN='1'; $env:WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS='--remote-debugging-port=9222'
npx tauri dev
```

诊断脚本都在 `.tmp\`：`diag.mjs`（bodyText/字号/根节点）、`cdp-shot.mjs`（真实窗口截图到 `.captures\`）、`draglive.mjs`（拖动手感）、`prefs-dump.mjs`（localStorage）、`baseline-check.mjs`（缩放基准）、`sidecheck.mjs`（侧栏结构）。

## 关键机器事实（避免重新探）

- 屏 1600×1200 @125% → CSS 1280×960；`devicePixelRatio 1.875`、原生缩放 1.25 → `systemTextScale = 1.5`。
- 盘：`C:` 仅剩 **1.4 GB**（别往 C 写大文件）；`D:` APPS 267GB、`E:` 项目盘 550GB 空闲。
- 当前用户**非管理员** → 安装包用 `installMode: "currentUser"`，不弹 UAC；`D:\` 根可创建目录（已验证）。
- dev 端口 `1420`，CDP `9222`。
- 计划目录：安装包默认装 `D:\Forui Desktop`（D..Z 第一个固定盘、≥512MB、可写；否则回退 `%LOCALAPPDATA%`）。

## 尚未确定/有风险

- `src-tauri/` 此刻可能处于**半完成状态**（rust-life 被重启打断），恢复后必须先编译一遍再判断。
- 没有 git 仓库 → 无法 `git status` 对比，只能读文件确认。
- `tauri.conf.json` 的 `height: 820` 需要重建才生效。
