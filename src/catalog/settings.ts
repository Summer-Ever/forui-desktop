/**
 * 系统/桌面能力类设置项的目录条目（给人看的清单，不是运行时数据）。
 * 维护约定：新增或删除「设置」页里由原生能力支撑的分组/开关时，同步增删本文件条目；
 *          `use` 写"它解决什么场景"，`remove` 写"什么时候可以安全删掉"。
 */

export const entries = [
  {
    name: "启动设置状态源（开机自启 / 静默启动到托盘）",
    kind: "component",
    file: "src/lib/startup-settings.ts",
    status: "keep",
    use:
      "设置页「启动」分组的状态来源：封装 invoke settings_get / settings_set_autostart / " +
      "settings_set_silent，切换时乐观更新、失败回滚并给出行内提示；非 Tauri 环境或命令尚未就绪时" +
      "降级为「不可用 / 读取失败」，不抛未捕获错误、不让设置页崩掉。",
    remove:
      "保留。它只依赖 @tauri-apps/api/core 与设置页；若产品删掉开机自启/静默启动需求，" +
      "需同时删掉设置页「启动」分组、src/lib/ui-focus.ts 的 autostart 与 silentStart 两个 key、本条目，并重跑 node tools/gen-catalog.mjs。",
  },
];