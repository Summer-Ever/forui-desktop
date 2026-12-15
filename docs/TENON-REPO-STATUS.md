# 榫卯 Tenon 仓库与 1.2.0 状态核对

- 核对时间：2026-12-15（Asia/Shanghai）
- 方式：`E:\WORK\forui_tauri` 的 git 只读核查、源码与文档交叉核对、本地单元测试与 TypeScript 类型检查。**未 commit、未 push、未打 tag、未构建或安装 1.2.0 安装包**。
- 本文替代 2026-12-13 的旧快照；旧快照中的 HEAD、10 个未推送提交、1.0.0 安装版对照和「打包建议」均已过时，不再作为当前状态依据。

## 一、仓库状态

- 分支 `master`，HEAD `a19d6cc`（2026-12-13 18:43:06 +0800，`fix: 关于页版本号从 1.1.1 动态读取`）。
- `origin/master...HEAD` 为 `0  0`，没有未推送或未拉取提交；已有最新 tag 为 `v1.1.1`，**没有 `v1.2.0` tag**。
- 工作区不干净：`git status --porcelain` 显示已跟踪文件修改 32 个、未跟踪条目 10 个。改动集中在启动/权限（`main.rs`、`instance.rs`、`lib.rs`、`Cargo.toml`）、LegionAuto（`legionauto/*`、前端 legion 页面与 store）、TunnelDeck 加固、版本号 1.2.0 与文档。
- 新增未跟踪成果包括 `src-tauri/src/instance.rs`、`src-tauri/src/legionauto/kbd.rs`、`src-tauri/defaults/`、`docs/INSTALL.md`、`CHANGELOG.md`、`scripts/check-legion-history-day.mjs`、`integrations/`、`AGENTS.md`。不要用 `git clean` 或覆盖式检出，否则会丢失这些未提交成果。

## 二、本次已落地并核对的行为

| 模块 | 状态 | 核对依据与说明 |
|---|---|---|
| M1 历史页按日切换 | 已实现、已测 | `src/apps/legion/store.ts` 的 `setLegionDay` 只从已加载事件中筛出所选本地日期并派生统计，日期切换保留其它日期已有事件、不反向重算。`src/pages/legion-history-page.tsx` 使用按日筛选后的行。`npm run test:legion-history-day` 通过；`npm run typecheck` 退出码 0。 |
| M2 默认规则一次性导入 | 已实现、已测 | `src-tauri/src/legionauto/store.rs`：标记缺失且规则文件缺失才首次导入；隔离损坏标记后写回当前版本标记、不重放；可解析的旧标记只升级版本；`rules.json` 已存在而标记缺失时只补写标记。新增三个针对性测试，原始 `legionauto::` 测试通过。 |
| PowerShell 路径解析 | 已实现、已测 | `src-tauri/src/legionauto/vendor.rs` 通过 `GetSystemDirectoryW` 获取 Windows 系统目录并定位 `WindowsPowerShell\v1.0\powershell.exe`，不信任 `SystemRoot`；对应单测在 `cargo test --lib` 中通过。 |
| 管理员权限 | 源码已核对 | `main.rs` 默认不请求 UAC；`legionauto/commands.rs::legion_relaunch_elevated` 只在用户点击按钮后调用 `instance::relaunch_elevated()`；`legionauto/win.rs::is_elevated` 控制状态提示。 |
| 自启与静默 | 源码已核对 | `lib.rs` 的 `autostart_enabled` / `set_autostart_reg` 仍写 HKCU `Run` 值 `Tenon`：`"<exe>" --autostart`；`--autostart` 参与 `tray_only` 隐藏判断并触发一次 `TriggerId::Logon`。`tunneldeck/login_item.rs` 独立写 `ForuiDesktop`：`"<exe>" --tray`。两者均为中等权限。 |
| 单实例与显式提权重启 | 源码已核对 | `instance.rs` 使用 `Local\Tenon.SingleInstance.Activate.v1` 自动复位命名事件；普通二次启动发信号并退出，已有实例恢复/聚焦，`FORUI_HIDDEN=1` 时不 `show()`；`--elevated-restart` 最多等 20 秒接管；旧进程在 UAC 同意后约 800ms 退出。 |
| 管理员模式下的 TunnelDeck | 源码已核对（主管继续加固） | `tunneldeck/commands.rs::start_impl` 在提权时拒绝启动；`runtime.rs` 的 `launch_tunnels` / `note_exit` 不自动启动或重连；`detect.rs::probe_version` 在提权时不执行 cloudflared。普通权限不受影响。 |
| 文档 | 已校准到当前源码 | `README.md`、`docs/INSTALL.md`、`CHANGELOG.md`、本文件均已删除「待校准」「计划任务登录自启」「启动自动提权」「互斥体」等旧描述，统一为中等权限启动、HKCU `Run` 双值、命名事件单实例、显式 UAC 重启与管理员模式 TunnelDeck 限制。 |

