# 变更记录

本文件记录 Tenon（榫卯）面向用户的版本变化。格式参考 [Keep a Changelog](https://keepachangelog.com/zh-CN/1.1.0/)，版本号遵循语义化版本。

## [1.2.3] - 2026-12-16

### 新增

- **锁屏节能与鼠标屏蔽**：LegionAuto 新增 `lock-quiet` 动作，可在规则页启用或停用。锁屏时由本机 `TenonQuiet-Session` 任务停用预先配置的鼠标接口，并在接电时切换到 Tenon Quiet 电源方案；解锁时自动恢复鼠标和平衡方案。
- **锁屏暂停渲染**：Tenon 锁屏后暂停主窗口的 WebView2 渲染，解锁或窗口重新显示后恢复。
- **Tenon Quiet 源码与说明**：新增 `integrations/tenon-quiet/`，包含执行器源码、部署约束和离线检查方法；本机设备清单与用户配置不进入仓库。

### 变更

- 锁屏节能模板只会在已部署 `C:\Program Files\TenonQuiet\rule-v1.ready` 的机器上追加一次，不覆盖用户规则；用户删除后不会再次导入。
- 不再限制 Magpie、鸣潮助手等单个程序。`lock-quiet` 只能作为非开机执行的锁屏动作保存和自动触发，不能手动执行。
- 管理员态 Tenon 可以继续使用 TunnelDeck。手动启动、开机自启、掉线重连和版本探测统一通过中等完整性令牌运行 cloudflared，不再因 Tenon 已提权而暂停。
- 版本号统一升级到 **1.2.3**。

### 安全与权限

- Tenon 启动时优先通过已登记的高权限自启任务提权，任务不可用时退回一次 UAC；拒绝或失败时继续以普通权限运行。
- 管理员实例启动 cloudflared 时使用当前桌面会话的中等完整性主令牌，并在恢复进程前读回实际子进程令牌；不是中等完整性就终止并报错，不会回退为管理员执行。
- `TenonQuiet-Session` 的程序、工作目录和设备清单必须位于普通用户不可写的受保护目录。规则文件只决定是否启用固定动作，不接收程序、命令或设备路径。
- 旧 `run` 动作继续停用，不执行用户规则中的命令。

### 已知限制

- 普通 Tenon 安装包不会自动部署 `TenonQuiet-Session` 任务、Tenon Quiet 电源方案或鼠标实例清单。`lock-quiet` 需要目标机单独完成这些配置。
- 锁屏期间鼠标被停用，需要使用键盘输入 PIN 或密码。

## [1.2.0] - 发布说明草稿（日期以实际发布为准）

> 状态：草稿，随工作区未提交的 1.2.0 改动维护；尚未打 tag、构建发布资产或发布。安装、权限与升级步骤见 [docs/INSTALL.md](docs/INSTALL.md)。

### 新增

- **LegionAuto**：锁屏、解锁、登录与电源事件触发联想性能模式切换；通过本机 KbdLightService 控制联想 IoT 外接键盘灯（服务不随 Tenon 安装，见 [docs/INSTALL.md](docs/INSTALL.md)）。
- **LegionAuto 公开默认规则**：内置四条固定 ID 的规则（锁屏→安静模式、解锁→野兽模式、锁屏→关闭键盘灯、解锁→开启键盘灯），来源 `src-tauri/defaults/legionauto-rules.json`。
- **LegionAuto 历史页**：按日期查看事件、模式分布与占用统计。
- **TunnelDeck**：导入与管理 cloudflared 配置、启停隧道、端口探测、进程清理、运行日志与重连。
- 新增安装、权限、默认规则与键盘灯说明 [docs/INSTALL.md](docs/INSTALL.md)，以及本变更记录和更新后的仓库状态 [docs/TENON-REPO-STATUS.md](docs/TENON-REPO-STATUS.md)。

### 变更

- 应用名称与版本统一为 Tenon **1.2.0**（`package.json`、`package-lock.json`、`src-tauri/Cargo.toml`、`Cargo.lock`、`src-tauri/tauri.conf.json`）；关于页从构建信息动态读取版本，不再硬编码。
- 安装包改为 NSIS、按当前用户安装；全新安装优先尝试 D–Z 中第一个能创建安装目录的盘，能查询空闲空间时要求 ≥512MB，查询失败则直接采用该盘（不校验盘符类型），否则回退 `%LOCALAPPDATA%\Tenon`；支持 `/S /D=<路径>` 静默安装。
- **启动权限与单实例**：默认改为中等完整性启动，不再在启动时自动请求 UAC；单实例由命名事件 `Local\Tenon.SingleInstance.Activate.v1` 实现，普通二次启动只唤起已有窗口。LegionAuto 设置提供显式「以管理员身份重启」按钮。移除 `tauri-plugin-single-instance`。
- **管理员模式下暂停 TunnelDeck**：显式提权后，手动启动、自动启动与自动重连均被拦截，避免以高权限执行用户目录中的 cloudflared；普通权限启动不受影响。
- **自启隐藏启动**：应用设置写入 HKCU `Run` 的 `Tenon` 值以 `--autostart` 启动时会直接隐藏到托盘并投递一次登录事件；TunnelDeck 的登录启动使用独立的 `ForuiDesktop` 值（`--tray`）。本版不注册计划任务；卸载脚本会删除 `Tenon` 与 `ForuiDesktop` 两个自启值，并尽力清理旧计划任务 `LegionAuto_Tray`、`Tenon_Autostart`、`Tenon_TunnelDeck_Autostart`（权限不足或任务不存在时不保证成功，不阻塞卸载）。
- 文档校准：README、安装说明与仓库状态不再以旧版 1.0.x 为当前版本；仓库状态文档改为维护当前状态而非历史快照。

### 修复

- **历史页日期串数据**：LegionAuto 历史页此前直接对全部事件做筛选、排序、分页和计数；现在历史视图先按本地时区筛出所选日期的事件，表格、模式筛选选项、行数与「最近一条」只反映所选日期。切换日期时不会用只含当前选中日的事件重算其它日期，并仍会重置分页。
- **默认规则不复活**：`legionauto/defaults.json` 导入标记损坏时，此前被当作「未导入」而重新补齐缺失的默认规则，使用户已删除的默认规则复活。现在损坏的标记被隔离为 `defaults.json.corrupt-<时间戳>` 并立即修复为当前版本标记，不重放默认规则、不改动 `rules.json`。可解析但版本为 0 的标记只升级标记；`rules.json` 已存在而标记缺失时也只补写标记，不导入默认规则。只有 `defaults.json` 与 `rules.json` 都不存在（首次运行）才按固定 ID 追加缺少的默认规则；已存在的同 ID 规则不覆盖，用户规则不动。
- **LegionAuto PowerShell 查找不再依赖 `SystemRoot`**：改为直接向 kernel32 查询系统目录（`GetSystemDirectoryW`），在系统目录下定位 Windows PowerShell 5.1 的 `powershell.exe` 并检查其存在，不再通过不受信任的 `SystemRoot` 环境变量或 PATH 查找同名程序。

### 已知限制

- **管理员权限**：普通启动不请求 UAC；LegionAuto 切换性能模式需要管理员。只有点击 LegionAuto 设置的「以管理员身份重启」并同意 UAC 后才会以管理员身份重启；取消/失败时旧窗口继续运行。管理员模式下 TunnelDeck 暂停手动启动、自动启动和自动重连，也不读取 cloudflared 版本。`run` 动作在普通与管理员模式下均不执行。安装器本身按当前用户安装，不请求管理员权限。
- **开机自启与静默启动**：应用设置写 HKCU `Run` 的 `Tenon` 值（`"<当前 exe>" --autostart`），`--autostart` 触发一次登录事件并直接隐藏到托盘；`--tray` 同样隐藏，`--silent` 或静默设置也会隐藏。TunnelDeck 的 `launch_at_login` 写同键 `ForuiDesktop` 值（`"<当前 exe>" --tray`）。本版不注册、不迁移计划任务；卸载脚本会删除 `Tenon` 与 `ForuiDesktop` 两个自启值，并尽力清理旧计划任务 `LegionAuto_Tray`、`Tenon_Autostart`、`Tenon_TunnelDeck_Autostart`（成功与否取决于权限与任务是否存在，不阻塞卸载）。详见 [docs/INSTALL.md](docs/INSTALL.md) 第 2.2 节。
- **单实例**：Windows 同一登录会话内使用命名事件 `Local\Tenon.SingleInstance.Activate.v1`；普通二次启动向已有实例发激活信号并退出，由已有实例恢复并聚焦窗口（已有实例 `FORUI_HIDDEN=1` 时不显示）；不跨登录会话，不唤醒其它会话，也不接管其它会话。旧版 Forui Desktop 不计入。只有 `--elevated-restart` 接管模式等待旧实例退出最多 20 秒。非 Windows 不提供此单实例保证。详见 [docs/INSTALL.md](docs/INSTALL.md) 第 2.3 节。
- **KbdLightService 为外部服务**：Tenon 不安装、不更新该服务；仓库只含针对兼容服务的补丁参考与回归测试，仅支持联想 IoT 外接键盘；服务缺失时键盘灯规则不可用，不影响性能模式规则；设置成功要求控制器状态与目标 8 字节 report 精确匹配。
- **旧 `run` 动作停用**：规则中的 `run` 动作在普通与管理员模式下都不执行；保存含该动作的规则会被拒绝，须先删除该动作。
- **历史页**：只展示并筛选所选本地日期的已落盘事件；跨日边界的夜间事件按本地时区分日，不提供跨日合并视图。

### 升级说明

- 从 Forui Desktop 或旧版 Tenon 升级前，请阅读 [docs/INSTALL.md](docs/INSTALL.md) 第 1.3 节；卸载旧版时不要勾选删除应用数据。
- 默认规则只在首次运行（`defaults.json` 与 `rules.json` 都不存在）时导入一次。**不要删除 `defaults.json` 或 `rules.json` 来「恢复默认规则」**：本版没有受支持的恢复入口，详见 [docs/INSTALL.md](docs/INSTALL.md) 第 3.2 节。
- 本版本不提供自动更新；请用新的安装包覆盖安装并保留用户数据。
