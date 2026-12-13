/**
 * 组件目录（单一事实来源）。
 *
 * 页面 src/pages/components-page.tsx 从这里渲染画廊；改动组件时先改这里，
 * 再改页面里的演示，两边的条目数必须一致。
 *
 * status 含义沿用 page-meta：
 *   core — 产品骨架，删掉会破坏布局或表单
 *   keep — 常规脚手架，除非整个场景消失否则保留
 *   demo — 示例性质，确认没人用即可删
 */

export type ComponentStatus = "core" | "keep" | "demo";

export type ComponentCategory =
  | "基础"
  | "表单"
  | "反馈"
  | "导航"
  | "数据展示"
  | "布局";

export interface ComponentEntry {
  name: string;
  kind: "component";
  /** 相对仓库根的路径，方便直接打开文件。 */
  file: string;
  status: ComponentStatus;
  category: ComponentCategory;
  /** 一句话：什么场景用它。 */
  use: string;
  /** 一句话：什么条件下可以删。 */
  remove: string;
}

export const CATEGORY_ORDER: readonly ComponentCategory[] = [
  "基础",
  "表单",
  "反馈",
  "导航",
  "数据展示",
  "布局",
];

export const STATUS_LABELS: Record<ComponentStatus, string> = {
  core: "核心骨架，不要删",
  keep: "常规保留，场景消失再删",
  demo: "示例组件，确认无人使用可删",
};

