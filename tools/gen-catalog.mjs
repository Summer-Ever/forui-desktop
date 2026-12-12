#!/usr/bin/env node
/**
 * gen-catalog.mjs — turn `src/catalog/*.ts` into the two repo-level documents.
 *
 * Reads the source files with Node's built-in type stripping (`import()` of the
 * `.ts` module) and falls back to a small, string-aware scanner when the file
 * cannot be imported (for example when another agent is mid-edit). Either way
 * the script asserts that the number of parsed entries equals the number of
 * `name:` fields in the file, so a silent regex miss fails the build instead of
 * publishing a short table.
 *
 * Usage: node tools/gen-catalog.mjs [--root <path>]
 * Writes: <root>/COMPONENTS.md, <root>/KEEP-OR-DELETE.md
 */
import { existsSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const SCRIPT_DIR = dirname(fileURLToPath(import.meta.url));
const argv = process.argv.slice(2);
const rootFlag = argv.indexOf("--root");
const ROOT = resolve(rootFlag >= 0 ? (argv[rootFlag + 1] ?? SCRIPT_DIR) : join(SCRIPT_DIR, ".."));

const CATALOG_DIR = join(ROOT, "src", "catalog");
const STATUS_ORDER = { core: 0, keep: 1, demo: 2 };
const STATUS_LABEL = {
  core: "core · 地基",
  keep: "keep · 保留",
  demo: "demo · 示例",
};
const KIND_ORDER = { page: 0, component: 1 };
const KIND_LABEL = { page: "页面", component: "组件" };
const collator = new Intl.Collator("zh-Hans-CN");

const failures = [];
function fail(message) {
  failures.push(message);
  console.error(`gen-catalog: ${message}`);
}

/* ------------------------------------------------------------------ */
/* source scanning                                                     */
/* ------------------------------------------------------------------ */

/** Walks `source[start]` (just after the opening `[`) to its matching `]`. */
function scanArrayBody(source, start) {
  let depth = 0;
  let quote = null;
  let lineComment = false;
  let blockComment = false;

  for (let i = start; i < source.length; i += 1) {
    const ch = source[i];
    const next = source[i + 1];

    if (lineComment) {
      if (ch === "\n") lineComment = false;
      continue;
    }
    if (blockComment) {
      if (ch === "*" && next === "/") {
        blockComment = false;
        i += 1;
      }
      continue;
    }
    if (quote) {
      if (ch === "\\") {
        i += 1;
        continue;
      }
      if (ch === quote) quote = null;
      continue;
    }
    if (ch === "/" && next === "/") {
      lineComment = true;
      i += 1;
      continue;
    }
    if (ch === "/" && next === "*") {
      blockComment = true;
      i += 1;
      continue;
    }
    if (ch === '"' || ch === "'" || ch === "`") {
      quote = ch;
      continue;
    }
    if (ch === "[" || ch === "{" || ch === "(") depth += 1;
    else if (ch === "]" || ch === "}" || ch === ")") {
      if (ch === "]" && depth === 0) return source.slice(start, i);
      depth -= 1;
    }
  }

  throw new Error("unterminated entries array");
}

/** Top-level `{ ... }` object literal bodies of the entries array. */
function scanObjects(region) {
  const objects = [];
  let depth = 0;
  let start = -1;
  let quote = null;
  let lineComment = false;
  let blockComment = false;

  for (let i = 0; i < region.length; i += 1) {
    const ch = region[i];
    const next = region[i + 1];

    if (lineComment) {
      if (ch === "\n") lineComment = false;
      continue;
    }
    if (blockComment) {
      if (ch === "*" && next === "/") {
        blockComment = false;
        i += 1;
      }
      continue;
    }
    if (quote) {
      if (ch === "\\") {
        i += 1;
        continue;
      }
      if (ch === quote) quote = null;
      continue;
    }
    if (ch === "/" && next === "/") {
      lineComment = true;
      i += 1;
      continue;
    }
    if (ch === "/" && next === "*") {
      blockComment = true;
      i += 1;
      continue;
    }
    if (ch === '"' || ch === "'" || ch === "`") {
      quote = ch;
      continue;
    }
    if (ch === "{") {
      if (depth === 0) start = i;
      depth += 1;
    } else if (ch === "}") {
      depth -= 1;
      if (depth === 0 && start >= 0) {
        objects.push(region.slice(start, i + 1));
        start = -1;
      }
    }
  }

  return objects;
}

function unescapeLiteral(value) {
  return value
    .replace(/\\n/g, "\n")
    .replace(/\\t/g, "\t")
    .replace(/\\"/g, '"')
    .replace(/\\'/g, "'")
    .replace(/\\`/g, "`")
    .replace(/\\\\/g, "\\");
}

function fieldOf(block, key) {
  const pattern = new RegExp(
    `\\b${key}\\s*:\\s*("(?:\\\\.|[^"\\\\])*"|'(?:\\\\.|[^'\\\\])*'|\`(?:\\\\.|[^\`\\\\])*\`)`,
  );
  const match = pattern.exec(block);
  if (!match) return "";
  const literal = match[1];
  return unescapeLiteral(literal.slice(1, -1)).trim();
}

function parseSource(source) {
  const marker = /export\s+const\s+entries\s*(?::[^=]+?)?=\s*\[/.exec(source);
  if (!marker) return null;

  const bodyStart = marker.index + marker[0].length;
  const region = scanArrayBody(source, bodyStart);
  const blocks = scanObjects(region);
  const declaredNames = region.match(/\bname\s*:\s*["'`]/g)?.length ?? 0;

  const entries = [];
  for (const block of blocks) {
    const entry = {
      name: fieldOf(block, "name"),
      kind: fieldOf(block, "kind") || "component",
      file: fieldOf(block, "file"),
      status: fieldOf(block, "status") || "keep",
      use: fieldOf(block, "use"),
      remove: fieldOf(block, "remove"),
    };
    if (entry.name) entries.push(entry);
  }

  return { entries, declaredNames, objectCount: blocks.length };
}

/* ------------------------------------------------------------------ */
/* loading                                                             */
/* ------------------------------------------------------------------ */

async function loadEntries(file) {
  const source = readFileSync(file, "utf8");
  const scanned = parseSource(source);
  if (!scanned) {
    fail(`${file}: no \`export const entries\` array found`);
    return { entries: [], source };
  }

  if (scanned.declaredNames !== scanned.objectCount) {
    fail(
      `${file}: found ${scanned.objectCount} entry objects but ${scanned.declaredNames} name fields — ` +
        `the source is malformed or the parser lost an entry`,
    );
    return { entries: [], source };
  }

  let imported = null;
  let importError = null;
  try {
    const mod = await import(pathToFileURL(file).href);
    if (Array.isArray(mod.entries)) imported = mod.entries;
    else importError = new Error("module has no array `entries` export");
  } catch (error) {
    importError = error;
  }

  if (imported) {
    if (imported.length !== scanned.entries.length) {
      fail(
        `${file}: imported ${imported.length} entries but parsed ${scanned.entries.length} — ` +
          `entry count mismatch`,
      );
      return { entries: [], source };
    }
    const entries = scanned.entries.map((entry, index) => ({
      ...entry,
      ...normalize(imported[index], file),
    }));
    return { entries, source, mode: "import" };
  }

  if (importError) {
    console.warn(
      `gen-catalog: ${file} could not be imported (${importError.message.split("\n")[0]}); ` +
        `using the scanner instead`,
    );
  }
  return { entries: scanned.entries, source, mode: "scan" };
}

function normalize(raw, file) {
  if (typeof raw !== "object" || raw === null) return {};
  const text = (value) => (typeof value === "string" ? value.trim() : "");
  const entry = {
    name: text(raw.name),
    kind: text(raw.kind) || "component",
    file: text(raw.file),
    status: text(raw.status) || "keep",
    use: text(raw.use),
    remove: text(raw.remove),
  };
  if (!entry.name || !entry.file || !entry.use) {
    fail(`${file}: entry ${JSON.stringify(entry.name)} needs name, file and use`);
    return {};
  }
  return entry;
}

/* ------------------------------------------------------------------ */
/* rendering                                                           */
/* ------------------------------------------------------------------ */

function mdCell(value) {
  return String(value ?? "")
    .replace(/\r?\n/g, " ")
    .replace(/\|/g, "\\|")
    .trim();
}

function kindOf(entry) {
  return entry.kind === "page" ? "page" : "component";
}

function sortEntries(entries) {
  return [...entries].sort(
    (a, b) =>
      (KIND_ORDER[kindOf(a)] ?? 9) - (KIND_ORDER[kindOf(b)] ?? 9) ||
      (STATUS_ORDER[a.status] ?? 9) - (STATUS_ORDER[b.status] ?? 9) ||
      collator.compare(a.name, b.name),
  );
}

function countsOf(entries) {
  const counts = { core: 0, keep: 0, demo: 0 };
  for (const entry of entries) counts[entry.status] = (counts[entry.status] ?? 0) + 1;
  return counts;
}

function tableFor(entries) {
  const lines = [
    "| 名称 | 状态 | 文件 | 用途 | 何时删 |",
    "| --- | --- | --- | --- | --- |",
  ];
  for (const entry of entries) {
    lines.push(
      `| ${mdCell(entry.name)} | ${mdCell(STATUS_LABEL[entry.status] ?? entry.status)} | ` +
        `\`${mdCell(entry.file)}\` | ${mdCell(entry.use)} | ${mdCell(entry.remove || "—")} |`,
    );
  }
  return lines;
}

function renderComponentsDoc(entries, sources) {
  const counts = countsOf(entries);
  const sorted = sortEntries(entries);
  const pages = sorted.filter((entry) => entry.kind === "page");
  const components = sorted.filter((entry) => entry.kind !== "page");
  const lines = [
    "# 组件与页面清单",
    "",
    "> 本文件由 `tools/gen-catalog.mjs` 从 `src/catalog/*.ts` 自动生成，请勿手改。",
    "> 改条目后运行 `node tools/gen-catalog.mjs`；页面/组件的代码改动不会自动改这里，状态要人工维护。",
    "",
    `统计：共 **${entries.length}** 条 · core **${counts.core}** · keep **${counts.keep}** · demo **${counts.demo}**；` +
      `来源 ${sources.length} 个文件。`,
    "",
    "## 页面（可路由）",
    "",
    "页面文件放在 `src/pages/*-page.tsx`，导出 `route` 即自动进入侧栏与命令面板；本表按状态排序。",
    "",
    ...tableFor(pages),
    "",
    "## 组件与基础设施",
    "",
    "组件来自 `src/components/**`、`src/lib/**` 与 `tools/`；**core 行不要删**，demo 行可按「何时删」直接删。",
    "",
    ...tableFor(components),
    "",
    "## 统计（按源文件）",
    "",
    "| 源文件 | 条目数 | core | keep | demo |",
    "| --- | --- | --- | --- | --- |",
  ];

  for (const source of sources) {
    const countsForFile = countsOf(source.entries);
    lines.push(
      `| \`${mdCell(source.file)}\` | ${source.entries.length} | ${countsForFile.core ?? 0} | ` +
        `${countsForFile.keep ?? 0} | ${countsForFile.demo ?? 0} |`,
    );
  }

  lines.push("", "_清单是给下一个 AI 的入口：先读本表，再读 `KEEP-OR-DELETE.md` 决定删留。_", "");
  return lines.join("\n");
}

function readIconNames() {
  const file = join(ROOT, "src", "lib", "page-meta.ts");
  if (!existsSync(file)) return [];
  const source = readFileSync(file, "utf8");
  const match = /const\s+ICONS[^=]*=\s*{([\s\S]*?)}/.exec(source);
  if (!match) return [];
  return match[1]
    .split(",")
    .map((part) => part.replace(/\/\/.*$/gm, "").trim())
    .filter((part) => /^[A-Za-z_$][\w$]*$/.test(part));
}

function renderKeepOrDeleteDoc(entries, sources) {
  const counts = countsOf(entries);
  const demo = sortEntries(entries.filter((entry) => entry.status === "demo"));
  const icons = readIconNames();
  const iconHint =
    icons.length > 0
      ? `当前已映射：${icons.map((name) => `\`${name}\``).join("、")}。`
      : "具体可用名字见 `src/lib/page-meta.ts` 的 `ICONS`。";
  const foundation = [
    ["src/main.tsx", "React 入口，挂载 App 与样式。"],
    ["src/App.tsx", "组合 Preferences、主题、DPI、Tooltip 与外壳，所有页面都挂在它下面。"],
    ["src/components/app-shell.tsx", "侧栏、窗口拖动区、hash 路由渲染与命令面板宿主。"],
    ["src/lib/page-meta.ts", "页面自注册契约：glob 收集 `*-page.tsx` 的 route，并给图标兜底。"],
    ["src/lib/preferences.tsx", "全部偏好设置、localStorage 持久化与深浅色切换。"],
    ["src/lib/theme.ts", "强调色与 dark class 的实际应用。"],
    ["src/lib/navigation.ts", "hash ↔ slug 转换与 App 标题/版本字符串。"],
    ["src/lib/logs.ts", "内存日志环形缓冲（500 条），诊断页与通知页共用。"],
    ["src/lib/diagnostics.ts", "诊断快照、格式化与剪贴板导出。"],
    ["src/lib/crisp.ts", "DPI/缩放变量；高 DPI 下文字清晰的关键。"],
    ["src/lib/display.tsx", "窗口尺寸与断点上下文。"],
    ["src/lib/notify.ts", "Sonner toast 封装。"],
    ["src/lib/ui-focus.ts", "设置项 id 与名称，命令面板与搜索页共用。"],
    ["src/lib/utils.ts", "`cn()` class 合并。"],
    ["src/components/section-header.tsx", "每页统一的 h2 标题 + 右侧主操作布局。"],
    ["src/index.css", "设计令牌（颜色/字号/圆角/间距）与 `.page-pad` 等工具类；换主题先改这里。"],
    ["src-tauri", "Tauri 壳：窗口、权限、打包配置。只有改窗口行为时才动。"],
    ["tools/gen-catalog.mjs", "本清单的生成脚本，改完 catalog 条目必须重跑。"],
  ].filter(([file]) => existsSync(join(ROOT, file)));

  const lines = [
    "# 删留指南（KEEP-OR-DELETE）",
    "",
    "> 本文件由 `tools/gen-catalog.mjs` 从 `src/catalog/*.ts` 自动生成，请勿手改。",
    "> 给下一个 AI 的行动指南：先读这里，再读 `COMPONENTS.md`；要删东西时按下面的步骤走。",
    "",
    `统计：共 **${entries.length}** 条（core ${counts.core} / keep ${counts.keep} / demo ${counts.demo}），` +
      `来自 ${sources.length} 个 catalog 文件。`,
    "",
    "## 这个仓库是什么",
    "",
    "Tauri 2 + Vite 8 + React 19 + Tailwind v4 + shadcn/ui 的 **Windows 桌面骨架**。",
    "没有后端、没有数据库、没有网络请求：数据只在 `localStorage`（`forui.*` 键）和内存日志里。",
    "路由是 hash 路由（`#/overview`），页面由 `src/pages/*-page.tsx` 自动注册，侧栏和命令面板都从注册表生成。",
    "",
    "## 三层状态的含义",
    "",
    "| 状态 | 含义 | 下一个 AI 该做什么 |",
    "| --- | --- | --- |",
    "| `core` | 产品地基：删掉会导致构建失败或布局/主题/路由崩坏 | 不要删；改它之前先跑 `npx tsc -b` |",
    "| `keep` | 可用的标准功能/脚手架；只有整个场景被砍才删 | 保留；要精简时连页面、路由、catalog 条目一起删 |",
    "| `demo` | 示例内容，用来抄或删 | 确认没有引用后按「何时删」删掉，并更新 catalog |",
    "",
    "## 新增一个页面（不改路由表）",
    "",
    "1. 新建 `src/pages/xxx-page.tsx`。",
    "2. 同时导出 `route` 和默认组件：",
    "",
    "```tsx",
    'import type { PageMeta } from "@/lib/page-meta";',
    "",
    "export const route: PageMeta = {",
    '  path: "/xxx", title: "标题", icon: "Box", group: "工具", order: 50,',
    '  desc: "一句话说明用途", status: "keep",',
    "};",
    "",
    "export default function XxxPage() { return <div className=\"page-pad\">…</div>; }",
    "```",
    "",
    "3. 不用改 `App.tsx` / `src/components/app-shell.tsx`：`src/lib/page-meta.ts` 的 glob 会自动收录；没有 `route` 的文件会被忽略。",
    "4. `icon` 只能取 `src/lib/page-meta.ts` 里 `ICONS` 映射过的名字（" +
      "未映射的名字会退化成方块图标）：" + iconHint,
    "5. 在 `src/catalog/*.ts` 里补一条 `entries`，然后运行 `node tools/gen-catalog.mjs`，让本文件和 `COMPONENTS.md` 同步。",
    "",
    "## 删掉一个页面",
    "",
    "1. 确认没有别的文件 import 它：侧栏/命令面板只通过 glob 引用文件本身。",
    "2. 删除 `src/pages/xxx-page.tsx`——路由、侧栏、命令面板会一起消失（因为都是 glob 生成的）。",
    "3. 在 `src/catalog/*.ts` 删掉对应条目，运行 `node tools/gen-catalog.mjs`。",
    "4. 如果它是 `overview` 之外的默认首页候选，确认 `PAGES[0]` 仍然存在；`DEFAULT_PAGE_PATH` 取注册表第一条，空表会回退 `/overview`。",
    "",
    "## 删掉一个组件或示例",
    "",
    "- 先全局搜索引用（含 `import`、`<Name`、路由表、catalog 条目），再删文件。",
    "- 删 `src/components/ui/**` 前确认没有别的组件间接依赖；`ui/` 是共享层，删一个按钮可能连带断一堆页面。",
    "- `src-tauri/**`、`src/App.tsx`、`src/index.css` 的令牌、`app-shell` 属于地基，删改前必须问人。",
    "- 删完跑三步验证：`npx tsc -b`、`npm run build`、`node tools/gen-catalog.mjs`。",
    "",
    "## 地基文件（不要动）",
    "",
    "| 文件 | 为什么不能删 |",
    "| --- | --- |",
    ...foundation.map(([file, why]) => `| \`${file}\` | ${mdCell(why)} |`),
    "",
    "## 当前标记为 demo（可优先删）",
    "",
  ];

  if (demo.length === 0) {
    lines.push("当前没有 `demo` 条目——没有示例页可删；新增示例时把状态标成 `demo`。");
  } else {
    lines.push("| 名称 | 文件 | 何时删 |", "| --- | --- | --- |");
    for (const entry of demo) {
      lines.push(
        `| ${mdCell(entry.name)} | \`${mdCell(entry.file)}\` | ${mdCell(entry.remove || "确认无引用后可删")} |`,
      );
    }
  }

  lines.push(
    "",
    "## 按状态统计",
    "",
    "| 状态 | 数量 |",
    "| --- | --- |",
    `| core | ${counts.core} |`,
    `| keep | ${counts.keep} |`,
    `| demo | ${counts.demo} |`,
    `| **合计** | **${entries.length}** |`,
    "",
    "## 每次改完的验证",
    "",
    "```powershell",
    "npx tsc -b                 # 类型检查",
    "npm run build              # tsc + vite 构建",
    "node tools/gen-catalog.mjs # 重新生成这两份文档",
    "```",
    "",
    "如果本文件与 `COMPONENTS.md` 冲突，以 `src/catalog/*.ts` 为准，然后重跑生成脚本。",
    "",
  );

  return lines.join("\n");
}

/* ------------------------------------------------------------------ */
/* main                                                                */
/* ------------------------------------------------------------------ */

async function main() {
  if (!existsSync(CATALOG_DIR) || !statSync(CATALOG_DIR).isDirectory()) {
    fail(`catalog directory not found: ${CATALOG_DIR}`);
    process.exit(1);
  }

  const files = readdirSync(CATALOG_DIR)
    .filter((name) => name.endsWith(".ts"))
    .sort((a, b) => collator.compare(a, b))
    .map((name) => join(CATALOG_DIR, name));

  if (files.length === 0) {
    fail(`no *.ts files in ${CATALOG_DIR}`);
    process.exit(1);
  }

  const sources = [];
  let total = 0;

  for (const file of files) {
    const { entries, mode } = await loadEntries(file);
    if (failures.length > 0) {
      console.error(`gen-catalog: aborting after error in ${file}`);
      process.exit(1);
    }
    const duplicateNames = entries.filter(
      (entry, index) => entries.findIndex((other) => other.name === entry.name && other.kind === entry.kind) !== index,
    );
    if (duplicateNames.length > 0) {
      fail(`${file}: duplicate entry names ${duplicateNames.map((entry) => entry.name).join(", ")}`);
      process.exit(1);
    }
    sources.push({ file: file.slice(ROOT.length + 1), entries, mode });
    total += entries.length;
    console.log(`gen-catalog: ${file.slice(ROOT.length + 1)} → ${entries.length} entries (${mode ?? "scan"})`);
  }

  const allEntries = sources.flatMap((source) => source.entries);
  if (allEntries.length === 0) {
    fail("no entries parsed from any catalog file");
    process.exit(1);
  }

  const missing = allEntries.filter((entry) => !existsSync(join(ROOT, entry.file)));
  if (missing.length > 0) {
    console.warn(
      `gen-catalog: ${missing.length} entries point at files that do not exist yet ` +
        `(parallel work in progress): ${missing.map((entry) => entry.file).join(", ")}`,
    );
  }

  const componentsDoc = renderComponentsDoc(allEntries, sources);
  const keepDoc = renderKeepOrDeleteDoc(allEntries, sources);

  writeFileSync(join(ROOT, "COMPONENTS.md"), componentsDoc, "utf8");
  writeFileSync(join(ROOT, "KEEP-OR-DELETE.md"), keepDoc, "utf8");

  const lineCount = (text) => text.split("\n").length;
  console.log(
    `gen-catalog: ${total} entries from ${sources.length} files → COMPONENTS.md (${lineCount(componentsDoc)} lines), ` +
      `KEEP-OR-DELETE.md (${lineCount(keepDoc)} lines)`,
  );
}

await main();
