# Tenon 安装、权限与规则说明（1.2.0）

本文档面向人工安装者和协助安装的 AI，说明 Tenon 榫卯 **1.2.0** 的安装、管理员权限、自启、单实例、LegionAuto 默认规则、损坏恢复和外接键盘灯服务限制。

> **文档状态**：版本号、安装器目录规则、默认规则、权限、自启、单实例与键盘灯行为依据 2026-12-15 的 1.2.0 源码核对；本轮未执行 release 安装包构建、安装、实机 UAC、登录自启或锁屏端到端验证，发布前须按第 5 节在真机核对。

## 1. 安装 Tenon 1.2.0

### 1.1 系统要求

- Windows 10/11 x64。
- 安装器为 NSIS 安装包，内置 WebView2 引导程序。
- 安装包文件名：`Tenon_1.2.0_x64-setup.exe`；GitHub Releases 发布后从 Release 资产下载，或按 [README](../README.md) 的「构建与打包」在本地生成。

### 1.2 交互安装与静默安装

可双击安装，也可在 PowerShell 中静默安装（`/D=` 必须是最后一个参数，路径不要加引号，`/D=` 前不能有空格）：

```powershell
.\Tenon_1.2.0_x64-setup.exe /S /D=D:\Tenon
```

不带 `/D=` 时，全新安装会从 D–Z 中依次寻找第一个能创建并删除 `<盘>:\Tenon` 探测目录的盘；探测到剩余空间时要求 ≥512MB，查询失败则直接采用该盘（不校验盘符是否为固定盘或可移动盘）。D–Z 都不可用时回退到 `%LOCALAPPDATA%\Tenon`。升级安装沿用上次的安装目录。

安装器以当前用户身份运行（`installMode=currentUser`，`RequestExecutionLevel user`），**安装步骤本身不请求管理员权限**；目录探测通过 PATH 中的 `powershell` 调用 `Get-PSDrive` 查询空闲空间，该调用是否受执行策略、PATH 或环境限制取决于目标机。

### 1.3 从旧版升级

- 旧版 **Forui Desktop** 与 Tenon 共用应用标识 `com.forui.tauri` 和数据目录 `%APPDATA%\com.forui.tauri`。请先卸载旧版 Forui Desktop，再安装 Tenon 1.2.0；卸载时**不要勾选删除应用数据**，否则 LegionAuto 规则等用户数据会一起删除。
- 升级/卸载 Tenon 时安装器会先尝试正常关闭、再强制结束 `tenon.exe`（NSIS hooks），正在运行的隧道会被中断。
- 卸载时只有勾选「删除应用数据」才会删除 `%APPDATA%\com.forui.tauri` 与 `%LOCALAPPDATA%\com.forui.tauri`；否则规则、日志与偏好保留。卸载钩子会删除 HKCU `Run` 下的 `Tenon` 与 `ForuiDesktop` 两个自启值；还会尽力删除旧计划任务 `LegionAuto_Tray`、`Tenon_Autostart`、`Tenon_TunnelDeck_Autostart`。旧任务清理不保证成功：取决于当前权限与任务是否存在，权限不足或任务不存在时不会阻塞卸载。

## 2. 管理员权限、自启与单实例

### 2.1 管理员权限（UAC）

- LegionAuto 切换联想性能模式需要以管理员身份调用联想 WMI（`LENOVO_GAMEZONE_DATA` 的 `SetSmartFanMode` / `GetSmartFanMode`）。未提权时 LegionAuto 状态会提示「切换性能模式需要管理员权限，当前只能读取模式」，性能模式不可用；采样与历史读取等普通权限能力不受影响。
- Tenon 主程序不含 `requireAdministrator` 清单，默认以中等完整性启动。普通手工启动、HKCU `Run` 自启和后台采样都**不会**自动请求 UAC，也不会自行重新以管理员身份启动。
- 只有用户在 LegionAuto 设置页点击「以管理员身份重启」，才由后端调用 `ShellExecuteW("runas")` 重新启动当前可执行文件，并附带固定参数 `--elevated-restart`（不接受任意路径或其它参数）。UAC 被取消或请求失败时，命令返回失败提示（如「已取消管理员授权」或错误码文本），旧进程和原窗口继续运行；同意后旧进程等待约 800ms 后退出，新进程进入接管等待，最多等待 20 秒让前一个 Tenon 释放单实例事件。若前一个实例未在 20 秒内退出，新进程弹出「无法完成管理员重启：前一个 Tenon 尚未退出。」并结束，旧实例继续运行。
- 管理员身份作用于整个新进程，直到该进程退出；退出后从开始菜单再次普通启动会回到非管理员状态，需要再次点击按钮并同意 UAC。管理员模式下 LegionAuto 可切换性能模式，但 **TunnelDeck 的手动启动、自动启动与自动重连都会暂停**：启动入口返回「Tenon 当前以管理员身份运行，TunnelDeck 已暂停启动与重连，避免以高权限执行用户目录中的 cloudflared。请退出后普通启动 Tenon 管理隧道；LegionAuto 仍可正常使用。」管理员模式下也不执行 cloudflared 版本探测。需要管理隧道时请退出 Tenon 后普通启动。
- 应用整体提权后其它本地能力也继承高权限；不要把 Tenon 的进程权限当作安全边界。规则中的 `run` 动作在普通与管理员模式下均不执行（见 3.4）。

