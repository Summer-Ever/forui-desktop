#!/usr/bin/env node
/**
 * 新页面脚手架：生成 `src/pages/<slug>-page.tsx`。
 *
 * 用法：
 *   npm run new:page -- --path "/foo" --title "Foo" --icon Boxes --group 工具
 *   npm run new:page -- --path "/foo" --title "Foo" --icon Boxes --group 工具 --dry-run
 *
 * 选项：
 *   --path    必填，以 / 开头的单段 kebab-case，例如 /foo、/foo-bar
 *   --title   必填，侧栏/命令面板显示的中文或英文标题
 *   --icon    必填，必须是 src/lib/page-meta.ts 的 ICONS 映射中已登记的图标
 *   --group   必填，必须是 PAGE_GROUP_ORDER 之一（主导航 / 工具 / 示例）
 *   --order   可选，同组排序；缺省自动取该组现有最大 order + 10
 *   --desc    可选，一句话描述；缺省自动生成占位描述
 *   --dry-run 只打印将写入的内容，不落盘
 *
 * 脚本只读取仓库元数据与模板，不运行构建、不修改路由表。
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const META_FILE = path.join(ROOT, "src", "lib", "page-meta.ts");
const PAGES_DIR = path.join(ROOT, "src", "pages");
const TEMPLATE_FILE = path.join(ROOT, "templates", "page", "Page.tsx.template");
const LUCIDE_DTS = path.join(
  ROOT,
  "node_modules",
  "lucide-react",
  "dist",
  "lucide-react.d.ts",
);

const USAGE = `用法:
  npm run new:page -- --path "/foo" --title "Foo" --icon Boxes --group 工具 [--order 50] [--desc "一句话说明"] [--dry-run]

参数:
  --path    必填，以 / 开头的单段 kebab-case（小写字母/数字/连字符）
  --title   必填，页面标题
  --icon    必填，src/lib/page-meta.ts 的 ICONS 已登记图标（如 Boxes / Table2）
  --group   必填，${["主导航", "工具", "示例"].join(" / ")}
  --order   可选，缺省 = 同组现有最大 order + 10
  --desc    可选，缺省自动生成
  --dry-run 只打印将写入的内容，不落盘
  --help    显示本帮助`;

function fail(message) {
  console.error(`\n[new-page] 错误: ${message}\n`);
  console.error(USAGE);
  process.exit(2);
}

function parseArgs(argv) {
  const options = {};
  const flags = new Set(["--dry-run", "--help"]);
  for (let index = 0; index < argv.length; index += 1) {
    const raw = argv[index];
    if (flags.has(raw)) {
      options[raw.slice(2)] = true;
      continue;
    }
    if (!raw.startsWith("--")) {
      fail(`无法识别的参数 "${raw}"（参数名必须以 -- 开头）`);
    }
    const [name, inlineValue] = raw.slice(2).split("=", 2);
    const value = inlineValue ?? argv[index + 1];
    if (value === undefined || value.startsWith("--")) {
      fail(`参数 --${name} 缺少值`);
    }
    if (inlineValue === undefined) index += 1;
    options[name] = value;
  }
  return options;
}

function read(file) {
  try {
    return fs.readFileSync(file, "utf8");
  } catch (error) {
    fail(`读不到 ${path.relative(ROOT, file)}：${error.message}`);
  }
}

const options = parseArgs(process.argv.slice(2));

if (options.help) {
  console.log(USAGE);
  process.exit(0);
}

const dryRun = Boolean(options["dry-run"]);
const metaSource = read(META_FILE);

/* ------------------------------------------------------------------ */
/* 从源码读取真实约束，避免文档/脚本与代码漂移                          */
/* ------------------------------------------------------------------ */

const groupMatch = /PAGE_GROUP_ORDER[^=]*=\s*\[([\s\S]*?)\]/.exec(metaSource);
if (!groupMatch) fail("无法从 src/lib/page-meta.ts 解析 PAGE_GROUP_ORDER");
const GROUPS = [...groupMatch[1].matchAll(/"([^"]+)"/g)].map((match) => match[1]);
if (GROUPS.length === 0) fail("PAGE_GROUP_ORDER 解析结果为空");

