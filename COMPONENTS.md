# 组件与页面清单

> 本文件由 `tools/gen-catalog.mjs` 从 `src/catalog/*.ts` 自动生成，请勿手改。
> 改条目后运行 `node tools/gen-catalog.mjs`；页面/组件的代码改动不会自动改这里，状态要人工维护。

统计：共 **52** 条 · core **13** · keep **35** · demo **4**；来源 4 个文件。

## 页面（可路由）

页面文件放在 `src/pages/*-page.tsx`，导出 `route` 即自动进入侧栏与命令面板；本表按状态排序。

| 名称 | 状态 | 文件 | 用途 | 何时删 |
| --- | --- | --- | --- | --- |
| 组件清单页 | core · 地基 | `src/pages/catalog-page.tsx` | 汇总全仓页面/组件的用途、状态与删留建议；带搜索、demo/可删筛选、路径复制与页面跳转。 | 不要删。这是「下次 AI 一眼看懂用哪些、删哪些」的入口页，删掉就等于丢掉清单。 |
| 帮助页 | keep · 保留 | `src/pages/help-page.tsx` | 快捷键表、常见问题、复制诊断信息、版本与许可；新手与排障的第一站。 | 保留。只有当你已把快捷键与 FAQ 合并进别的页面时才可删，并同步删掉侧栏入口。 |
| 表单页 | keep · 保留 | `src/pages/form-page.tsx` | 表单完整范式：11 类字段、同步+异步校验、内联错误、未保存提示条、提交中与成功态 | 产品没有复杂表单时删除；简单的两三个输入不值得复制这套结构 |
| 任务队列页 | keep · 保留 | `src/pages/tasks-page.tsx` | 长任务的进度条、状态徽标、内联日志（最多 200 行、自动滚动开关）、批量暂停与取消确认条 | 产品没有后台长任务时删除；定时器与清理逻辑可单独参考 |
| 数据表格页 | keep · 保留 | `src/pages/data-table-page.tsx` | 复杂表格的参考实现：200 行 mock、列显隐、三态排序、状态筛选、分页、行选择与批量改状态 | 产品不需要复杂表格时，删除本页与 data-table 目录，并从路由注册中移除 |
| 通知中心页 | keep · 保留 | `src/pages/notifications-page.tsx` | 把 logs.ts 的运行日志按通知样式展示：未读/已读、级别筛选、全部已读、页内清空确认。 | 保留。它只读日志缓冲，不写业务数据；若要精简示例，可连同日志订阅一起删。 |
| 状态样例页 | keep · 保留 | `src/pages/states-page.tsx` | 加载/空/错误/无权限/离线五种状态的文案与恢复按钮参考，新页面先对照这里再写 | 团队已有统一状态组件库后删除本页，把说明并入组件注释 |
| 全局搜索页（示例） | demo · 示例 | `src/pages/search-page.tsx` | 演示全局搜索的实现：输入即搜（150ms 防抖）、页面/设置/日志分组、↑↓ + Enter 跳转、命中高亮；正式搜索入口是 Ctrl+K 命令面板。 | 示例页，可删。命令面板（Ctrl+K）已覆盖日常检索；要精简示例时删掉本页与侧栏示例分组里的入口即可。 |

## 组件与基础设施

组件来自 `src/components/**`、`src/lib/**` 与 `tools/`；**core 行不要删**，demo 行可按「何时删」直接删。

