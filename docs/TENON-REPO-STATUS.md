# 榫卯 Tenon 仓库与安装版状态核对

- 核对时间：2026-12-13 17:03–17:07（Asia/Shanghai）
- 方式：只读核查（git 只读命令 + 文件属性/哈希 + 注册表读取）。**未 push、未打包、未安装、未改版本号**（按用户要求暂停）。
- 主机事实：`tenon.exe` 正在运行（PID 45928，启动 15:03:40，路径 `D:\Tenon\tenon.exe`），全程未触碰。

## 一、仓库状态

| 仓库 | 分支 | ahead | behind | 未提交 | 未跟踪 | stash | 远端最近提交 | 远端可达性 |
|---|---|---|---|---|---|---|---|---|
| `E:\WORK\forui_tauri`（Tenon 桌面端） | master | **10** | 0 | 0 | 0 | 空 | `71158c1` 2026-12-13 12:11（xia） | 可达，`git ls-remote` 退出码 0 |
| `E:\WORK\forui_impose`（拼版独立发行） | master | 0 | 0 | 0 | 0 | 空 | `9d87031` 2026-12-13 13:31 | 可达，tag `v1.0.0` 已在远端 |

- 主仓 remote：`https://github.com/Summer-Ever/forui-desktop.git`；本地 HEAD：`f07bc68`（13:57:25 提交）；`origin/master` 引用更新于 12:15:36（reflog「update by push」，即 12:15 那次推送之后就再没推过）。
- 远端 master 头部 `71158c1` 是 HEAD 的祖先（`merge-base --is-ancestor` 退出码 0），`rev-list --left-right --count origin/master...HEAD` = `0  10` → **纯 ahead，无分歧，可直接 fast-forward push**。
- 工作区干净：先前记录在案的 19 项 TunnelDeck WIP 已全部落到 `f07bc68` 里，没有遗留未提交改动，也没有 stash。
- 未推送提交时间窗：12:33 → 13:57（下午这批 Tenon 改名/图标/导航/拆分/TunnelDeck 工作全部只在本地）。

### 10 个未推送提交（新→旧）

| # | 提交 | 时间 | 摘要 | 改动量 | 主要内容 / 影响 |
|---|---|---|---|---|---|
| 1 | `f07bc68` | 13:57 | fix(tunneldeck): 受管 PID 持久化 + 启动去重 + 退出清理 + 遗留进程分级与一键清理 | 16 files, +1392/−82 | 新增 `src-tauri/src/tunneldeck/managed.rs`(639行)；受管进程可持久化、重复启动去重、退出清理、遗留进程分级与一键清理；前端 tunnels/settings 页与 tauri-backend 适配 |
| 2 | `43adefc` | 13:39 | fix(brand): 侧栏品牌块改用 Tenon 应用图标 | 2 files, +13/−3 | 新增 `src/assets/tenon-app-icon.png`，侧栏品牌块换成应用图标 |
| 3 | `ee69318` | 13:35 | refactor: 拼版独立为 forui-impose，主仓收敛为单 edition | 55 files, +45/−4747 | 删除主仓内拼版引擎/页面/`tauri.impose.conf.json`/`page-modules.impose`，主仓变单 edition |
| 4 | `805dd78` | 13:20 | fix(brand): 侧栏品牌块去掉副标题 | 3 files, +3/−7 | 侧栏只留图标 + “Tenon 榫卯”；`APP_SUBTITLE` 主应用不再渲染 |
| 5 | `dc0dcf5` | 13:09 | docs: 写明从 Forui Desktop 升级需先卸载旧版 | 1 file, +6 | 仅 README 升级说明（数据目录保留） |
| 6 | `3ba1cc5` | 13:08 | feat(brand): 改名 Tenon 榫卯 / Tenon Impose | 19 files, +39/−40 | 窗口标题、安装器、界面文案统一改名；`index.html`、`tauri.conf.json`、nsis hooks |
| 7 | `acf474e` | 13:08 | feat(icons): Tenon 榫卯磁贴图标全套 + 主题感知托盘 | 23 files, +84/−10 | 全套图标替换 + 主题感知托盘（含 Cargo 依赖调整） |
| 8 | `74a7703` | 13:06 | feat(nav): 侧栏应用改为手风琴 | 2 files, +110/−50 | 侧栏应用展开态由当前路由推导 |
| 9 | `165d5e4` | 12:49 | fix(ui): 去掉页头右侧 116px 预留、项目详情短元信息合并一行 | 2 files, +42/−11 | 布局修正 |
| 10 | `7eac697` | 12:33 | fix(assetvault-projects): 表单抽屉容器 0 高被裁 | 2 files, +12/−3 | 修「新建项目」按钮点不到的阻塞 bug |