### 2.2 开机自启与静默启动

- 应用设置的「开机自启」实时读取 HKCU `Software\Microsoft\Windows\CurrentVersion\Run` 下以产品名命名的值 `Tenon`：开启时写入 `"<当前 exe>" --autostart`，关闭时删除该值。该操作以当前用户权限写入，不请求管理员，启动也是中等权限；debug 构建拒绝写入。
- `--autostart` 在启动时做两件事：启动即隐藏到托盘（与 `--tray` 同样参与隐藏判断），并向规则引擎投递一次登录事件（`TriggerId::Logon`）。即使未开启「静默启动到托盘」，`--autostart` 也会隐藏启动。
- 「静默启动到托盘」单独保存在 `app_config_dir()/app-settings.json`（`silentStart`）。启动时若存在 `--tray`、`--autostart`、`--silent`、环境变量 `FORUI_HIDDEN=1` 或 `silentStart=true` 任一条件，主窗口保持隐藏并显示托盘图标。
- TunnelDeck 设置中的 `launch_at_login` 是另一条独立自启项：开启时写入同一 `Run` 键下的 `ForuiDesktop` 值，数据为 `"<当前 exe>" --tray`；在 TunnelDeck 设置中关闭时删除该值。它不写入 `Tenon` 值，也不影响应用设置的「开机自启」开关；`--tray` 同样让启动直接隐藏到托盘，进程仍为中等权限。
- 本版不注册、不迁移 Windows 计划任务；LegionAuto 的 `legion_tasks_register` / `legion_tasks_unregister` 命令只返回停用说明（前者返回失败结果并记录警告日志），不会创建或删除任何任务。卸载钩子会尽力删除旧计划任务 `LegionAuto_Tray`、`Tenon_Autostart`、`Tenon_TunnelDeck_Autostart`，成功与否取决于当前权限与任务是否存在，不阻塞卸载。若清理失败，需要时由用户在系统中人工核对。

### 2.3 单实例