| 名称 | 状态 | 文件 | 用途 | 何时删 |
| --- | --- | --- | --- | --- |
| 清单生成脚本 | core · 地基 | `tools/gen-catalog.mjs` | 读取 src/catalog/*.ts，断言条目数一致后生成 COMPONENTS.md 与 KEEP-OR-DELETE.md。 | 不要删。改了 catalog 条目后必须重跑；文档过期会误导下一个 AI。 |
| Badge | core · 地基 | `src/components/ui/badge.tsx` | 给状态、分类、数量加一个小标签（运行中 / 3 条 / beta） | 不要删。状态色与页面 status 徽标共用同一套 variant |
| Button | core · 地基 | `src/components/ui/button.tsx` | 所有点击动作的主入口；按语义选 default / secondary / outline / ghost / destructive | 不要删。任何交互都从这里取按钮，删掉会导致全站按钮样式分裂 |
| Card | core · 地基 | `src/components/ui/card.tsx` | 把一组相关信息收进带圆角与轻阴影的容器（概览块、设置组） | 不要删。页面分块都依赖它的圆角/背景，删掉会迫使每处重写容器样式 |
| catalog 条目模块 | core · 地基 | `src/catalog/shell.ts` | 本批四个页面的清单条目；格式与 src/catalog/data.ts、components.ts 一致，供清单页与生成脚本读取。 | 不要删。页面仍在时删掉它会让清单页缺少这几项，也会让生成脚本的条目数对不上。 |
| Input | core · 地基 | `src/components/ui/input.tsx` | 单行文本输入（搜索、名称、数字、日期/时间控件的基础样式） | 不要删。DatePicker / TimePicker / 搜索框都复用它的边框与焦点样式 |
| Select | core · 地基 | `src/components/ui/select.tsx` | 选项较少且无需搜索的单选下拉（主题、语言、状态） | 不要删。选项超过 8 个时改用 Combobox，但简单单选仍走这里 |
| Separator | core · 地基 | `src/components/ui/separator.tsx` | 分隔同层级内容（横向分割线、纵向隔开按钮组） | 不要删。删了只能到处手写 h-px bg-border，宽度与对比度会漂移 |
| Slider | core · 地基 | `src/components/ui/slider.tsx` | 在一个区间内连续取值（缩放、阈值、音量），也支持双端 range | 不要删。缩放与字体设置页直接使用它 |
| Switch | core · 地基 | `src/components/ui/switch.tsx` | 立即生效的二元开关（启用、跟随系统、只看 demo） | 不要删。设置页与工具条的开关都依赖它 |
| Toast | core · 地基 | `src/components/ui/sonner.tsx` | 操作完成后的轻量全局反馈，经 notify() 调用，3–5 秒自动消失 | 不要删。App 根部已挂 Toaster，删掉会让所有 notify 调用失效 |
| Tooltip | core · 地基 | `src/components/ui/tooltip.tsx` | 图标按钮等无文字控件在悬停时补充说明 | 不要删。App 根部已提供 TooltipProvider，外壳与图标按钮都在用 |
| 启动设置状态源（开机自启 / 静默启动到托盘） | keep · 保留 | `src/lib/startup-settings.ts` | 设置页「启动」分组的状态来源：封装 invoke settings_get / settings_set_autostart / settings_set_silent，切换时乐观更新、失败回滚并给出行内提示；非 Tauri 环境或命令尚未就绪时降级为「不可用 / 读取失败」，不抛未捕获错误、不让设置页崩掉。 | 保留。它只依赖 @tauri-apps/api/core 与设置页；若产品删掉开机自启/静默启动需求，需同时删掉设置页「启动」分组、src/lib/ui-focus.ts 的 autostart 与 silentStart 两个 key、本条目，并重跑 node tools/gen-catalog.mjs。 |
| Alert | keep · 保留 | `src/components/ui/alert.tsx` | 页内常驻提示（信息/成功/警告/危险），不消失、不遮挡内容 | 若所有提示统一改成 Toast 且没有常驻说明需求，可删 |
| Avatar | keep · 保留 | `src/components/ui/avatar.tsx` | 显示用户或团队头像，无图时回退首字母；AvatarGroup 用于成员堆叠 | 若产品没有账号/成员概念，或只显示纯文本用户名，可连同 demo 一起删 |
| Breadcrumb | keep · 保留 | `src/components/ui/breadcrumb.tsx` | 展示「首页 / 列表 / 详情」层级并支持一键回跳 | 若产品只有一层页面、没有详情层级，可删 |
| BulkBar | keep · 保留 | `src/components/data-table/bulk-bar.tsx` | 多选后出现的页内批量操作条（不是浮层），表格与任务队列共用 | 产品不需要多选批量操作时，删除本文件并移除页面的 selected 状态 |
| Checkbox | keep · 保留 | `src/components/ui/checkbox.tsx` | 多选与批量操作（选中若干行、勾选同意项） | 若所有多选都被 Switch 或 Select multiple 取代，可删 |
| Combobox | keep · 保留 | `src/components/ui/combobox.tsx` | 长列表里按关键字搜索再单选（城市、成员、数据源） | 若全站只有简单 Select、没有可搜索下拉，可连同本组件删掉 |
| DataTable | keep · 保留 | `src/components/data-table/data-table.tsx` | 需要点击表头排序、批量选择、空/加载/错误三态的列表；列由列定义数组驱动，不绑定具体业务字段 | 产品只剩简单只读列表时，删掉本文件、同目录组件与 data-table 页即可，不牵连其他模块 |
| DatePicker | keep · 保留 | `src/components/ui/date-picker.tsx` | 按日期筛选或排期，调用原生日期面板、样式与 Input 一致 | 若没有任何按日期筛选的需求，可删 |
| Empty | keep · 保留 | `src/components/ui/empty.tsx` | 空状态占位（暂无数据 / 无搜索结果 / 未选中），带一个下一步操作 | 若所有列表都有数据兜底、永不出现空态，可删 |
| Field | keep · 保留 | `src/components/form/field.tsx` | 统一字段的标签、必填星号、灰色提示与内联错误（role=alert），并通过 context 把 id/aria 注入控件 | 全站改用 react-hook-form 等表单库的 FormField 后可整体替换 |
| Pagination | keep · 保留 | `src/components/ui/pagination.tsx` | 长列表分页，页码与上下页，自动折叠省略号 | 若列表永远一次加载完或改为无限滚动，可删 |
| PasswordInput | keep · 保留 | `src/components/form/password-input.tsx` | 登录/注册/改密等需要临时查看明文的密码框，带显示切换与无障碍名称 | 产品没有密码输入（例如纯扫码登录）时，删除本文件 |
| Progress | keep · 保留 | `src/components/ui/progress.tsx` | 展示已知进度（线性 + 环形）或未知进度的不确定态 | 若产品没有任何耗时任务/进度反馈，可删 |
| Resizable | keep · 保留 | `src/components/ui/resizable.tsx` | 可拖拽的两栏布局（列表/详情、代码/预览），方向键可微调 | 若布局都是固定 grid、没有可调分栏需求，可删 |
| ScrollArea | keep · 保留 | `src/components/ui/scroll-area.tsx` | 固定高度的局部滚动区（日志、候选列表），不撑破卡片 | 若全站只有页面级滚动、没有局部滚动区，可删 |
| Segmented | keep · 保留 | `src/components/ui/segmented.tsx` | 2–5 个互斥视图/时间范围的横向切换，比下拉少一次点击 | 若同页已有 Tabs 或 Select 覆盖同样场景且没有新的使用点，可删 |
| Sheet | keep · 保留 | `src/components/ui/sheet.tsx` | 页内右侧抽屉（无遮罩），列表旁边看详情/编辑 | 若没有任何临时详情面板需求（都用独立页面），可删 |
| SplitButton | keep · 保留 | `src/components/ui/split-button.tsx` | 主操作 + 变体操作合成一组（保存 / 另存为 / 导出） | 若没有「主操作带变体」的场景，可删 |
| Stepper | keep · 保留 | `src/components/ui/stepper.tsx` | 多步骤流程的进度与回跳（配置向导、导入流程） | 若没有分步向导、都是单页表单，可删 |
| TablePagination | keep · 保留 | `src/components/data-table/table-pagination.tsx` | 需要中文分页文案（共 N 条、第 x–y 条）与 10/20/50 每页切换的列表 | 数据量固定、不提供分页时，删除本文件并去掉 data-table 页的 footer 引用 |
| TableToolbar | keep · 保留 | `src/components/data-table/table-toolbar.tsx` | 表格顶部的搜索框 + 筛选控件 + 右侧操作按钮 + 可折叠列显隐面板 | 页面改用别的搜索/筛选布局，或不再有表格时，可删除 |
| Tabs | keep · 保留 | `src/components/ui/tabs.tsx` | 同一实体下的多块内容切换（概览/配置/日志） | 若页面都能用纵向分区一次展示完，可删 |
| TagInput | keep · 保留 | `src/components/ui/tag-input.tsx` | 输入多个关键词/标签（过滤条件、订阅主题），回车成标签 | 若筛选只接受单个文本或固定多选，可删 |
| TagInput | keep · 保留 | `src/components/form/tag-input.tsx` | 技能/兴趣/标签这类数量不定、允许自定义的多选输入；回车添加、退格删除、可点选常用标签 | 多选改成固定枚举复选组后可删除，改用 Checkbox 组 |
| Textarea | keep · 保留 | `src/components/ui/textarea.tsx` | 多行文本（说明、备注、日志粘贴），与 Input 同一套边框 | 若全站没有超过一行的文本输入，可删 |
| TimePicker | keep · 保留 | `src/components/ui/time-picker.tsx` | 按时间点筛选/排期，支持分钟步进与最小/最大时间 | 若没有按时间点配置的需求，可删 |
| ValidatedInput | keep · 保留 | `src/components/form/validated-input.tsx` | 文本/数字/日期/时间等单行输入，自动继承 Field 的错误态、红框与 aria 关联；支持异步校验 loading | 不再使用 Field 体系时可删除，但需要自己保证 aria-invalid 与错误文案的关联 |
| validators | keep · 保留 | `src/components/form/validators.ts` | 无依赖的校验函数集合：必填、长度、数值范围、邮箱/手机正则、列表数量，可 compose 串联 | 表单改用 zod 等 schema 校验后可删除，但建议保留同等中文错误文案 |
| ContextMenu | demo · 示例 | `src/components/ui/context-menu.tsx` | 右键唤出上下文操作，绝对定位、点击外部关闭 | 示例性质；若列表操作都已放到行尾按钮/下拉，可连同 demo 删掉 |
| HoverCard | demo · 示例 | `src/components/ui/hover-card.tsx` | 悬停/聚焦后浮出的补充信息卡（成员概要、链接预览） | 示例性质；若信息都能放进行内、没有悬浮预览需求，可删 |
| Skeleton | demo · 示例 | `src/components/ui/skeleton.tsx` | 加载中的占位骨架，保持布局不跳动（仅透明度脉冲） | 若数据都是本地同步读取、不存在加载态，可连同 demo 删掉 |

## 统计（按源文件）

| 源文件 | 条目数 | core | keep | demo |
| --- | --- | --- | --- | --- |
| `src\catalog\components.ts` | 32 | 10 | 19 | 3 |
| `src\catalog\data.ts` | 13 | 0 | 13 | 0 |
| `src\catalog\settings.ts` | 1 | 0 | 1 | 0 |
| `src\catalog\shell.ts` | 6 | 3 | 2 | 1 |

_清单是给下一个 AI 的入口：先读本表，再读 `KEEP-OR-DELETE.md` 决定删留。_