const iconsMatch = /const ICONS:\s*Record<string, LucideIcon>\s*=\s*\{([\s\S]*?)\n\};/.exec(
  metaSource,
);
if (!iconsMatch) fail("无法从 src/lib/page-meta.ts 解析 ICONS 映射");
const REGISTERED_ICONS = [
  ...new Set(
    iconsMatch[1]
      .split("\n")
      .map((line) => line.trim().replace(/,$/, ""))
      .filter((line) => /^[A-Z][A-Za-z0-9]*$/.test(line)),
  ),
];

/* ------------------------------------------------------------------ */
/* 参数校验                                                            */
/* ------------------------------------------------------------------ */

const required = ["path", "title", "icon", "group"];
for (const key of required) {
  if (!options[key] || String(options[key]).trim() === "") {
    fail(`缺少必填参数 --${key}`);
  }
}

const routePath = String(options.path).trim();
if (!routePath.startsWith("/")) {
  fail(`--path 必须以 / 开头，收到 "${routePath}"（例如 "/foo"）`);
}
if (routePath !== routePath.toLowerCase()) {
  fail(`--path 必须全小写，收到 "${routePath}"（hash 路由读取时会 toLowerCase）`);
}
if (!/^\/[a-z0-9]+(?:-[a-z0-9]+)*$/.test(routePath)) {
  fail(
    `--path 只支持单段 kebab-case（小写字母/数字/连字符），收到 "${routePath}"；` +
      `应用子页请手动补 app/parent，不要用多段 path 新建顶层页`,
  );
}

const slug = routePath.slice(1);
const fileName = `${slug}-page.tsx`;
const targetFile = path.join(PAGES_DIR, fileName);

const title = String(options.title).trim();
if (title.length > 40) {
  fail(`--title 过长（${title.length} 字），侧栏会截断，建议 ≤ 12 字`);
}

const icon = String(options.icon).trim();
if (!/^[A-Z][A-Za-z0-9]*$/.test(icon)) {
  fail(`--icon 必须是 PascalCase 的 lucide 图标名，收到 "${icon}"`);
}
if (!REGISTERED_ICONS.includes(icon)) {
  const lucideKnown = fs.existsSync(LUCIDE_DTS)
    ? new RegExp(`\\bdeclare const ${icon}: LucideIcon;`).test(read(LUCIDE_DTS))
    : false;
  if (lucideKnown) {
    fail(
      `--icon "${icon}" 是 lucide 图标，但没有登记在 src/lib/page-meta.ts 的 ICONS 映射里，` +
        `页面会静默回退成 Box。可用的图标：${REGISTERED_ICONS.join(", ")}`,
    );
  }
  fail(
    `--icon "${icon}" 不是 lucide-react 导出的图标。可用的图标：${REGISTERED_ICONS.join(", ")}`,
  );
}

const group = String(options.group).trim();
if (!GROUPS.includes(group)) {
  fail(`--group "${group}" 不存在；只能选：${GROUPS.join(" / ")}`);
}

/* 扫描现有页面：重复 path 与自动 order 都基于真实 route 块。
   支持三种写法：`: PageMeta`、`: import("...").PageMeta`、无类型注解 + `} as const`。
   逐字符配对大括号，避免单行 route 或 `as const` 被正则漏掉。 */
function readRouteObject(source) {
  const marker = /export const route\b[^=]*=\s*\{/.exec(source);
  if (!marker) return null;
  const start = marker.index + marker[0].length - 1;
  let depth = 0;
  let quote = null;
  for (let i = start; i < source.length; i += 1) {
    const char = source[i];
    if (quote) {
      if (char === "\\") i += 1;
      else if (char === quote) quote = null;
      continue;
    }
    if (char === '"' || char === "'" || char === "`") quote = char;
    else if (char === "{") depth += 1;
    else if (char === "}") {
      depth -= 1;
      if (depth === 0) return source.slice(start + 1, i);
    }
  }
  return null;
}

function readRoutes() {
  if (!fs.existsSync(PAGES_DIR)) fail("找不到 src/pages 目录");
  return fs
    .readdirSync(PAGES_DIR)
    .filter((file) => file.endsWith("-page.tsx"))
    .map((file) => {
      const source = fs.readFileSync(path.join(PAGES_DIR, file), "utf8");
      const block = readRouteObject(source);
      if (!block) return null;
      const pathValue = /path:\s*"([^"]+)"/.exec(block)?.[1];
      const groupValue = /group:\s*"([^"]+)"/.exec(block)?.[1];
      const orderValue = Number(/order:\s*(\d+)/.exec(block)?.[1] ?? NaN);
      const isTopLevel = !/(^|\n)\s*(app|parent):/.test(block);
      return { file, path: pathValue, group: groupValue, order: orderValue, isTopLevel };
    })
    .filter(Boolean);
}