## 三、默认规则与损坏恢复的准确语义

- `rules.json` 与 `defaults.json` **均不存在**：按固定 ID 一次性追加缺少的默认规则，写入 `defaults.json` 为 `{"version":1}`；已有同 ID 规则不覆盖，用户其它规则不动。
- `defaults.json` 可解析：只把旧版本或 `version: 0` 的标记升级为当前版本，不导入任何默认规则。
- `defaults.json` 损坏：原文件隔离为 `defaults.json.corrupt-<Unix 毫秒>`，立即写回当前版本标记；**不重放默认规则，不改 `rules.json`，用户删除的默认种子不复活**。
- `defaults.json` 缺失但 `rules.json` 已存在：只补写当前版本标记，不导入默认规则。
- 只有 `defaults.json` 与 `rules.json` 都不存在才重新首次导入；因此升级恢复时必须保留用户规则，不能把两文件同时删除。

## 四、已执行与本轮未执行的验证

已执行（2026-12-15）：

```powershell
cd E:\WORK\forui_tauri
npm run test:legion-history-day
npm run typecheck
cd src-tauri
cargo check --lib --bins
cargo test --lib
```

- 本轮实测结果（2026-12-15）：`npm run typecheck` 退出码 0；`npm run test:legion-history-day` 为 `4 passed, 0 failed`；`cargo check --lib --bins` 退出码 0；`cargo test --lib` 为 `96 passed; 0 failed; 3 ignored`（含 `instance::tests` 2 个、全部 LegionAuto 目标测试与 `vendor::powershell_path_uses_system_directory_and_exists`）。被忽略的 3 个为需本机服务/整机读数/本地备份的手动检查，不计入通过。
- 未执行：`npm run tauri build`、生成 `Tenon_1.2.0_x64-setup.exe`、安装包运行、真机 UAC 同意/取消、真实登录 HKCU `Run` 自启、跨登录会话单实例、锁屏/解锁端到端、KbdLightService 真机连接。因此文档中这些行为描述的是源码实现，不是本轮真机验收结论。
- 发布前必须补做：release 构建与安装测试；按 `docs/INSTALL.md` 第 5 节在真机核对权限、自启、单实例、默认规则隔离恢复与键盘灯限制。

## 五、产物与发布注意事项

- 如果后续执行 `npm run tauri build`，预期产物路径为 `E:\WORK\forui_tauri\src-tauri\target\release\bundle\nsis\Tenon_1.2.0_x64-setup.exe`；本轮没有生成或验证该产物，不能把本机旧版 `D:\Tenon` 或旧 `Tenon_1.0.0_x64-setup.exe` 当成本轮成果。
- 版本号已统一为 `1.2.0`（`package.json`、`package-lock.json`、`src-tauri/Cargo.toml`、`Cargo.lock`、`src-tauri/tauri.conf.json`）。
- 正式发布前须由用户明确授权 commit、打 tag、push 和分发；本轮未做任何一项。
- 未验证风险：管理员 UAC 取消分支的实际提示文本取决于 `ShellExecuteW`/`GetLastError` 的平台返回值；本轮仅按源码确认取消或失败时不会退出旧窗口。TunnelDeck 管理员模式加固仍由主管收尾，若最终代码再变，文档需同步复核。