## 二、安装版本对照

| 安装路径 | 产品名 / 文件版本 | 构建时刻（PE TimeDateStamp） | 大小 / SHA256（前16） | 仓库版本 | 最近打包时间 | 是否最新 |
|---|---|---|---|---|---|---|
| `D:\Tenon`（**当前在用，进程 45928 运行中**） | Tenon / 1.0.0 | 2026-12-13 13:00:19 | 12.15 MB / `E244539AD151080D` | tauri.conf 1.0.0，HEAD `f07bc68` | 安装器 13:40:38，最新构建 13:56:17 | **否** |
| `D:\Forui Desktop`（旧版，未运行） | Forui Desktop / 1.0.0 | 2026-12-13 01:41:44 | 10.58 MB / `0D73DD8AB821C913` | 同上 | — | **否（改名前的旧包）** |
| 本机构建产物 `src-tauri\target\release\tenon.exe` | Tenon / 1.0.0 | 2026-12-13 13:56:17 | 12.26 MB / `6400BF2000A3EB58` | HEAD | — | 是（仅裸 exe，无安装器） |
| 安装包 `src-tauri\target\release\bundle\nsis\Tenon_1.0.0_x64-setup.exe` | — | 2026-12-13 13:40:38 | 4.66 MB / `E28FD590EF4F8598` | 落后 HEAD 1 个提交（`f07bc68`） | — | **否** |
| 安装包 `...\nsis\Forui Desktop_1.0.0_x64-setup.exe` | — | 2026-12-13 12:31:10 | 4.59 MB / `0EE986C63F59F9D6` | 更旧 | — | 历史产物 |

### 判定依据（可复核）

1. **进程**：`Get-Process tenon` → PID 45928，Path `D:\Tenon\tenon.exe`，StartTime 2026-12-13 15:03:40（即用户 15:03 装的就是 `D:\Tenon` 这份）。
2. **文件版本**：`D:\Tenon\tenon.exe` FileVersion=ProductVersion=1.0.0，ProductName=Tenon（说明改名已生效，不是 01:41 的旧包）。
3. **构建时刻**：直接读 PE 头 TimeDateStamp = 13:00:19；与 `target\release\tenon.exe` 的 13:56:17 不同，两者 SHA256 不同、体积差 0.11 MB。
4. **前端包不同**：从二进制中抽出内嵌资源文件名——
   - 安装版：`index-4x9OniVb.js` / `index-F5L8fc9O.css` / `layout-fetched-CycOlElV.js` / `measure-CI6KYBWA.js` / `webview-BwKoigVQ.js` / `drag-measure-B9BxMu5f.js`
   - 当前 dist（13:55:16 构建）与 13:56 exe：`index-B-g-coe2.js` / `index-xiy8_q0y.css` / `layout-fetched-DlLPmhKP.js` / `measure-D0qEFWFz.js` / `webview-OB0billg.js` / `drag-measure-Cdi5CTuG.js`（与 `dist\assets` 完全一致）
   - 旧包 `D:\Forui Desktop`：`mainapp-settings.js` 这一代命名，进一步确认是改名前的产物。
   → 安装版内嵌的是更旧的构建；本地唯一与 HEAD 源码匹配的是 13:56:17 那个裸 exe，而它**没有生成安装器**。
5. **安装器落后**：`Tenon_1.0.0_x64-setup.exe` 13:40:38 早于 13:56:17 的 HEAD 构建，故该安装器不含 `f07bc68`（TunnelDeck 受管进程/清理那 1392 行）。

