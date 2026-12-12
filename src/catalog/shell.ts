/**
 * Catalog entries for the information-architecture pages.
 *
 * Every `src/catalog/*.ts` file exports one `entries` array with the same
 * shape. `src/pages/catalog-page.tsx` renders them, and
 * `tools/gen-catalog.mjs` turns them into COMPONENTS.md / KEEP-OR-DELETE.md.
 *
 * Rules of thumb for the three states:
 *   core  — foundation of the shell; deleting it breaks the app.
 *   keep  — a real feature (or a working example) worth keeping.
 *   demo  — sample content that exists to be copied or deleted.
 */

export interface CatalogEntry {
  /** Human-readable label shown in the list and in the generated table. */
  name: string;
  /** `page` for routable pages, `component` for everything else. */
  kind: "page" | "component" | string;
  /** Repository-relative path, e.g. `src/pages/catalog-page.tsx`. */
  file: string;
  /** core / keep / demo (unknown values are still displayed verbatim). */
  status: "core" | "keep" | "demo" | string;
  /** What it is for — the sentence the next AI reads before reusing it. */
  use: string;
  /** When it is safe to delete. Empty means "never delete this". */
  remove: string;
}

export const entries: CatalogEntry[] = [
  {
    name: "组件清单页",
    kind: "page",
    file: "src/pages/catalog-page.tsx",
    status: "core",
    use: "汇总全仓页面/组件的用途、状态与删留建议；带搜索、demo/可删筛选、路径复制与页面跳转。",
    remove: "不要删。这是「下次 AI 一眼看懂用哪些、删哪些」的入口页，删掉就等于丢掉清单。",
  },
  {
    name: "帮助页",
    kind: "page",
    file: "src/pages/help-page.tsx",
    status: "keep",
    use: "快捷键表、常见问题、复制诊断信息、版本与许可；新手与排障的第一站。",
    remove: "保留。只有当你已把快捷键与 FAQ 合并进别的页面时才可删，并同步删掉侧栏入口。",
  },
  {
    name: "通知中心页",
    kind: "page",
    file: "src/pages/notifications-page.tsx",
    status: "keep",
    use: "把 logs.ts 的运行日志按通知样式展示：未读/已读、级别筛选、全部已读、页内清空确认。",
    remove: "保留。它只读日志缓冲，不写业务数据；若要精简示例，可连同日志订阅一起删。",
  },
  {
    name: "全局搜索页（示例）",
    kind: "page",
    file: "src/pages/search-page.tsx",
    status: "demo",
    use: "演示全局搜索的实现：输入即搜（150ms 防抖）、页面/设置/日志分组、↑↓ + Enter 跳转、命中高亮；正式搜索入口是 Ctrl+K 命令面板。",
    remove: "示例页，可删。命令面板（Ctrl+K）已覆盖日常检索；要精简示例时删掉本页与侧栏示例分组里的入口即可。",
  },
  {
    name: "清单生成脚本",
    kind: "component",
    file: "tools/gen-catalog.mjs",
    status: "core",
    use: "读取 src/catalog/*.ts，断言条目数一致后生成 COMPONENTS.md 与 KEEP-OR-DELETE.md。",
    remove: "不要删。改了 catalog 条目后必须重跑；文档过期会误导下一个 AI。",
  },
  {
    name: "catalog 条目模块",
    kind: "component",
    file: "src/catalog/shell.ts",
    status: "core",
    use: "本批四个页面的清单条目；格式与 src/catalog/data.ts、components.ts 一致，供清单页与生成脚本读取。",
    remove: "不要删。页面仍在时删掉它会让清单页缺少这几项，也会让生成脚本的条目数对不上。",
  },
];