- Windows 上主程序在进入 Tauri 前调用 `instance::claim_primary`，以当前登录会话命名事件 `Local\Tenon.SingleInstance.Activate.v1`（自动复位事件，不是互斥体）保证只运行一个主实例。第一个进程创建并持有事件，同时在后台线程等待；第二次普通启动发现事件已存在，只调用 `AllowSetForegroundWindow` 并 `SetEvent` 发送固定激活信号后退出，不创建新 WebView，也不打开任意 IPC 通道。
- 已运行实例收到信号后，在 UI 主线程对主窗口执行恢复（取消最小化）与聚焦；若其自身环境变量不是 `FORUI_HIDDEN=1`，还会显示窗口（即使之前关闭到了托盘）。`FORUI_HIDDEN=1` 是现有实例的验证模式，此时不调用 `show()`。正常再次启动会唤起已有窗口，而不是保持隐藏。
- 只有带固定参数 `--elevated-restart` 的显式管理员重启会进入接管模式：新进程最多重试等待 20 秒，直到旧实例退出并释放事件；超时则弹出错误框并退出。普通二次启动不会抢占事件或数据目录。
- `Local\` 命名空间按登录会话隔离：不同 Windows 登录会话、切换用户后的另一会话或远程桌面会话各自可以运行一个实例；代码不提供跨会话、跨用户的全局单实例，也不会跨会话唤醒窗口。旧版 Forui Desktop 是另一个产品，不共享该事件，升级时请先卸载旧版（见 1.3）。本版已移除 `tauri-plugin-single-instance`；非 Windows 入口直接运行应用，不提供上述 Windows 单实例保证。

## 3. LegionAuto 默认规则

### 3.1 四条内置规则

来源文件：`src-tauri/defaults/legionauto-rules.json`（编译进程序）。四条的 ID 固定、`enabled=true`：

| 规则 | 触发 | 动作 |
|---|---|---|
| 锁屏时切到安静模式 | `session-lock` | 性能模式 → 安静 |
| 解锁切到野兽模式 | `session-unlock` | 性能模式 → 野兽（performance） |
| 锁屏关闭外接键盘灯 | `session-lock` | 外接键盘灯 → 关 |
| 解锁开启外接键盘灯 | `session-unlock` | 外接键盘灯 → 开（亮度取 LegionAuto 设置 `kbd_light_brightness`，默认 3，可调范围 1–4） |

外接键盘灯两条规则依赖本机 KbdLightService（见第 4 节）；服务不存在时规则仍在列表里，但动作无法被确认。

### 3.2 一次性导入：不覆盖、不复活

规则与标记位于 `%APPDATA%\com.forui.tauri\legionauto\`：

- `rules.json`：全部规则（默认规则与用户规则同一个列表）。
- `defaults.json`：默认规则导入标记，内容只有 `{"version":1}`，**不是规则副本**。

导入行为（`legionauto::store::apply_default_rules_at`）：

1. 仅当 `defaults.json` 与 `rules.json` **都不存在**（真正的首次运行）时，按固定 ID 把 `rules.json` 中尚不存在的默认规则追加进去，然后写入 `defaults.json`（`{"version":1}`）。
2. 已存在同 ID 规则时完全保留用户版本（名称、启用状态、动作等都不覆盖）；用户自建的其它规则不受影响。
3. `defaults.json` 存在且 JSON 可解析时（包括 `version` 为 0 的 `{}` 或旧版本号），启动只把标记修复到当前版本，**不导入任何默认规则**；版本已达到当前版本时连写盘都跳过。
4. `defaults.json` 缺失但 `rules.json` 已存在时（例如标记在旧流程中被删除，或规则写入后、标记写入前中断），只补写当前版本标记，不导入默认规则、不改动 `rules.json`。
5. 标记版本达到当前版本后，用户之后删除某条默认规则、修改其 ID 之外的字段或停用规则，都不会在下次启动被补回或覆盖。

> **不要删除或重置 `defaults.json` 或 `rules.json` 来“恢复默认规则”**：本版没有受支持的“恢复默认规则”入口。只删除 `defaults.json` 而保留 `rules.json` 只会补写标记，不会重放默认规则；只删除 `rules.json` 而保留标记时规则列表为空且不会补导；只有两个文件都不存在才会按首次运行导入四条默认规则，且此前用户自建的规则不会因此恢复。需要哪条默认规则请在界面手工新建。
>
> 同理，AI 协助安装时不要手工覆盖 `rules.json`，也不要把本机的 `rules.json`、命中记录、日志复制到别的机器；只启动 Tenon，让应用自己完成首次导入。

### 3.3 JSON 损坏与恢复

应用读取到无法解析的 JSON 时不会删除原文件，而是把原文件改名为同目录下的 `<原文件名>.corrupt-<Unix 毫秒时间戳>` 并记录警告日志：

| 损坏的文件 | 应用行为 | 恢复建议 |
|---|---|---|
| `defaults.json`（导入标记） | 隔离为 `defaults.json.corrupt-<时间戳>`，并立即写回有效的 `{"version":1}` 标记；**不重放默认规则**，`rules.json` 不变。 | 无需处理；标记已自动修复。坏文件仅留作排查，可手动删除。 |
| `rules.json`（规则） | 隔离为 `rules.json.corrupt-<时间戳>`；若 `defaults.json` 标记仍存在，启动会跳过默认导入，规则列表为空。 | 退出 Tenon，人工检查隔离文件并修好 JSON，复制回 `rules.json`（不要直接改名覆盖正在写入的文件），再启动。若标记也缺失，隔离后规则文件已不存在，会被视为首次运行并导入四条默认规则；要恢复自己的规则须先修好隔离文件再启动。 |

此行为有单元测试覆盖，位于 `src-tauri/src/legionauto/store.rs`：`corrupt_defaults_marker_does_not_revive_deleted_default_rules`、`invalid_json_is_quarantined_instead_of_blocking_startup`、`default_rules_merge_once_without_overwriting_or_reviving`、`existing_marker_never_reimports_deleted_defaults_after_version_bump`、`versionless_existing_marker_is_repaired_without_importing_defaults`、`missing_marker_with_existing_rules_does_not_import_defaults`，以及内置规则结构检查 `bundled_default_rules_are_stable_and_public`。

### 3.4 已停用的 `run` 动作

本版**不执行任何规则中的 `run` 动作**（无论当前是否以管理员身份运行）；界面保存含 `run` 动作的规则会被拒绝。旧规则里的 `run` 动作会被保留，但执行时只报告已停用；在界面重新保存这类规则前必须先删除该 `run` 动作。不要手工把 `run` 规则写回 `rules.json`，也不要重新启用管理员进程执行用户可写命令的能力。

## 4. KbdLightService：外部依赖与实装限制

- **Tenon 不包含、不安装、不更新 KbdLightService**。仓库里的 `integrations/kbd-light-service/` 只是针对既有服务的补丁参考与回归测试，不是安装器；没有该服务时不要自动安装第三方服务，先告知用户外接键盘灯不可用。性能模式、TunnelDeck 等其它功能不依赖它。
- Tenon 仅通过回环 TCP `127.0.0.1:3820` 访问本机服务：`GET /api/state`（读取超时 650ms）与 `POST /api/set`（写入超时 5000ms），不会访问局域网或远程地址；不要把该服务暴露到非回环地址。
- 仅支持安装了兼容 KbdLightService 的联想 IoT 外接键盘场景，不保证其它品牌或其它键盘服务的兼容性。读取状态要求 `state.brightness` 为 0–4 的整数、存在 `state.effectId`；亮灯状态由 `effectId != 0 && brightness > 0` 推断。KbdLightService 报告的是控制器状态，不是物理亮度测量值。
- 设置灯光时 Tenon 发送 `{"effect":"常亮"或"关闭","brightness":<1–4 或 0>,"speed":5}`，开启亮度取 Tenon 设置 1–4（默认 3），关闭时为 0。只有响应 `ok=true`、`state.effectId` 与 `state.brightness` 均与目标一致，并且 `report` 精确等于目标 8 字节串时才视为成功：开启为 `07 01 05 <两位十六进制亮度> 08 f8 e7 1c`，关闭为 `07 00 05 00 07 00 00 00`；校验不通过时报错「键盘服务未确认目标灯效或亮度」，不会把未确认的设置当作成功。
- 若目标机已有 KbdLightService 且其 IoT 响应格式不兼容：

  1. 先备份目标文件。
  2. 比较目标 `src/transport.js` 与仓库 `integrations/kbd-light-service/src/transport.js` 补丁；不要静默覆盖未知分支或不同版本。
  3. 应用补丁后运行 `node tests/iot-response.mjs`（在 `integrations/kbd-light-service/` 目录下）。
  4. 重启服务，再在 Tenon 的 LegionAuto 页面检查键盘灯状态。
- 若目标机没有该服务，文档到此为止：告知用户缺少外接键盘灯能力，不要自行下载或安装第三方服务。

## 5. 升级后的验证清单

- 关于页/文件版本显示 **1.2.0**；运行中的进程路径与安装目录一致。
- 普通启动不弹 UAC；LegionAuto 页点「以管理员身份重启」并同意 UAC 后旧进程退出、新管理员进程接管；取消 UAC 时旧窗口仍在。
- 管理员模式下尝试在 TunnelDeck 启动隧道会得到暂停提示；退出后普通启动可恢复。
- 重复普通启动只出现一个进程，已有窗口被恢复并聚焦（已有实例为 `FORUI_HIDDEN=1` 时不显示但会恢复/聚焦）；不同 Windows 登录会话可各有一个实例。
- 首次启动（`defaults.json` 与 `rules.json` 都不存在）后 `%APPDATA%\com.forui.tauri\legionauto\rules.json` 含四条默认规则，`defaults.json` 为 `{"version":1}`。
- 删除一条默认规则后重启，该规则不复活；把 `defaults.json` 改成非法 JSON 后启动，出现 `defaults.json.corrupt-<时间戳>`、标记被修复且被删规则不复活；只删 `defaults.json` 后重启会补写标记且不补导。
- 应用设置开启「开机自启」后 HKCU `Run` 的 `Tenon` 值为 `"<当前 exe>" --autostart`，关闭后该值删除；TunnelDeck 开启登录启动后同键出现 `ForuiDesktop`，值为 `"<当前 exe>" --tray`，关闭后删除；卸载会删除 `Tenon` 与 `ForuiDesktop` 两个自启值，并尽力删除旧计划任务 `LegionAuto_Tray`、`Tenon_Autostart`、`Tenon_TunnelDeck_Autostart`（成功与否取决于权限与任务是否存在，不阻塞卸载）。
- 锁屏/解锁后性能模式动作生效；配置了 KbdLightService 时键盘灯动作生效，未配置时仅键盘灯相关动作不可用。
- 历史页切换到不同日期时，表格行数、模式筛选选项和「最近一条」只反映所选日期，其它日期已有事件不参与重算。
- 日志中没有持续的配置读取或服务连接错误。

## 6. 安全约束

- 不要提交 token、cloudflared 凭据、账号密码或个人规则命中记录。
- 不要重新启用管理员进程执行用户可写任意的 `run` 动作。
- 不要把 KbdLightService 暴露到非回环地址。
- 发布前按仓库 [AGENTS.md](../AGENTS.md) 运行 Rust 测试、TypeScript 类型检查和 release 构建，并在真机核对第 5 节（本轮只做了源码核对与单元测试，未构建或运行安装包）。
