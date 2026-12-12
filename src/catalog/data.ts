/**
 * 组件/页面目录（给人看的清单，不是运行时数据）。
 * 用途：下一个 AI 或新同事打开仓库时，先看这里判断"哪些能直接用、哪些能删"。
 * 维护约定：新增/删除 src/components 下可复用件或 src/pages 下页面时，同步增删本文件条目；
 *          `use` 写"什么场景该用它"，`remove` 写"什么情况下可以安全删掉"。
 * 状况说明：status 只取 "core" | "keep" | "demo"——core 是业务骨架，keep 是推荐保留的范式，
 *          demo 是纯演示可随时删的样例。
 */

export const entries = [
  {
    name: "DataTable",
    kind: "component",
    file: "src/components/data-table/data-table.tsx",
    status: "keep",
    use: "需要点击表头排序、批量选择、空/加载/错误三态的列表；列由列定义数组驱动，不绑定具体业务字段",
    remove: "产品只剩简单只读列表时，删掉本文件、同目录组件与 data-table 页即可，不牵连其他模块",
  },
  {
    name: "TableToolbar",
    kind: "component",
    file: "src/components/data-table/table-toolbar.tsx",
    status: "keep",
    use: "表格顶部的搜索框 + 筛选控件 + 右侧操作按钮 + 可折叠列显隐面板",
    remove: "页面改用别的搜索/筛选布局，或不再有表格时，可删除",
  },
  {
    name: "TablePagination",
    kind: "component",
    file: "src/components/data-table/table-pagination.tsx",
    status: "keep",
    use: "需要中文分页文案（共 N 条、第 x–y 条）与 10/20/50 每页切换的列表",
    remove: "数据量固定、不提供分页时，删除本文件并去掉 data-table 页的 footer 引用",
  },
  {
    name: "BulkBar",
    kind: "component",
    file: "src/components/data-table/bulk-bar.tsx",
    status: "keep",
    use: "多选后出现的页内批量操作条（不是浮层），表格与任务队列共用",
    remove: "产品不需要多选批量操作时，删除本文件并移除页面的 selected 状态",
  },
  {
    name: "Field",
    kind: "component",
    file: "src/components/form/field.tsx",
    status: "keep",
    use: "统一字段的标签、必填星号、灰色提示与内联错误（role=alert），并通过 context 把 id/aria 注入控件",
    remove: "全站改用 react-hook-form 等表单库的 FormField 后可整体替换",
  },
  {
    name: "ValidatedInput",
    kind: "component",
    file: "src/components/form/validated-input.tsx",
    status: "keep",
    use: "文本/数字/日期/时间等单行输入，自动继承 Field 的错误态、红框与 aria 关联；支持异步校验 loading",
    remove: "不再使用 Field 体系时可删除，但需要自己保证 aria-invalid 与错误文案的关联",
  },
  {
    name: "PasswordInput",
    kind: "component",
    file: "src/components/form/password-input.tsx",
    status: "keep",
    use: "登录/注册/改密等需要临时查看明文的密码框，带显示切换与无障碍名称",
    remove: "产品没有密码输入（例如纯扫码登录）时，删除本文件",
  },
  {
    name: "TagInput",
    kind: "component",
    file: "src/components/form/tag-input.tsx",
    status: "keep",
    use: "技能/兴趣/标签这类数量不定、允许自定义的多选输入；回车添加、退格删除、可点选常用标签",
    remove: "多选改成固定枚举复选组后可删除，改用 Checkbox 组",
  },
  {
    name: "validators",
    kind: "util",
    file: "src/components/form/validators.ts",
    status: "keep",
    use: "无依赖的校验函数集合：必填、长度、数值范围、邮箱/手机正则、列表数量，可 compose 串联",
    remove: "表单改用 zod 等 schema 校验后可删除，但建议保留同等中文错误文案",
  },
  {
    name: "数据表格页",
    kind: "page",
    file: "src/pages/data-table-page.tsx",
    status: "keep",
    use: "复杂表格的参考实现：200 行 mock、列显隐、三态排序、状态筛选、分页、行选择与批量改状态",
    remove: "产品不需要复杂表格时，删除本页与 data-table 目录，并从路由注册中移除",
  },
  {
    name: "表单页",
    kind: "page",
    file: "src/pages/form-page.tsx",
    status: "keep",
    use: "表单完整范式：11 类字段、同步+异步校验、内联错误、未保存提示条、提交中与成功态",
    remove: "产品没有复杂表单时删除；简单的两三个输入不值得复制这套结构",
  },
  {
    name: "任务队列页",
    kind: "page",
    file: "src/pages/tasks-page.tsx",
    status: "keep",
    use: "长任务的进度条、状态徽标、内联日志（最多 200 行、自动滚动开关）、批量暂停与取消确认条",
    remove: "产品没有后台长任务时删除；定时器与清理逻辑可单独参考",
  },
  {
    name: "状态样例页",
    kind: "page",
    file: "src/pages/states-page.tsx",
    status: "keep",
    use: "加载/空/错误/无权限/离线五种状态的文案与恢复按钮参考，新页面先对照这里再写",
    remove: "团队已有统一状态组件库后删除本页，把说明并入组件注释",
  },
] as const;