export const entries = [
  {
    name: "Button",
    kind: "component",
    file: "src/components/ui/button.tsx",
    status: "core",
    category: "基础",
    use: "所有点击动作的主入口；按语义选 default / secondary / outline / ghost / destructive",
    remove: "不要删。任何交互都从这里取按钮，删掉会导致全站按钮样式分裂",
  },
  {
    name: "Badge",
    kind: "component",
    file: "src/components/ui/badge.tsx",
    status: "core",
    category: "基础",
    use: "给状态、分类、数量加一个小标签（运行中 / 3 条 / beta）",
    remove: "不要删。状态色与页面 status 徽标共用同一套 variant",
  },
  {
    name: "Avatar",
    kind: "component",
    file: "src/components/ui/avatar.tsx",
    status: "keep",
    category: "基础",
    use: "显示用户或团队头像，无图时回退首字母；AvatarGroup 用于成员堆叠",
    remove: "若产品没有账号/成员概念，或只显示纯文本用户名，可连同 demo 一起删",
  },
  {
    name: "Card",
    kind: "component",
    file: "src/components/ui/card.tsx",
    status: "core",
    category: "基础",
    use: "把一组相关信息收进带圆角与轻阴影的容器（概览块、设置组）",
    remove: "不要删。页面分块都依赖它的圆角/背景，删掉会迫使每处重写容器样式",
  },
  {
    name: "Separator",
    kind: "component",
    file: "src/components/ui/separator.tsx",
    status: "core",
    category: "基础",
    use: "分隔同层级内容（横向分割线、纵向隔开按钮组）",
    remove: "不要删。删了只能到处手写 h-px bg-border，宽度与对比度会漂移",
  },
  {
    name: "Input",
    kind: "component",
    file: "src/components/ui/input.tsx",
    status: "core",
    category: "表单",
    use: "单行文本输入（搜索、名称、数字、日期/时间控件的基础样式）",
    remove: "不要删。DatePicker / TimePicker / 搜索框都复用它的边框与焦点样式",
  },
  {
    name: "Textarea",
    kind: "component",
    file: "src/components/ui/textarea.tsx",
    status: "keep",
    category: "表单",
    use: "多行文本（说明、备注、日志粘贴），与 Input 同一套边框",
    remove: "若全站没有超过一行的文本输入，可删",
  },
  {
    name: "Checkbox",
    kind: "component",
    file: "src/components/ui/checkbox.tsx",
    status: "keep",
    category: "表单",
    use: "多选与批量操作（选中若干行、勾选同意项）",
    remove: "若所有多选都被 Switch 或 Select multiple 取代，可删",
  },
  {
    name: "Switch",
    kind: "component",
    file: "src/components/ui/switch.tsx",
    status: "core",
    category: "表单",
    use: "立即生效的二元开关（启用、跟随系统、只看 demo）",
    remove: "不要删。设置页与工具条的开关都依赖它",
  },
  {
    name: "Slider",
    kind: "component",
    file: "src/components/ui/slider.tsx",
    status: "core",
    category: "表单",
    use: "在一个区间内连续取值（缩放、阈值、音量），也支持双端 range",
    remove: "不要删。缩放与字体设置页直接使用它",
  },
  {
    name: "Select",
    kind: "component",
    file: "src/components/ui/select.tsx",
    status: "core",
    category: "表单",
    use: "选项较少且无需搜索的单选下拉（主题、语言、状态）",
    remove: "不要删。选项超过 8 个时改用 Combobox，但简单单选仍走这里",
  },
  {
    name: "Combobox",
    kind: "component",
    file: "src/components/ui/combobox.tsx",
    status: "keep",
    category: "表单",
    use: "长列表里按关键字搜索再单选（城市、成员、数据源）",
    remove: "若全站只有简单 Select、没有可搜索下拉，可连同本组件删掉",
  },
  {
    name: "Segmented",
    kind: "component",
    file: "src/components/ui/segmented.tsx",
    status: "keep",
    category: "表单",
    use: "2–5 个互斥视图/时间范围的横向切换，比下拉少一次点击",
    remove: "若同页已有 Tabs 或 Select 覆盖同样场景且没有新的使用点，可删",
  },
  {
    name: "TagInput",
    kind: "component",
    file: "src/components/ui/tag-input.tsx",
    status: "keep",
    category: "表单",
    use: "输入多个关键词/标签（过滤条件、订阅主题），回车成标签",
    remove: "若筛选只接受单个文本或固定多选，可删",
  },
  {
    name: "DatePicker",
    kind: "component",
    file: "src/components/ui/date-picker.tsx",
    status: "keep",
    category: "表单",
    use: "按日期筛选或排期，调用原生日期面板、样式与 Input 一致",
    remove: "若没有任何按日期筛选的需求，可删",
  },
  {
    name: "TimePicker",
    kind: "component",
    file: "src/components/ui/time-picker.tsx",
    status: "keep",
    category: "表单",
    use: "按时间点筛选/排期，支持分钟步进与最小/最大时间",
    remove: "若没有按时间点配置的需求，可删",
  },
  {
    name: "Alert",
    kind: "component",
    file: "src/components/ui/alert.tsx",
    status: "keep",
    category: "反馈",
    use: "页内常驻提示（信息/成功/警告/危险），不消失、不遮挡内容",
    remove: "若所有提示统一改成 Toast 且没有常驻说明需求，可删",
  },
  {
    name: "Progress",
    kind: "component",
    file: "src/components/ui/progress.tsx",
    status: "keep",
    category: "反馈",
    use: "展示已知进度（线性 + 环形）或未知进度的不确定态",
    remove: "若产品没有任何耗时任务/进度反馈，可删",
  },
  {
    name: "Empty",
    kind: "component",
    file: "src/components/ui/empty.tsx",
    status: "keep",
    category: "反馈",
    use: "空状态占位（暂无数据 / 无搜索结果 / 未选中），带一个下一步操作",
    remove: "若所有列表都有数据兜底、永不出现空态，可删",
  },
  {
    name: "Toast",
    kind: "component",
    file: "src/components/ui/sonner.tsx",
    status: "core",
    category: "反馈",
    use: "操作完成后的轻量全局反馈，经 notify() 调用，3–5 秒自动消失",
    remove: "不要删。App 根部已挂 Toaster，删掉会让所有 notify 调用失效",
  },
  {
    name: "Tooltip",
    kind: "component",
    file: "src/components/ui/tooltip.tsx",
    status: "core",
    category: "反馈",
    use: "图标按钮等无文字控件在悬停时补充说明",
    remove: "不要删。App 根部已提供 TooltipProvider，外壳与图标按钮都在用",
  },
  {
    name: "Breadcrumb",
    kind: "component",
    file: "src/components/ui/breadcrumb.tsx",
    status: "keep",
    category: "导航",
    use: "展示「首页 / 列表 / 详情」层级并支持一键回跳",
    remove: "若产品只有一层页面、没有详情层级，可删",
  },
  {
    name: "Tabs",
    kind: "component",
    file: "src/components/ui/tabs.tsx",
    status: "keep",
    category: "导航",
    use: "同一实体下的多块内容切换（概览/配置/日志）",
    remove: "若页面都能用纵向分区一次展示完，可删",
  },
  {
    name: "Pagination",
    kind: "component",
    file: "src/components/ui/pagination.tsx",
    status: "keep",
    category: "导航",
    use: "长列表分页，页码与上下页，自动折叠省略号",
    remove: "若列表永远一次加载完或改为无限滚动，可删",
  },
  {
    name: "Stepper",
    kind: "component",
    file: "src/components/ui/stepper.tsx",
    status: "keep",
    category: "导航",
    use: "多步骤流程的进度与回跳（配置向导、导入流程）",
    remove: "若没有分步向导、都是单页表单，可删",
  },
  {
    name: "SplitButton",
    kind: "component",
    file: "src/components/ui/split-button.tsx",
    status: "keep",
    category: "导航",
    use: "主操作 + 变体操作合成一组（保存 / 另存为 / 导出）",
    remove: "若没有「主操作带变体」的场景，可删",
  },
  {
    name: "ContextMenu",
    kind: "component",
    file: "src/components/ui/context-menu.tsx",
    status: "demo",
    category: "导航",
    use: "右键唤出上下文操作，绝对定位、点击外部关闭",
    remove: "示例性质；若列表操作都已放到行尾按钮/下拉，可连同 demo 删掉",
  },
  {
    name: "Skeleton",
    kind: "component",
    file: "src/components/ui/skeleton.tsx",
    status: "demo",
    category: "数据展示",
    use: "加载中的占位骨架，保持布局不跳动（仅透明度脉冲）",
    remove: "若数据都是本地同步读取、不存在加载态，可连同 demo 删掉",
  },
  {
    name: "HoverCard",
    kind: "component",
    file: "src/components/ui/hover-card.tsx",
    status: "demo",
    category: "数据展示",
    use: "悬停/聚焦后浮出的补充信息卡（成员概要、链接预览）",
    remove: "示例性质；若信息都能放进行内、没有悬浮预览需求，可删",
  },
  {
    name: "ScrollArea",
    kind: "component",
    file: "src/components/ui/scroll-area.tsx",
    status: "keep",
    category: "数据展示",
    use: "固定高度的局部滚动区（日志、候选列表），不撑破卡片",
    remove: "若全站只有页面级滚动、没有局部滚动区，可删",
  },
  {
    name: "Resizable",
    kind: "component",
    file: "src/components/ui/resizable.tsx",
    status: "keep",
    category: "布局",
    use: "可拖拽的两栏布局（列表/详情、代码/预览），方向键可微调",
    remove: "若布局都是固定 grid、没有可调分栏需求，可删",
  },
  {
    name: "Sheet",
    kind: "component",
    file: "src/components/ui/sheet.tsx",
    status: "keep",
    category: "布局",
    use: "页内右侧抽屉（无遮罩），列表旁边看详情/编辑",
    remove: "若没有任何临时详情面板需求（都用独立页面），可删",
  },
  {
    name: "OverlayPage",
    kind: "component",
    file: "src/components/page-overlay.tsx",
    status: "core",
    category: "布局",
    use: "整页浮层：父页留在下面、子页以灰底面板浮在上面（四周 12px 灰边、随窗口自适应），点灰区/Esc 返回；dirty 时先确认",
    remove: "不要删。三个应用的全部下属页面与导入入口都经由它浮层化，删掉会退化成互相覆盖的独立页面",
  },
] as const satisfies readonly ComponentEntry[];

export type ComponentName = (typeof entries)[number]["name"];
