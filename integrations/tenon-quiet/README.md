# Tenon Quiet

本机可选的锁屏执行器。规则页的「锁屏节能与鼠标屏蔽」控制同一条 session-lock 规则。默认模板由 src-tauri/defaults/legionauto-rules.json 提供。只有 Program Files 下存在 TenonQuiet/rule-v1.ready 时才执行一次追加导入，quiet-import-v1.json 记录导入完成。不得用模板覆盖现有 rules.json。

现有 TenonQuiet-Session 任务以用户交互令牌运行，触发时只读取当前用户的 rules.json 和 state.json。按顺序匹配启用的锁屏规则，遇到独占规则即停止。启用 lock-quiet 才在锁屏时应用。解锁恢复无条件执行，Tenon 关闭或暂停也不影响恢复。任务不接收规则中的程序、命令或设备路径。Tenon 收到近期 locked.ok 才记录成功。关闭规则或删除后，下次锁屏不再应用。

本机依赖受保护的 C:\Program Files\TenonQuiet 目录、管理员预置的 mice.txt（按行保存鼠标 HID 实例 ID，顺序须与状态文件一致）、Tenon Quiet 电源方案、已安装的会话任务。不要把本机设备清单或用户配置提交仓库。新机器需要独立配置这些依赖。更换接收器或 USB 端口后需重新核对实例 ID。仅在解锁且状态文件已清除后更换清单。

用 .NET Framework 4 的 64 位 csc 编译 Quiet.cs，引用 System.Web.Extensions.dll，目标 winexe。用 check 加测试配置目录可离线验证匹配逻辑，退出码 0 表示命中，2 表示不命中。probe 只检查会话和设备。restore 恢复鼠标和电源，不修改规则。不要把管理权限的任务指向可由普通用户写入的路径。
