# Tenon 仓库协作与安装约定

## 目标

本仓库是 Tenon 榫卯三合一桌面应用：应用骨架、TunnelDeck 与 LegionAuto。协助用户拉取、构建、安装或发布时，必须保留用户配置，并遵守下列可验证规则。

## 安装与规则

- 安装仓库构建或 GitHub Release 时，优先启动 Tenon 完成默认规则导入；不要手工覆盖用户已有的 `%APPDATA%\com.forui.tauri\legionauto\rules.json`。
- 默认规则唯一来源是 `src-tauri/defaults/legionauto-rules.json`。应用按固定 ID 只补缺失项，同 ID 用户规则不覆盖。
- 默认规则只导入一次。用户删除默认规则后，不得在后续启动时恢复；不要删除或重置 `defaults.json` 来强制重新导入，除非用户明确要求。
- 不要复制个人 `lastHitAt`、日志、事件历史、cloudflared 凭据、token、密码或任何密钥到仓库、Release 或安装包。
- 若用户要求验证规则导入，启动应用后检查 `defaults.json` 和规则页面；不要通过改写用户规则文件来伪造结果。
- 完整安装说明见 `docs/INSTALL.md`。

## LegionAuto 安全

- Tenon 默认通过已登记的高权限自启任务或 UAC 以管理员身份运行；任务不可用时退回一次 UAC，拒绝或失败时保留普通权限实例并继续运行。
- 不得从用户可写 `rules.json` 执行任意程序；旧 `run` 动作保持不可执行。
- 性能模式切换必须读回目标模式；外接键盘灯必须由 KbdLightService 返回匹配的灯效、亮度和报告后才算成功。
- 管理员会话可以正常使用 TunnelDeck。cloudflared 的手动启动、自启、重连和版本探测必须通过 `tunneldeck::limited` 以当前桌面会话的中等完整性令牌执行；不得直接继承 Tenon 的高完整性令牌。降权或完整性读回失败时必须报错，不得回退为管理员执行。
- KbdLightService 只允许通过 `127.0.0.1` 调用，不得改为监听公网或局域网地址。
- 仓库内 `integrations/kbd-light-service/` 是补丁参考，不是自动安装器。目标机没有该服务时，不得擅自安装第三方代码；已有不同版本时先备份、比较并运行测试。

## TunnelDeck

- 不得把 cloudflared 凭据写入日志、错误消息、导出的普通 JSON 或 Git。
- 导入配置必须保持 catch-all、重复路由、无效路由和旧备份的既有兼容行为。
- 修改进程管理、端口探测或重连逻辑后，必须运行 Rust 测试。

## 构建与发布

- 发布前运行：`cargo test --all-targets`（在 `src-tauri/`）、`npm run typecheck`、`npm run build` 和 `npm run tauri build`。
- 版本号必须在 `package.json`、`package-lock.json`、`src-tauri/Cargo.toml`、`src-tauri/Cargo.lock` 与 `src-tauri/tauri.conf.json` 保持一致。
- 发布资产至少包含 NSIS x64 安装包；发布说明必须注明 Tenon 默认管理员运行、cloudflared 以中等完整性运行、默认规则的一次性导入行为，以及旧 `run` 动作已停用。
- 推送前检查 `git diff --check`、完整 diff 和待提交文件，确认没有密钥、构建缓存、用户数据或无关文件。

## 停止条件

- 发现凭据、个人数据或管理员提权路径时立即停止发布，先移除风险并重新审查。
- 构建或测试失败时先按原始错误定位，不得通过跳过测试、关闭安全检查或删除用户配置来“完成”发布。