### 安装版落后范围（谨慎表述）

- **确定落后**：`f07bc68`（13:57 提交，对应 13:55 dist / 13:56 构建）与 `43adefc`（13:39 提交，侧栏品牌图标）——两者提交时间均晚于安装版构建时刻 13:00:19，安装版不可能包含。
- **已确认包含**：改名 `3ba1cc5`（安装版 ProductName=Tenon）与图标 `acf474e`（安装版 exe 图标资源哈希与 HEAD 构建完全一致 `CB8A36FE…`，说明图标工作在 13:00 前已落到源码）。
- **待验证**：`74a7703`(13:06 手风琴导航)、`165d5e4`、`805dd78`(13:20 去副标题)、`ee69318`(13:35 删拼版)——提交时间晚于构建，但作者日期 ≠ 代码落地时间，二进制内前端资源已压缩，无法逐条证实；需要重打包后目视/对比才能定论。

## 三、结论（3 行内）

1. **推没推**：没推。本地 `master` 领先 `origin/master` **10 个提交**（12:33–13:57 的 Tenon 改名/图标/导航/单 edition/TunnelDeck 全部只在本地），工作区干净、无分歧、远端可达；按用户要求**本次未 push**。
2. **装的是不是最新**：不是。当前运行的 `D:\Tenon\tenon.exe` 构建于 13:00:19，内嵌前端包是旧 bundle；最新本地构建是 13:56:17（对应 HEAD），最新安装器 13:40:38 也比它旧，且缺 `f07bc68`。
3. **要打什么包**：修完 bug、提交并决定 push 后，在 `E:\WORK\forui_tauri` 跑 `npm run tauri build`，产物 `E:\WORK\forui_tauri\src-tauri\target\release\bundle\nsis\Tenon_1.0.0_x64-setup.exe`；建议同批把版本号升到 `1.0.1`（否则文件名与注册表 DisplayVersion 仍是 1.0.0，装没装新版无法区分），并提醒用户先卸载 `Forui Desktop` / `Tenon` 旧版再装（README `dc0dcf5` 已写明）。

## 四、命令与产物路径（留待确认后执行）

```powershell
cd E:\WORK\forui_tauri
npm run tauri build          # 内部执行 tauri build，bundle targets = ["nsis"]
```

- 主程序：`E:\WORK\forui_tauri\src-tauri\target\release\tenon.exe`
- 安装器：`E:\WORK\forui_tauri\src-tauri\target\release\bundle\nsis\Tenon_1.0.0_x64-setup.exe`（版本号不改则**覆盖同名文件**）
- 打包前置：`npm run typecheck`（可选）、确认无未提交改动；`src-tauri\tauri.conf.json` 的 `bundle.targets=["nsis"]`、`installMode=currentUser`、`startMenuFolder=Tenon`。
- 若要区分新旧构建：改 `src-tauri/tauri.conf.json` 的 `version`（以及 `src-tauri/Cargo.toml` 的 `version`），`package.json` 目前是占位 `0.0.0`。

## 五、风险与未验证

- **风险**：`bundle` 里安装器与版本号都固定为 1.0.0，多次打包互相覆盖，事后无法从文件名区分；`D:\Tenon` 与 `D:\Forui Desktop` 两套并存（注册表两条卸载项，DisplayName 分别为 Tenon / Forui Desktop），重装易装错目录。
- **风险**：`f07bc68` 的 TunnelDeck 受管进程/一键清理改动量 1392 行，且用户已报「现在有 bug」——推之前应先定位该 bug 是否在这批改动内，否则会把回归推到远端。
- **未验证**：安装版精确对应到哪一条提交（前端资源压缩，只能按构建时刻与资源文件名判定新旧）；`D:\Tenon` 安装来源是哪个安装器文件（13:40 的安装器已覆盖同名旧文件，无法回溯，仅能由 exe 内嵌包与 13:00 构建时刻推断）。
- **未执行**：push、打包、安装、版本号改动、任何应用重启（均按用户要求暂停）。