const routes = readRoutes();
const duplicate = routes.find((route) => route.path === routePath);
if (duplicate) {
  fail(`路由 ${routePath} 已被 src/pages/${duplicate.file} 占用，换一个 --path`);
}
if (fs.existsSync(targetFile)) {
  fail(`目标文件已存在：src/pages/${fileName}（不会覆盖，请先改名或删除）`);
}

const groupOrders = routes
  .filter(
    (route) =>
      route.group === group && route.isTopLevel && Number.isFinite(route.order),
  )
  .map((route) => route.order);
const autoOrder =
  groupOrders.length > 0 ? Math.max(...groupOrders) + 10 : 10;
const order = options.order === undefined ? autoOrder : Number(options.order);
if (!Number.isInteger(order) || order < 0) {
  fail(`--order 必须是非负整数，收到 "${options.order}"`);
}

const desc =
  options.desc === undefined
    ? `${title} 页面（脚手架生成，待补充一句话用途）。`
    : String(options.desc).trim();
if (!desc) fail("--desc 不能为空字符串");

/* ------------------------------------------------------------------ */
/* 渲染                                                                */
/* ------------------------------------------------------------------ */

const template = read(TEMPLATE_FILE);
const importLine = `import { ${[...new Set([icon, "Inbox"])].join(", ")} } from "lucide-react";`;

const routeBlock = [
  "export const route: PageMeta = {",
  `  path: ${JSON.stringify(routePath)},`,
  `  title: ${JSON.stringify(title)},`,
  `  icon: ${JSON.stringify(icon)},`,
  `  group: ${JSON.stringify(group)},`,
  `  order: ${order},`,
  `  desc: ${JSON.stringify(desc)},`,
  '  status: "demo",',
  "};",
].join("\n");

let source = template
  .replace(/^import \{ [^}]+ \} from "lucide-react";$/m, importLine)
  .replace(/export const route: PageMeta = \{[\s\S]*?\n\};/, routeBlock);

if (!source.includes(routePath) || !source.includes(importLine)) {
  fail("模板结构已变化，脚本无法安全替换（检查 templates/page/Page.tsx.template）");
}

const relativeTarget = path.relative(ROOT, targetFile).replaceAll("\\", "/");

if (dryRun) {
  console.log(`[dry-run] 将写入 ${relativeTarget}`);
  console.log(`[dry-run] route = ${routePath} | group = ${group} | icon = ${icon} | order = ${order}`);
  console.log(`--- ${relativeTarget} ---`);
  console.log(source);
  console.log(`--- end ${relativeTarget} ---`);
  console.log("\n[dry-run] 未写入任何文件。");
  process.exit(0);
}

fs.mkdirSync(path.dirname(targetFile), { recursive: true });
fs.writeFileSync(targetFile, source, "utf8");

console.log(`\n已生成 ${relativeTarget}`);
console.log(`  route : ${routePath}`);
console.log(`  group : ${group}`);
console.log(`  icon  : ${icon}`);
console.log(`  order : ${order}`);
console.log(`
下一步：
  1. 打开 ${relativeTarget}，补全页面头/工具栏/内容区；
     status 先保持 "demo"，评审后再改成 "keep" 或 "core"。
  2. 需要数据时复制 templates/page/bridge.ts.template 到
     src/apps/<domain>/tauri-bridge.ts，页面只调 bridge，不直接 invoke。
  3. 跑 npm run typecheck 验证类型；不要在这个脚本后自动跑构建。
  4. 真机：npm run tauri dev 后 Ctrl+K 搜 "${title}"；
     截图/断言见 docs/SKELETON.md 第 6 节。
  5. 不要手动改路由表：src/lib/page-modules.ts 的 glob 已自动注册。

注意：页面是否显示取决于 group/edition；应用子页还需要手动补 app/parent。`);
