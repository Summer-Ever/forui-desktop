/**
 * Headless UI verification for the Tauri build.
 *
 * Uses Edge (already installed, no download) through puppeteer-core against the
 * Vite dev server, so no real mouse is moved and no Tauri window is opened.
 *
 *   node tools/shoot.mjs            # expects http://127.0.0.1:1420
 *   SHOOT_BASE=http://127.0.0.1:4173/ node tools/shoot.mjs
 *
 * Outputs PNGs + report.json into .captures/ and exits non-zero when an
 * assertion fails or the page logged an error.
 */
import fs from "node:fs/promises";
import path from "node:path";
import puppeteer from "puppeteer-core";

const ROOT = path.resolve(import.meta.dirname, "..");
const OUT = path.join(ROOT, ".captures");
const EDGE =
  "C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe";
const BASE = process.env.SHOOT_BASE ?? "http://127.0.0.1:1420/";

const results = [];
const pageErrors = [];
const failures = [];

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function expect(label, condition, detail) {
  if (!condition) failures.push(`${label}${detail ? ` — ${detail}` : ""}`);
}

await fs.mkdir(OUT, { recursive: true });

const browser = await puppeteer.launch({
  executablePath: EDGE,
  headless: true,
  args: [
    "--force-device-scale-factor=1",
    "--force-color-profile=srgb",
    "--no-first-run",
    "--no-default-browser-check",
    "--disable-features=Translate",
  ],
  defaultViewport: null,
});

async function open(width, height, hash, { dark = false, prefs = null } = {}) {
  const context = await browser.createBrowserContext();
  const page = await context.newPage();
  page.on("console", (msg) => {
    if (msg.type() !== "error") return;
    // The 诊断 page throws once on purpose to exercise the error boundary;
    // React logs that error by design, so it is not a page failure.
    if (msg.text().includes("手动触发的测试错误")) return;
    pageErrors.push(`[console] ${msg.text()}`);
  });
  page.on("pageerror", (err) => {
    if (err.message.includes("手动触发的测试错误")) return;
    pageErrors.push(`[pageerror] ${err.message}`);
  });
  page.on("response", (res) => {
    if (res.status() >= 400) pageErrors.push(`[http ${res.status()}] ${res.url()}`);
  });
  await page.setViewport({ width, height, deviceScaleFactor: 1 });
  if (dark) {
    await page.emulateMediaFeatures([
      { name: "prefers-color-scheme", value: "dark" },
    ]);
  }
  if (prefs) {
    // Seed the stored preferences before the app boots, so the first paint
    // already uses the requested text / UI scale.
    await page.evaluateOnNewDocument((seed) => {
      try {
        for (const [key, value] of Object.entries(seed)) {
          window.localStorage.setItem(key, value);
        }
      } catch {
        /* ignore: private-mode storage failures just keep the defaults */
      }
    }, prefs);
  }
  await page.goto(`${BASE}#/${hash}`, { waitUntil: "networkidle2" });
  await page.waitForSelector("h2");
  await sleep(400);
  return { page, context };
}

async function measure(page) {
  return page.evaluate(() => {
    const doc = document.documentElement;
    const root = document.querySelector(".ui-scale-root");
    const aside = document.querySelector("aside");
    const kpi = document.querySelector(".kpi-grid");
    const h2 = document.querySelector("h2");
    const h3 = document.querySelector("h3");
    const num = document.querySelector(".num");
    const controls = document.querySelector("[data-window-controls]");
    const buttons = controls ? Array.from(controls.querySelectorAll("button")) : [];
    const headerRect = document.querySelector("h2")?.getBoundingClientRect() ?? null;
    const columns = kpi
      ? getComputedStyle(kpi).gridTemplateColumns.split(" ").filter(Boolean).length
      : 0;
    const font = (el) => (el ? getComputedStyle(el).fontFamily : null);

    /* ---- crisptext metrics (no fractional device pixels anywhere) ---- */
    const rootStyle = getComputedStyle(doc);

    // Every distinct rendered text size in the document.
    const seen = new Set();
    const sampled = [];
    for (const el of document.querySelectorAll(
      "h1,h2,h3,h4,p,span,button,label,a,li,input,textarea,select,th,td,strong",
    )) {
      if (sampled.length >= 400) break;
      const rect = el.getBoundingClientRect();
      if (rect.width < 2 || rect.height < 2) continue;
      const fs = parseFloat(getComputedStyle(el).fontSize);
      if (!Number.isFinite(fs)) continue;
      sampled.push(fs);
      seen.add(fs);
    }
    const fontSizes = [...seen].sort((a, b) => a - b);

    // Anything that can soften or resample the painted pixels.
    let blurred = 0;
    let scaledTransforms = 0;
    let textShadows = 0;
    let willChangeTransform = 0;
    const offenders = [];
    for (const el of document.querySelectorAll("*")) {
      const cs = getComputedStyle(el);
      const backdrop = cs.backdropFilter || cs.webkitBackdropFilter || "none";
      const filter = cs.filter || "none";
      if (
        (backdrop && backdrop !== "none") ||
        (filter !== "none" && filter.includes("blur"))
      ) {
        blurred += 1;
        if (offenders.length < 6) offenders.push(`blur:${el.tagName}`);
      }
      if (cs.textShadow && cs.textShadow !== "none") textShadows += 1;
      if (cs.willChange && cs.willChange.includes("transform")) {
        willChangeTransform += 1;
      }
      const transform = cs.transform;
      if (transform && transform !== "none") {
        const match = transform.match(/matrix(3d)?\(([^)]+)\)/);
        if (match) {
          const parts = match[2].split(",").map((value) => Number(value));
          const scaleX = parts[0];
          const scaleY = match[1] ? parts[5] : parts[3];
          if (Math.abs(scaleX - 1) > 1e-6 || Math.abs(scaleY - 1) > 1e-6) {
            scaledTransforms += 1;
            if (offenders.length < 6) offenders.push(`scale:${el.tagName}`);
          }
        }
      }
    }

    const readVar = (name) => rootStyle.getPropertyValue(name).trim();
    const toPx = (value) => {
      const parsed = Number.parseFloat(value);
      return Number.isFinite(parsed) ? parsed : null;
    };

    return {
      innerWidth: window.innerWidth,
      innerHeight: window.innerHeight,
      dpr: window.devicePixelRatio,
      scrollWidth: doc.scrollWidth,
      clientWidth: doc.clientWidth,
      rootFontSize: getComputedStyle(doc).fontSize,
      zoom: root ? Number.parseFloat(getComputedStyle(root).zoom) : 1,
      deviceFactor: toPx(readVar("--device-factor")),
      hairlinePx: toPx(readVar("--hairline")),
      fontSizes,
      sampledCount: sampled.length,
      textScaleVars: {
        sm: readVar("--fs-sm"),
        md: readVar("--fs-md"),
      },
      crisp: { blurred, scaledTransforms, textShadows, willChangeTransform, offenders },
      asideWidth: aside ? Math.round(aside.getBoundingClientRect().width) : 0,
      kpiColumns: columns,
      headingFont: font(h2),
      cardHeadingFont: font(h3),
      numFont: font(num),
      headerTop: headerRect ? Math.round(headerRect.top) : null,
      windowButtonCount: buttons.length,
      windowButtons: buttons.map((el) => {
        const rect = el.getBoundingClientRect();
        return {
          right: Math.round(rect.right),
          top: Math.round(rect.top),
          size: `${Math.round(rect.width)}x${Math.round(rect.height)}`,
        };
      }),
      dark: doc.classList.contains("dark"),
      cjkFontOk: document.fonts.check('16px "Microsoft YaHei UI"', "系统概览"),
      title: document.title,
    };
  });
}

/**
 * The crisp-text invariant (user requirement): text is rasterised at a whole
 * number of device pixels, nothing in the tree applies a resampling filter, and
 * no transform scales a subtree.
 *
 * `fontSize * zoom * devicePixelRatio` is the number of device pixels one glyph
 * box occupies. A whole number means the glyph outline is rasterised on the
 * pixel grid; 17.92 or 17.5 means a resampled outline, i.e. blur.
 */
function assertCrisp(name, metrics) {
  const dF = metrics.deviceFactor;
  expect(
    `${name}: --device-factor equals zoom x dpr`,
    typeof dF === "number" &&
      Math.abs(dF - metrics.zoom * metrics.dpr) < 1e-6,
    `deviceFactor=${dF} zoom=${metrics.zoom} dpr=${metrics.dpr}`,
  );

  const offGrid = metrics.fontSizes.filter(
    (fs) => Math.abs(fs * dF - Math.round(fs * dF)) > 0.001,
  );
  expect(
    `${name}: every text size is a whole number of device pixels`,
    offGrid.length === 0,
    `${offGrid.length}/${metrics.fontSizes.length} off-grid: ${offGrid
      .map((fs) => `${fs}px→${(fs * dF).toFixed(3)}dp`)
      .join(", ")}`,
  );

  // Crispness is a DEVICE-pixel property, never a CSS-pixel one: 14.4px at
  // dpr 1.25 is 18 device px and perfectly sharp, so a fractional CSS size is
  // not a failure. The assertion above is the only one that decides this.

  expect(
    `${name}: --hairline is one device pixel`,
    typeof metrics.hairlinePx === "number" &&
      Math.abs(metrics.hairlinePx * dF - Math.round(metrics.hairlinePx * dF)) <
        1e-3,
    `hairline=${metrics.hairlinePx}px x ${dF}`,
  );

  expect(
    `${name}: root font-size is fixed 16px`,
    metrics.rootFontSize === "16px",
    `rootFontSize=${metrics.rootFontSize}`,
  );

  expect(
    `${name}: no backdrop-filter / blur()`,
    metrics.crisp.blurred === 0,
    `${metrics.crisp.blurred} nodes ${metrics.crisp.offenders.join(" ")}`,
  );
  expect(
    `${name}: no scaling transform`,
    metrics.crisp.scaledTransforms === 0,
    `${metrics.crisp.scaledTransforms} nodes ${metrics.crisp.offenders.join(" ")}`,
  );
  expect(
    `${name}: no text-shadow`,
    metrics.crisp.textShadows === 0,
    `${metrics.crisp.textShadows} nodes`,
  );
  expect(
    `${name}: no will-change:transform`,
    metrics.crisp.willChangeTransform === 0,
    `${metrics.crisp.willChangeTransform} nodes`,
  );
  // Compact layouts simply carry less copy; the check exists to catch a blank
  // page, not to count words.
  const minSamples = metrics.clientWidth < 900 ? 12 : 20;
  expect(
    `${name}: measured text nodes`,
    metrics.sampledCount > minSamples && metrics.fontSizes.length > 0,
    `sampled=${metrics.sampledCount} sizes=${metrics.fontSizes.length}`,
  );
}

async function capture({ name, width, height, hash, dark = false }) {
  const { page, context } = await open(width, height, hash, { dark });
  const metrics = await measure(page);
  const file = path.join(OUT, `${name}.png`);
  await page.screenshot({ path: file });

  expect(
    `${name}: no horizontal overflow`,
    metrics.scrollWidth <= metrics.clientWidth,
    `scrollWidth ${metrics.scrollWidth} > clientWidth ${metrics.clientWidth}`,
  );
  expect(`${name}: dpr is 1`, metrics.dpr === 1, `dpr=${metrics.dpr}`);

  // The shell keeps a 36px chrome band above the content block (L-shape), so
  // the page header sits just below it — never under the window buttons.
  expect(
    `${name}: page header sits below the chrome band`,
    metrics.headerTop !== null &&
      metrics.headerTop >= 36 &&
      metrics.headerTop <= 120,
    `h2.top=${metrics.headerTop}`,
  );
  // ...and the three window buttons float in the top-right corner, flush with
  // the window edge instead of sitting in a bar of their own. Only the last
  // button can touch the right edge (the other two are laid out to its left),
  // so the cluster's right edge — not every single button — is what must sit
  // within 8px of `clientWidth`.
  const clusterRight = Math.max(
    ...metrics.windowButtons.map((b) => b.right),
    Number.NEGATIVE_INFINITY,
  );
  expect(
    `${name}: window buttons float top-right`,
    metrics.windowButtonCount === 3 &&
      clusterRight >= metrics.clientWidth - 8 &&
      metrics.windowButtons.every((b) => b.top <= 8),
    `clusterRight=${clusterRight} buttons=${JSON.stringify(metrics.windowButtons)} clientWidth=${metrics.clientWidth}`,
  );

  results.push({ name, file, viewport: `${width}x${height}`, hash, ...metrics });
  assertCrisp(name, metrics);
  await context.close();
  return metrics;
}

/* ------------------------------------------------------------------ pages */
await capture({ name: "overview-1280x720", width: 1280, height: 720, hash: "overview" });
await capture({ name: "overview-1024x600", width: 1024, height: 600, hash: "overview" });
await capture({ name: "overview-900x500", width: 900, height: 500, hash: "overview" });
await capture({ name: "overview-760x520", width: 760, height: 520, hash: "overview" });
// Frameless-chrome shots requested by the lead: the normal layout and a compact
// (<900) layout where the sidebar is collapsed to the floating expand button.
await capture({
  name: "overview-noframebar-1280x720",
  width: 1280,
  height: 720,
  hash: "overview",
});
await capture({
  name: "overview-noframebar-860x560",
  width: 860,
  height: 560,
  hash: "overview",
});
await capture({ name: "workspace-1280x720", width: 1280, height: 720, hash: "workspace" });
await capture({ name: "workspace-900x500", width: 900, height: 500, hash: "workspace" });
await capture({ name: "workspace-760x520", width: 760, height: 520, hash: "workspace" });
await capture({ name: "settings-1280x720", width: 1280, height: 720, hash: "settings" });
await capture({ name: "settings-1024x600", width: 1024, height: 600, hash: "settings" });
await capture({ name: "settings-900x500", width: 900, height: 500, hash: "settings" });
await capture({ name: "settings-760x520", width: 760, height: 520, hash: "settings" });
await capture({
  name: "overview-system-dark",
  width: 1280,
  height: 720,
  hash: "overview",
  dark: true,
});

/* -------------------------------------------- new pages: diagnostics / about */
for (const hash of ["diagnostics", "about"]) {
  for (const [width, height] of [
    [1280, 720],
    [1024, 600],
    [900, 500],
    [760, 520],
    [860, 560],
  ]) {
    await capture({
      name: `${hash}-${width}x${height}`,
      width,
      height,
      hash,
    });
  }
}
await capture({ name: "diagnostics-dark", width: 1280, height: 720, hash: "diagnostics", dark: true });
await capture({ name: "about-dark", width: 1280, height: 720, hash: "about", dark: true });

/* ---------------------------------------------- diagnostics page behaviour */
{
  const { page, context } = await open(1280, 720, "diagnostics");
  const text = await page.evaluate(() => document.body.innerText);
  for (const needle of [
    "诊断",
    "本机运行日志与渲染链路自检，便于定位白屏与缩放问题",
    "自动滚动",
    "复制全部",
    "导出 JSON",
    "触发测试错误",
    "环形缓冲上限 500",
  ]) {
    expect(`diagnostics copy: ${needle}`, text.includes(needle));
  }

  // Navigation itself must have produced log rows (side-effect of the routing
  // effect), otherwise the page would be an empty shell.
  const bootRowCount = await page.evaluate(
    () => document.querySelectorAll("[data-log-list] li").length,
  );
  expect("diagnostics has log rows", bootRowCount > 0, `rows=${bootRowCount}`);

  const clickByText = async (label) => {
    const index = await page.evaluate(
      (text) =>
        [...document.querySelectorAll("button")].findIndex((node) =>
          node.textContent.includes(text),
        ),
      label,
    );
    const buttons = await page.$$("button");
    await buttons[index].click();
  };

  // Navigation writes 导航 rows — exercise it before filtering, otherwise a
  // fresh boot only has the single 启动 entry.
  await clickByText("概览");
  await sleep(250);
  await clickByText("诊断");
  await sleep(250);

  // Two more rows exist now (概览 + 诊断), so the filter must strictly shrink it.
  const rowCount = await page.evaluate(
    () => document.querySelectorAll("[data-log-list] li").length,
  );
  expect("navigation appends log rows", rowCount >= 3, `rows=${rowCount}`);

  // Filtering: "导航" scope rows only.
  await page.focus('input[aria-label="搜索日志"]');
  await page.keyboard.sendCharacter("导航");
  await sleep(150);
  const filteredCount = await page.evaluate(
    () => document.querySelectorAll("[data-log-list] li").length,
  );
  expect(
    "diagnostics filter narrows the list",
    filteredCount > 0 && filteredCount < rowCount,
    `filtered=${filteredCount} total=${rowCount}`,
  );
  await page.screenshot({ path: path.join(OUT, "diagnostics-filtered.png") });
  results.push({
    name: "diagnostics-filtered",
    file: path.join(OUT, "diagnostics-filtered.png"),
    viewport: "1280x720",
    hash: "diagnostics",
  });

  // Error boundary: the in-page fallback replaces the page, the shell survives.
  await page.$eval('input[aria-label="搜索日志"]', (el) => {
    el.value = "";
    el.dispatchEvent(new Event("input", { bubbles: true }));
  });
  await clickByText("触发测试错误");
  await page.waitForFunction(
    () => document.body.innerText.includes("这块出错了"),
    { timeout: 3000 },
  );
  await page.screenshot({ path: path.join(OUT, "error-boundary.png") });
  const afterCrash = await page.evaluate(() => ({
    body: document.body.innerText,
    sidebarAlive: document.body.innerText.includes("本地桌面会话"),
  }));
  expect("error boundary shows the panel", afterCrash.body.includes("这块出错了"));
  expect("error boundary keeps the shell", afterCrash.sidebarAlive === true);
  results.push({
    name: "error-boundary",
    file: path.join(OUT, "error-boundary.png"),
    viewport: "1280x720",
    hash: "diagnostics",
  });

  await clickByText("重试");
  await sleep(300);
  const recovered = await page.evaluate(() =>
    document.body.innerText.includes("这块出错了"),
  );
  expect("error boundary retry restores the page", recovered === false);
  await context.close();
}

/* ------------------------------------------------------- command palette */
{
  const { page, context } = await open(1280, 720, "overview");

  // The sidebar trigger became an icon button, so compare the palette input
  // against a nav label instead: both are `text-sm` and must scale together.
  const triggerFont = await page.evaluate(() => {
    const item = document.querySelector("[data-sidebar-item] span");
    return item ? getComputedStyle(item).fontSize : null;
  });

  await page.keyboard.down("Control");
  await page.keyboard.press("KeyK");
  await page.keyboard.up("Control");
  await page.waitForSelector("[data-command-palette]", { timeout: 3000 });
  await sleep(200);

  const palette = await page.evaluate(() => {
    const root = document.querySelector("[data-command-palette]");
    const panel = root?.querySelector('[role="dialog"]');
    const input = root?.querySelector("input");
    const groups = [...root.querySelectorAll("[cmdk-group-heading]")].map(
      (node) => node.textContent,
    );
    const items = [...root.querySelectorAll("[cmdk-item]")].map(
      (node) => node.textContent,
    );
    return {
      overlay: root ? getComputedStyle(root) : null,
      panelBg: panel ? getComputedStyle(panel).backgroundColor : null,
      radius: panel ? getComputedStyle(panel).borderTopLeftRadius : null,
      inputFont: input ? getComputedStyle(input).fontSize : null,
      zoom: panel ? getComputedStyle(panel).zoom : null,
      groups,
      items,
      overlayBlur: root ? getComputedStyle(root).backdropFilter : null,
      panelFilter: panel ? getComputedStyle(panel).filter : null,
      panelTransform: panel ? getComputedStyle(panel).transform : null,
    };
  });

  expect(
    "palette renders all three groups",
    ["页面", "设置直达", "动作"].every((g) => palette.groups.includes(g)),
    JSON.stringify(palette.groups),
  );
  // 5 pages + 5 settings deep links + 4 actions + 7 accent commands.
  // Page count comes from the registry, so adding a page file must not break
  // this check: 5 settings + 4 actions + 7 accents are the fixed groups.
  const sidebarLabels = await page.evaluate(() =>
    [...document.querySelectorAll("[data-sidebar-item]")].map((el) =>
      (el.getAttribute("data-label") ?? el.textContent ?? "").trim(),
    ),
  );
  const expectedMinimum = sidebarLabels.length + 5 + 4 + 7;
  expect(
    "palette lists every entry (pages + 5 + 4 + 7)",
    palette.items.length >= expectedMinimum,
    `count=${palette.items.length} minimum=${expectedMinimum}`,
  );
  expect(
    "palette contains every sidebar page",
    sidebarLabels.every((label) =>
      palette.items.some((item) => item.startsWith(label)),
    ),
    JSON.stringify(sidebarLabels),
  );
  expect(
    "palette exposes the accent group",
    palette.groups.includes("强调色"),
    JSON.stringify(palette.groups),
  );
  expect(
    "palette font matches the sidebar labels",
    palette.inputFont === triggerFont && palette.inputFont !== null,
    `palette=${palette.inputFont} trigger=${triggerFont}`,
  );
  expect("palette is not blurred", palette.overlayBlur === "none" && palette.panelFilter === "none", JSON.stringify({ overlayBlur: palette.overlayBlur, panelFilter: palette.panelFilter }));
  expect("palette is not transform-scaled", palette.panelTransform === "none", `transform=${palette.panelTransform}`);
  expect("palette inherits the ui zoom", palette.zoom === "1", `zoom=${palette.zoom}`);

  await page.screenshot({ path: path.join(OUT, "command-palette.png") });
  results.push({
    name: "command-palette",
    file: path.join(OUT, "command-palette.png"),
    viewport: "1280x720",
    hash: "overview",
  });

  // Type → fuzzy filter → Enter → the hash really changes.
  await page.focus("[data-command-palette] input");
  await page.keyboard.sendCharacter("设置");
  await sleep(200);
  const filtered = await page.evaluate(() =>
    [...document.querySelectorAll("[data-command-palette] [cmdk-item]")].map(
      (node) => node.textContent,
    ),
  );
  expect(
    "palette filters on 设置",
    filtered.length > 0 && filtered.some((label) => label.includes("设置")),
    JSON.stringify(filtered),
  );
  await page.screenshot({ path: path.join(OUT, "command-palette-filtered.png") });
  results.push({
    name: "command-palette-filtered",
    file: path.join(OUT, "command-palette-filtered.png"),
    viewport: "1280x720",
    hash: "overview",
  });

  await page.keyboard.press("Enter");
  await sleep(350);
  const afterEnter = await page.evaluate(() => location.hash);
  expect(
    "palette Enter navigates",
    afterEnter === "#/settings",
    `hash=${afterEnter}`,
  );
  expect(
    "palette closes after Enter",
    (await page.$("[data-command-palette]")) === null,
  );

  // Esc closes without navigating.
  await page.keyboard.down("Control");
  await page.keyboard.press("KeyK");
  await page.keyboard.up("Control");
  await page.waitForSelector("[data-command-palette]", { timeout: 3000 });
  await page.keyboard.press("Escape");
  await sleep(250);
  expect(
    "palette Esc closes",
    (await page.$("[data-command-palette]")) === null,
  );

  // Deep link: "界面缩放" lands on settings and rings that row.
  await page.keyboard.down("Control");
  await page.keyboard.press("KeyK");
  await page.keyboard.up("Control");
  await page.waitForSelector("[data-command-palette]", { timeout: 3000 });
  await page.focus("[data-command-palette] input");
  await page.keyboard.sendCharacter("界面缩放");
  await sleep(200);
  await page.keyboard.press("Enter");
  await sleep(450);
  const deepLink = await page.evaluate(() => {
    const row = document.getElementById("setting-ui-scale");
    return {
      hash: location.hash,
      ring: row ? getComputedStyle(row).boxShadow : null,
      inView: row ? row.getBoundingClientRect().top < window.innerHeight : false,
    };
  });
  expect("palette deep link changes hash", deepLink.hash === "#/settings", `hash=${deepLink.hash}`);
  expect(
    "palette deep link rings the row",
    deepLink.ring !== null && deepLink.ring !== "none",
    `boxShadow=${deepLink.ring}`,
  );
  expect("palette deep link scrolls the row into view", deepLink.inView === true);

  await context.close();
}
/* ------------------------------------------------- sidebar drag / collapse */
{
  const { page, context } = await open(1280, 720, "overview");
  const dragTo = async (x) => {
    const handle = await page.$('[role="separator"]');
    const box = await handle.boundingBox();
    await page.mouse.move(box.x + box.width / 2, box.y + 160);
    await page.mouse.down();
    await page.mouse.move(x, box.y + 160, { steps: 10 });
    await page.mouse.up();
    await sleep(350);
  };

  await dragTo(1200);
  let metrics = await measure(page);
  expect("sidebar drag max", metrics.asideWidth === 380, `width=${metrics.asideWidth}`);
  await page.screenshot({ path: path.join(OUT, "sidebar-drag-380.png") });
  results.push({ name: "sidebar-drag-380", file: path.join(OUT, "sidebar-drag-380.png"), viewport: "1280x720", hash: "overview", ...metrics });

  await dragTo(60);
  metrics = await measure(page);
  expect("sidebar drag min", metrics.asideWidth === 200, `width=${metrics.asideWidth}`);
  await page.screenshot({ path: path.join(OUT, "sidebar-drag-200.png") });
  results.push({ name: "sidebar-drag-200", file: path.join(OUT, "sidebar-drag-200.png"), viewport: "1280x720", hash: "overview", ...metrics });

  const stored = await page.evaluate(() => window.localStorage.getItem("forui:sidebarWidth"));
  expect("sidebar width persisted", stored === "200", `stored=${stored}`);

  const collapse = await page.$('button[aria-label="收起侧边栏"]');
  await collapse.click();
  await sleep(400);
  metrics = await measure(page);
  // The collapse target is the 56 px icon rail, not a hidden sidebar: the
  // narrowest allowed form is a fixed column of square icons.
  expect(
    "sidebar collapses to the 56 px rail",
    Math.abs(metrics.asideWidth - 56) <= 1,
    `width=${metrics.asideWidth}`,
  );
  await page.screenshot({ path: path.join(OUT, "sidebar-collapsed.png") });
  results.push({ name: "sidebar-collapsed", file: path.join(OUT, "sidebar-collapsed.png"), viewport: "1280x720", hash: "overview", ...metrics });

  await context.close();
}

/* --------------------------------------------------------- compact drawer */
{
  const { page, context } = await open(800, 560, "overview");
  let metrics = await measure(page);
  expect("compact hides pinned sidebar", metrics.asideWidth === 0, `width=${metrics.asideWidth}`);
  await page.screenshot({ path: path.join(OUT, "overview-compact-800x560.png") });
  results.push({ name: "overview-compact-800x560", file: path.join(OUT, "overview-compact-800x560.png"), viewport: "800x560", hash: "overview", ...metrics });

  const expand = await page.$('button[aria-label="展开侧边栏"]');
  expect("expand button exists", expand !== null);
  await expand.click();
  await sleep(450);
  metrics = await measure(page);
  expect("drawer opens", metrics.asideWidth > 0, `width=${metrics.asideWidth}`);
  await page.screenshot({ path: path.join(OUT, "drawer-open-800x560.png") });
  results.push({ name: "drawer-open-800x560", file: path.join(OUT, "drawer-open-800x560.png"), viewport: "800x560", hash: "overview", ...metrics });

  await context.close();
}

/* ------------------------------------------------------------- theme cycle */
{
  const { page, context } = await open(1280, 720, "overview");
  const themeButton = await page.$('button[aria-label^="主题："]');
  const label = await page.evaluate((el) => el.getAttribute("aria-label"), themeButton);
  expect("theme button starts on 跟随系统", label === "主题：跟随系统", `label=${label}`);

  await themeButton.click();
  await sleep(250);
  const afterFirst = await measure(page);
  expect("first click is light", afterFirst.dark === false, `dark=${afterFirst.dark}`);

  await themeButton.click();
  await sleep(350);
  const afterSecond = await measure(page);
  expect("second click is dark", afterSecond.dark === true, `dark=${afterSecond.dark}`);
  await page.screenshot({ path: path.join(OUT, "overview-dark.png") });
  results.push({ name: "overview-dark", file: path.join(OUT, "overview-dark.png"), viewport: "1280x720", hash: "overview", ...afterSecond });

  await context.close();
}

/* --------------------------------------------------------- content checks */
{
  const { page, context } = await open(1280, 720, "overview");
  const text = await page.evaluate(() => document.body.innerText);
  const mustHave = [
    "导航",
    "概览",
    "工作区",
    "设置",
    "本地桌面会话",
    "Administrator",
    "系统概览",
    "适用于 Windows 横屏桌面端的多栏信息布局骨架 ← 热重载已生效",
    "活跃模块",
    "本周构建",
    "待处理项",
    "平均响应",
    "当前发布周期进度",
    "已完成桌面端主题适配与核心导航骨架，剩余测试验证阶段。",
    "后台同步任务",
    "Forui 设计规范已启用",
    "最近动态",
    "点击条目可触发通知反馈",
    "Windows 横屏窗口初始化",
    "FSidebar 侧边导航装配",
    "FTheme 桌面主题注入",
  ];
  for (const needle of mustHave) {
    expect(`copy present: ${needle}`, text.includes(needle));
  }

  const metrics = await measure(page);
  expect("kpi has 4 columns at 1280", metrics.kpiColumns === 4, `columns=${metrics.kpiColumns}`);
  expect("metrics use Segoe UI", (metrics.numFont ?? "").includes("Segoe UI"), metrics.numFont);
  expect("headings use Georgia", (metrics.headingFont ?? "").includes("Georgia"), metrics.headingFont);
  expect("CJK font available", metrics.cjkFontOk === true);
  const dragRegions = await page.evaluate(() => {
    const heading = document.querySelector("h2");
    return {
      total: document.querySelectorAll("[data-tauri-drag-region]").length,
      headerDraggable: heading
        ? heading.closest("[data-tauri-drag-region]") !== null
        : false,
    };
  });
  expect("page header is a window drag region", dragRegions.headerDraggable === true);
  expect(
    "sidebar brand is a window drag region",
    dragRegions.total >= 2,
    `count=${dragRegions.total}`,
  );

  results.push({ name: "content-1280x720", viewport: "1280x720", hash: "overview", ...metrics });
  await context.close();
}

/* ------------------------------------------- crisp-text matrix (9 combos) */
{
  const TEXT_SCALES = [1.0, 1.1, 1.28];
  const UI_SCALES = [1.0, 1.25, 1.5];
  const matrix = [];

  for (const fontScale of TEXT_SCALES) {
    for (const uiScale of UI_SCALES) {
      const name = `crisp-f${Math.round(fontScale * 100)}-u${Math.round(uiScale * 100)}`;
      const { page, context } = await open(1280, 720, "overview", {
        prefs: {
          "forui.fontScale": String(fontScale),
          "forui.uiScale": String(uiScale),
        },
      });
      const metrics = await measure(page);
      const file = path.join(OUT, `${name}.png`);
      await page.screenshot({ path: file });

      // The seeded preferences must have reached the runtime.
      expect(
        `${name}: ui scale applied`,
        Math.abs(metrics.zoom - uiScale) < 1e-6,
        `zoom=${metrics.zoom} expected=${uiScale}`,
      );
      assertCrisp(name, metrics);

      matrix.push({
        fontScale,
        uiScale,
        zoom: metrics.zoom,
        dpr: metrics.dpr,
        deviceFactor: metrics.deviceFactor,
        hairline: metrics.hairlinePx,
        textSizes: metrics.fontSizes,
        fsSm: metrics.textScaleVars.sm,
        fsMd: metrics.textScaleVars.md,
        shots: path.basename(file),
      });
      results.push({ name, file, viewport: "1280x720", hash: "overview", ...metrics });
      await context.close();
    }
  }

  await fs.writeFile(
    path.join(OUT, "crisp-matrix.json"),
    JSON.stringify(matrix, null, 2),
    "utf8",
  );
  console.log("crisp matrix:", JSON.stringify(matrix, null, 2));
}

/* ------------------------------ overlay parity + untruncated sidebar labels */
{
  const { page, context } = await open(1280, 720, "settings", {
    prefs: { "forui.fontScale": "1.28", "forui.uiScale": "1.0" },
  });

  // Nothing in the sidebar may elide: the brand, the subtitle and the user card
  // stay complete (they wrap instead of showing `Forui D...`).
  const labels = await page.evaluate(() => {
    const aside = document.querySelector("aside");
    const spans = [...(aside?.querySelectorAll("span") ?? [])];
    const pick = (text) =>
      spans.find((el) => el.textContent?.trim() === text) ?? null;
    const box = (el) =>
      el && {
        text: el.textContent?.trim() ?? "",
        client: el.clientWidth,
        scroll: el.scrollWidth,
        overflow: getComputedStyle(el).textOverflow,
        whiteSpace: getComputedStyle(el).whiteSpace,
      };
    return {
      brand: box(pick("Forui Desktop")),
      subtitle: box(pick("Windows Skeleton")),
      user: box(pick("Administrator")),
      session: box(pick("本地桌面会话")),
      versionBadge: pick("v1.0"),
    };
  });

  for (const [key, value] of Object.entries(labels)) {
    if (key === "versionBadge") continue;
    expect(
      `sidebar ${key} is rendered in full (no ellipsis)`,
      value !== null &&
        value.scroll <= value.client + 1 &&
        value.overflow !== "ellipsis",
      JSON.stringify(value),
    );
  }
  expect(
    "sidebar: the v1.0 badge is gone",
    labels.versionBadge === null,
    JSON.stringify(labels.versionBadge?.textContent),
  );

  // The density <Select> is portaled to <body>, outside the zoom box: its panel
  // has to re-apply `--ui-scale` or the options come out 1x too large.
  await page.click('[role="combobox"]');
  await page.waitForSelector('[role="listbox"]', { timeout: 4000 });
  const parity = await page.evaluate(() => {
    const trigger = document.querySelector('[role="combobox"]');
    const listbox = document.querySelector('[role="listbox"]');
    const option = document.querySelector('[role="option"]');
    const uiScale = parseFloat(
      getComputedStyle(document.documentElement).getPropertyValue("--ui-scale"),
    );
    const dF = parseFloat(
      document.documentElement.style.getPropertyValue("--device-factor") || "1",
    );
    const size = (el) => (el ? parseFloat(getComputedStyle(el).fontSize) : NaN);
    const tr = trigger?.getBoundingClientRect();
    const lb = listbox?.getBoundingClientRect();
    return {
      triggerFont: size(trigger),
      optionFont: size(option),
      listboxZoom: parseFloat(getComputedStyle(listbox).zoom || "1"),
      uiScale,
      deviceFactor: dF,
      triggerTop: tr ? Math.round(tr.top) : null,
      triggerBottom: tr ? Math.round(tr.bottom) : null,
      listboxTop: lb ? Math.round(lb.top) : null,
      listboxBottom: lb ? Math.round(lb.bottom) : null,
      optionsText: [...document.querySelectorAll('[role="option"]')].map((o) =>
        o.textContent?.trim(),
      ),
    };
  });

  expect(
    "select options match the trigger's rendered size",
    Math.abs(parity.optionFont - parity.triggerFont) < 0.01,
    `option=${parity.optionFont}px trigger=${parity.triggerFont}px`,
  );
  expect(
    "select listbox re-applies --ui-scale",
    Math.abs(parity.listboxZoom - parity.uiScale) < 1e-6,
    `zoom=${parity.listboxZoom} ui=${parity.uiScale}`,
  );
  expect(
    "select listbox is anchored to the trigger (below, or flipped above)",
    (parity.listboxTop !== null &&
      parity.triggerBottom !== null &&
      parity.listboxTop >= parity.triggerBottom - 2) ||
      (parity.listboxBottom !== null &&
        parity.triggerTop !== null &&
        parity.listboxBottom <= parity.triggerTop + 2),
    `top=${parity.listboxTop} triggerBottom=${parity.triggerBottom} listboxBottom=${parity.listboxBottom} triggerTop=${parity.triggerTop}`,
  );
  expect(
    "select lists all three density options",
    parity.optionsText.length === 3,
    JSON.stringify(parity.optionsText),
  );

  await page.screenshot({ path: path.join(OUT, "select-open.png") });
  results.push({ name: "select-open", ...parity });
  await page.keyboard.press("Escape");

  /* ------------------------------------------------ shell structure (light) */
  await page.setViewport({ width: 1280, height: 720 });
  await page.goto(`${BASE}#overview`, { waitUntil: "networkidle0" });
  await page.waitForSelector("aside");
  await page.waitForFunction(
    () => document.body.innerText.includes("后台同步任务"),
    { timeout: 5000 },
  );
  await new Promise((r) => setTimeout(r, 200));

  const shell = await page.evaluate(() => {
    const aside = document.querySelector("aside");
    const main = document.querySelector("main");
    const band = main?.parentElement?.firstElementChild;
    const h2 = document.querySelector("main h2");
    const cs = (el) => (el ? getComputedStyle(el) : null);
    const label = [...document.querySelectorAll("main span")].find(
      (s) => s.textContent?.trim() === "后台同步任务",
    );
    const row = label?.parentElement;
    const card = row?.closest("[data-slot='card']") ?? row?.closest(".rounded-xl");
    const pr = row?.getBoundingClientRect();
    const cr = card?.getBoundingClientRect();
    return {
      asideBorderRight: cs(aside)?.borderRightWidth ?? null,
      mainBorderLeft: cs(main)?.borderLeftWidth ?? null,
      asideBg: cs(aside)?.backgroundColor ?? null,
      bandBg: (() => {
        let el = band;
        let bg = "rgba(0, 0, 0, 0)";
        while (el && (bg === "rgba(0, 0, 0, 0)" || bg === "transparent")) {
          bg = getComputedStyle(el).backgroundColor;
          el = el.parentElement;
        }
        return bg;
      })(),
      mainBg: cs(main)?.backgroundColor ?? null,
      mainRadius: cs(main)?.borderTopLeftRadius ?? null,
      h2Top: h2 ? Math.round(h2.getBoundingClientRect().top) : null,
      progressRight: pr ? Math.round(pr.right) : null,
      cardRight: cr ? Math.round(cr.right) : null,
    };
  });

  expect(
    "aside and content are separated by colour, not by a line",
    shell.asideBorderRight === "0px" && shell.mainBorderLeft === "0px",
    JSON.stringify(shell),
  );
  expect(
    "chrome and content really differ in colour",
    shell.bandBg !== null && shell.bandBg !== shell.mainBg,
    `band=${shell.bandBg} main=${shell.mainBg}`,
  );
  expect(
    "page title clears the chrome band",
    shell.h2Top !== null && shell.h2Top >= 44,
    `h2Top=${shell.h2Top}`,
  );
  expect(
    "content block has a soft top-left radius",
    parseFloat(shell.mainRadius) >= 8,
    `radius=${shell.mainRadius}`,
  );
  expect(
    "progress row stays inside its card",
    shell.progressRight !== null &&
      shell.cardRight !== null &&
      shell.progressRight <= shell.cardRight + 1,
    `progressRight=${shell.progressRight} cardRight=${shell.cardRight}`,
  );

  await page.screenshot({ path: path.join(OUT, "shell-light.png") });
  results.push({ name: "shell-light", ...shell });

  /* ------------------------------------------------- shell structure (dark) */
  await page.evaluate(() => document.documentElement.classList.add("dark"));
  await new Promise((r) => setTimeout(r, 150));
  const shellDark = await page.evaluate(() => {
    const cs = (sel) => {
      const el = document.querySelector(sel);
      return el ? getComputedStyle(el).backgroundColor : null;
    };
    const main = document.querySelector("main");
    const band = main?.parentElement?.firstElementChild;
    return {
      bandBg: (() => {
        let el = band;
        let bg = "rgba(0, 0, 0, 0)";
        while (el && (bg === "rgba(0, 0, 0, 0)" || bg === "transparent")) {
          bg = getComputedStyle(el).backgroundColor;
          el = el.parentElement;
        }
        return bg;
      })(),
      mainBg: main ? getComputedStyle(main).backgroundColor : null,
    };
  });
  expect(
    "dark mode also separates chrome from content by colour",
    shellDark.bandBg !== shellDark.mainBg,
    JSON.stringify(shellDark),
  );
  await page.screenshot({ path: path.join(OUT, "shell-dark.png") });
  results.push({ name: "shell-dark", ...shellDark });

  await page.evaluate(() => document.documentElement.classList.remove("dark"));
  await page.reload({ waitUntil: "networkidle0" });
  await page.waitForSelector("aside");
  await new Promise((r) => setTimeout(r, 200));

  // Collapsed state: the toggle must stay reachable at the window's top-left.
  await page.evaluate(() => {
    const btn = [...document.querySelectorAll('[aria-label="收起侧边栏"]')].find(
      (b) => b.offsetParent !== null,
    );
    btn?.click();
  });
  await new Promise((r) => setTimeout(r, 400));
  const collapsed = await page.evaluate(() => ({
    asideWidth: document.querySelector("aside")?.getBoundingClientRect().width ?? -1,
    expander: (() => {
      const el = document.querySelector('[aria-label="展开侧边栏"]');
      const r = el?.getBoundingClientRect();
      return r ? { x: Math.round(r.x), y: Math.round(r.y) } : null;
    })(),
  }));
  expect(
    "collapsed sidebar leaves a visible expander at the top-left",
    collapsed.expander !== null &&
      collapsed.expander.x < 80 &&
      collapsed.expander.y < 40,
    JSON.stringify(collapsed),
  );
  await page.screenshot({ path: path.join(OUT, "sidebar-collapsed.png") });
  results.push({ name: "sidebar-collapsed", ...collapsed, ...labels });
  await context.close();
}


/* ------------------------------------------------ batch 2: theme / fonts */
const DARK_LEVEL_VARS = [
  "--background", "--card", "--popover", "--chrome", "--sidebar", "--secondary",
  "--muted", "--accent", "--input", "--border", "--foreground", "--card-foreground",
  "--popover-foreground", "--muted-foreground", "--secondary-foreground",
];

function parseOklch(value) {
  const m = /oklch\(\s*([\d.]+)\s+([\d.]+)\s+([\d.]+)/.exec(String(value));
  if (!m) return null;
  return { L: Number(m[1]), C: Number(m[2]), h: Number(m[3]) };
}

/** WCAG relative luminance of an oklch() colour (D65, clamped). */
function luminance(value) {
  const c = parseOklch(value);
  if (!c) return null;
  const rad = (c.h * Math.PI) / 180;
  const a = c.C * Math.cos(rad);
  const b = c.C * Math.sin(rad);
  const l_ = c.L + 0.3963377774 * a + 0.2158037573 * b;
  const m_ = c.L - 0.1055613458 * a - 0.0638541728 * b;
  const s_ = c.L - 0.0894841775 * a - 1.291485548 * b;
  const l = l_ ** 3, m = m_ ** 3, s = s_ ** 3;
  const r = 4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s;
  const g = -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s;
  const bl = -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s;
  const clamp = (v) => Math.min(1, Math.max(0, v));
  return 0.2126 * clamp(r) + 0.7152 * clamp(g) + 0.0722 * clamp(bl);
}

function contrastRatio(a, b) {
  const ya = luminance(a);
  const yb = luminance(b);
  if (ya === null || yb === null) return null;
  return (Math.max(ya, yb) + 0.05) / (Math.min(ya, yb) + 0.05);
}

async function readTheme(page) {
  return page.evaluate((names) => {
    const root = document.documentElement;
    const cs = getComputedStyle(root);
    const keys = [
      "background", "foreground", "muted-foreground", "primary", "accent",
      "chrome", "card", "border", "secondary", "sidebar", "input", "popover",
    ];
    return {
      dark: root.classList.contains("dark"),
      vars: Object.fromEntries(keys.map((k) => [k, cs.getPropertyValue(`--${k}`).trim()])),
      inline: Object.fromEntries(names.map((n) => [n, root.style.getPropertyValue(n)])),
      accentAttr: root.dataset.accent,
      fontUi: root.dataset.fontUi,
      fontHeading: root.dataset.fontHeading,
    };
  }, DARK_LEVEL_VARS);
}

const DARK_EXPECT = { 0: 0.16, 50: 0.23, 100: 0.3 };
for (const level of [0, 50, 100]) {
  const { page, context } = await open(1280, 720, "settings", {
    prefs: { "forui.themeMode": "dark", "forui.darkLevel": String(level) },
  });
  const t = await readTheme(page);
  const bg = parseOklch(t.vars.background);
  const fgContrast = contrastRatio(t.vars.foreground, t.vars.background);
  const mutedContrast = contrastRatio(t.vars["muted-foreground"], t.vars.background);

  expect(
    `dark-level ${level}: --background L = ${DARK_EXPECT[level]}`,
    bg !== null && Math.abs(bg.L - DARK_EXPECT[level]) <= 0.005,
    `background=${t.vars.background}`,
  );
  expect(
    `dark-level ${level}: foreground contrast >= 13:1`,
    fgContrast !== null && fgContrast >= 13,
    `contrast=${fgContrast?.toFixed(2)} fg=${t.vars.foreground}`,
  );
  expect(
    `dark-level ${level}: muted-foreground contrast >= 5.4:1`,
    mutedContrast !== null && mutedContrast >= 5.4,
    `contrast=${mutedContrast?.toFixed(2)}`,
  );
  expect(
    `dark-level ${level}: ramp is written inline`,
    t.inline["--background"] === t.vars.background,
    `inline=${t.inline["--background"]}`,
  );

  await page.screenshot({ path: path.join(OUT, `dark-level-${level}.png`) });
  results.push({
    name: `dark-level-${level}`,
    background: t.vars.background,
    contrast: Number(fgContrast?.toFixed(2)),
    mutedContrast: Number(mutedContrast?.toFixed(2)),
  });
  await context.close();
}

/* Light mode must not carry a single ramp override. */
{
  const { page, context } = await open(1280, 720, "settings", {
    prefs: { "forui.themeMode": "dark", "forui.darkLevel": "100" },
  });
  await page.evaluate(() => {
    const group = document.querySelector('[role="group"][aria-label="主题模式"]');
    const button = [...(group?.querySelectorAll("button") ?? [])].find(
      (b) => b.textContent.trim() === "浅色",
    );
    button?.click();
  });
  await sleep(300);
  const t = await readTheme(page);
  const leftovers = DARK_LEVEL_VARS.filter((name) => t.inline[name] !== "");
  expect(
    "light mode removes every dark-level override",
    leftovers.length === 0 && !t.dark,
    `leftovers=${JSON.stringify(leftovers)}`,
  );
  expect(
    "light mode background is the light palette again",
    (parseOklch(t.vars.background)?.L ?? 0) > 0.9,
    `background=${t.vars.background}`,
  );
  results.push({ name: "dark-level-light-cleanup", background: t.vars.background });
  await context.close();
}

/* Accent swatches: click every one and compare the computed primary. */
const ACCENT_TABLE = [
  ["中性", "neutral", "oklch(0.21 0.006 285.885)"],
  ["蓝", "blue", "oklch(0.55 0.19 255)"],
  ["青", "teal", "oklch(0.53 0.12 195)"],
  ["绿", "green", "oklch(0.53 0.16 152)"],
  ["紫", "violet", "oklch(0.55 0.21 296)"],
  ["玫瑰", "rose", "oklch(0.57 0.2 16)"],
  ["橙", "orange", "oklch(0.56 0.17 45)"],
];
{
  const { page, context } = await open(1280, 720, "settings", {
    prefs: { "forui.themeMode": "light" },
  });
  for (const [label, value, expected] of ACCENT_TABLE) {
    await page.click(`[aria-label="强调色：${label}"]`);
    await sleep(180);
    const read = await page.evaluate(() => {
      const root = document.documentElement;
      const cs = getComputedStyle(root);
      const marker = document.querySelector("[data-sidebar-marker]");
      return {
        attr: root.dataset.accent,
        primary: cs.getPropertyValue("--primary").trim(),
        markerBg: marker ? getComputedStyle(marker).backgroundColor : null,
        stored: localStorage.getItem("forui.accent"),
      };
    });
    expect(
      `accent ${value}: --primary is ${expected}`,
      read.primary === expected,
      `got ${read.primary}`,
    );
    expect(
      `accent ${value}: html[data-accent]`,
      read.attr === value && read.stored === value,
      `attr=${read.attr} stored=${read.stored}`,
    );
    expect(
      `accent ${value}: primary marker follows`,
      (read.markerBg ?? "").replace(/\s+/g, " ").includes(
        expected.replace("oklch(", "oklch("),
      ),
      `markerBg=${read.markerBg}`,
    );
    const ratio = contrastRatio(expected, "oklch(0.985 0 0)");
    expect(
      `accent ${value}: white-on-primary contrast >= 4.5`,
      ratio !== null && ratio >= 4.5,
      `contrast=${ratio?.toFixed(2)}`,
    );
    results.push({ name: `accent-${value}`, primary: read.primary, contrast: Number(ratio?.toFixed(2)) });
  }
  await page.click('[aria-label="强调色：蓝"]');
  await sleep(200);
  const appearance = await page.$('[data-tile-group="外观与主题"]');
  if (appearance) {
    await appearance.scrollIntoView();
    await sleep(200);
    await appearance.screenshot({ path: path.join(OUT, "accent-grid.png") });
    await appearance.screenshot({ path: path.join(OUT, "settings-appearance.png") });
    results.push({ name: "accent-grid", element: "外观与主题" });
  } else {
    expect("settings: 外观与主题 group exists", false, "selector returned null");
  }
  await context.close();
}

/* Startup group: two rows, each with a role=switch.
 *
 * Deliberately NOT asserting on/off state: the Rust `settings_*` commands are
 * owned by a parallel executor and may not be compiled into the dev build yet,
 * so the rows legitimately render as 读取失败/不可用. Only structure is stable. */
{
  const { page, context } = await open(1280, 720, "settings", {
    prefs: { "forui.themeMode": "light" },
  });
  const startup = await page.evaluate(() => {
    const readRow = (id) => {
      const row = document.getElementById(id);
      if (!row) return null;
      const sw = row.querySelector('[role="switch"]');
      return {
        text: (row.textContent ?? "").replace(/\s+/g, " ").trim(),
        dataSettingRow: row.getAttribute("data-setting-row"),
        switch: Boolean(sw),
        ariaLabel: sw?.getAttribute("aria-label") ?? null,
        // Recorded for the report, never asserted (state is backend-owned).
        checked: sw?.getAttribute("aria-checked") ?? null,
        disabled: sw?.disabled ?? null,
      };
    };
    const group = document.querySelector('[data-tile-group="启动"]');
    return {
      group: Boolean(group),
      autostart: readRow("setting-autostart"),
      silent: readRow("setting-silent-start"),
      switchCount: document.querySelectorAll(
        '[id="setting-autostart"] [role="switch"], [id="setting-silent-start"] [role="switch"]',
      ).length,
    };
  });
  expect("settings: 「启动」group exists", startup.group, JSON.stringify(startup));
  expect(
    "settings: 开机自启 row has a role=switch",
    Boolean(startup.autostart?.switch) && startup.autostart.text.includes("开机自启"),
    JSON.stringify(startup.autostart),
  );
  expect(
    "settings: 静默启动到托盘 row has a role=switch",
    Boolean(startup.silent?.switch) &&
      startup.silent.text.includes("静默启动到托盘"),
    JSON.stringify(startup.silent),
  );
  expect(
    "settings: both startup rows are anchored with data-setting-row",
    startup.autostart?.dataSettingRow === "autostart" &&
      startup.silent?.dataSettingRow === "silent-start",
    JSON.stringify({
      autostart: startup.autostart?.dataSettingRow,
      silent: startup.silent?.dataSettingRow,
    }),
  );
  expect(
    "settings: exactly two switches in the startup group",
    startup.switchCount === 2,
    `switchCount=${startup.switchCount}`,
  );
  const startupGroup = await page.$('[data-tile-group="启动"]');
  if (startupGroup) {
    await startupGroup.scrollIntoView();
    await sleep(200);
    await startupGroup.screenshot({ path: path.join(OUT, "settings-startup.png") });
    results.push({ name: "settings-startup", group: "启动", switchCount: startup.switchCount });
  }
  await context.close();
}

/* Font matrix: 3 interface families x 3 heading families. */
const FONT_UI_EXPECT = { system: "Segoe UI Variable Text", inter: "Inter", noto: "Noto Sans SC" };
const FONT_HEAD_EXPECT = { sans: null, serif: "Noto Serif SC", mono: "Consolas" };
{
  const { page, context } = await open(1280, 720, "settings", {
    prefs: { "forui.themeMode": "light", "forui.fontScale": "1.28" },
  });
  const baseFs = await page.evaluate(() => {
    const cs = getComputedStyle(document.documentElement);
    return cs.getPropertyValue("--fs-sm").trim();
  });
  for (const ui of ["system", "inter", "noto"]) {
    for (const heading of ["sans", "serif", "mono"]) {
      await page.click(`[role="group"][aria-label="界面字体"] [data-font-option="${ui}"]`);
      await sleep(90);
      await page.click(`[role="group"][aria-label="标题字体"] [data-font-option="${heading}"]`);
      await sleep(120);
      const read = await page.evaluate(() => {
        const body = getComputedStyle(document.body);
        const h2 = document.querySelector("h2");
        const h2s = h2 ? getComputedStyle(h2) : null;
        return {
          body: body.fontFamily,
          h2: h2s?.fontFamily ?? "",
          fs: getComputedStyle(document.documentElement).getPropertyValue("--fs-sm").trim(),
          transforms: [body.transform, h2s?.transform, body.filter, h2s?.filter],
          storedUi: localStorage.getItem("forui.fontUi"),
          storedHeading: localStorage.getItem("forui.fontHeading"),
        };
      });
      const uiFamily = FONT_UI_EXPECT[ui];
      expect(
        `font ${ui}/${heading}: body uses ${uiFamily}`,
        read.body.includes(uiFamily),
        `body=${read.body}`,
      );
      const headFamily = FONT_HEAD_EXPECT[heading];
      if (headFamily) {
        expect(
          `font ${ui}/${heading}: h2 uses ${headFamily}`,
          read.h2.includes(headFamily),
          `h2=${read.h2}`,
        );
      } else {
        expect(
          `font ${ui}/${heading}: sans heading follows the interface font`,
          read.h2.includes(uiFamily),
          `h2=${read.h2}`,
        );
      }
      expect(
        `font ${ui}/${heading}: no transform / filter`,
        read.transforms.every((v) => v === "none"),
        JSON.stringify(read.transforms),
      );
      expect(
        `font ${ui}/${heading}: --fs-sm unchanged`,
        read.fs === baseFs,
        `${read.fs} vs ${baseFs}`,
      );
      if (ui === "inter" && heading === "sans") {
        await page.screenshot({ path: path.join(OUT, "font-inter.png") });
        results.push({ name: "font-inter", body: read.body });
      }
      if (ui === "system" && heading === "serif") {
        await page.screenshot({ path: path.join(OUT, "font-serif-title.png") });
        results.push({ name: "font-serif-title", h2: read.h2 });
      }
    }
  }
  await context.close();
}

/* Sidebar selected state: contrast + a real background difference. */
async function measureSidebar(page) {
  return page.evaluate(() => {
    const bgOf = (el) => {
      let node = el;
      while (node) {
        const bg = getComputedStyle(node).backgroundColor;
        if (bg && bg !== "rgba(0, 0, 0, 0)" && bg !== "transparent") return bg;
        node = node.parentElement;
      }
      return "rgba(0, 0, 0, 0)";
    };
    const items = [...document.querySelectorAll("[data-sidebar-item]")];
    const selected = items.find((el) => el.dataset.selected === "true");
    const other = items.find((el) => el.dataset.selected === "false");
    if (!selected || !other) return null;
    const cs = getComputedStyle(selected);
    const co = getComputedStyle(other);
    return {
      hoverBg: bgOf(selected),
      selectedBg: cs.backgroundColor,
      selectedColor: cs.color,
      otherBg: co.backgroundColor,
      otherColor: co.color,
      marker: Boolean(selected.querySelector("[data-sidebar-marker]")),
    };
  });
}
for (const dark of [false, true]) {
  const { page, context } = await open(1280, 720, "overview", { dark, prefs: dark ? { "forui.themeMode": "dark" } : { "forui.themeMode": "light" } });
  const sb = await measureSidebar(page);
  const ratio = sb ? contrastRatio(sb.selectedColor, sb.hoverBg) : null;
  expect(
    `sidebar(${dark ? "dark" : "light"}): selected item found`,
    sb !== null,
    "no [data-selected=true]",
  );
  if (sb) {
    expect(
      `sidebar(${dark ? "dark" : "light"}): selected background differs`,
      sb.selectedBg !== sb.otherBg,
      `selected=${sb.selectedBg} other=${sb.otherBg}`,
    );
    expect(
      `sidebar(${dark ? "dark" : "light"}): selected text contrast >= 7`,
      ratio !== null && ratio >= 7,
      `contrast=${ratio?.toFixed(2)} color=${sb.selectedColor} bg=${sb.hoverBg}`,
    );
    expect(
      `sidebar(${dark ? "dark" : "light"}): 3px primary marker`,
      sb.marker,
      "marker missing",
    );
    await page.screenshot({ path: path.join(OUT, `sidebar-selected-${dark ? "dark" : "light"}.png`) });
    results.push({ name: `sidebar-selected-${dark ? "dark" : "light"}`, ...sb, contrast: Number(ratio?.toFixed(2)) });
  }
  await context.close();
}

/* Persistence: every batch-2 preference survives a reload. */
{
  const { page, context } = await open(1280, 720, "settings", {
    prefs: { "forui.themeMode": "dark" },
  });
  await page.click('[aria-label="强调色：紫"]');
  await page.click('[role="group"][aria-label="界面字体"] [data-font-option="noto"]');
  await page.click('[role="group"][aria-label="标题字体"] [data-font-option="mono"]');
  await sleep(250);
  await page.reload({ waitUntil: "networkidle0" });
  await page.waitForSelector("h2");
  await sleep(300);
  const persisted = await page.evaluate(() => ({
    accent: document.documentElement.dataset.accent,
    fontUi: document.documentElement.dataset.fontUi,
    fontHeading: document.documentElement.dataset.fontHeading,
    storedAccent: localStorage.getItem("forui.accent"),
    storedUi: localStorage.getItem("forui.fontUi"),
    storedHeading: localStorage.getItem("forui.fontHeading"),
    body: getComputedStyle(document.body).fontFamily,
  }));
  expect(
    "persistence: accent / fonts survive reload",
    persisted.accent === "violet" &&
      persisted.storedAccent === "violet" &&
      persisted.fontUi === "noto" &&
      persisted.fontHeading === "mono" &&
      persisted.body.includes("Noto Sans SC"),
    JSON.stringify(persisted),
  );

  // The rail (icon-only collapse) must survive a reload too: 56 px column,
  // square items, an expander, and 关于 still reachable without hovering.
  const collapsedBefore = await page.evaluate(() => {
    const stored = localStorage.getItem("forui.sidebarRail");
    const btn = [...document.querySelectorAll('[aria-label="收起侧边栏"]')].find(
      (b) => b.offsetParent !== null,
    );
    btn?.click();
    return stored;
  });
  await sleep(350);
  await page.reload({ waitUntil: "networkidle0" });
  await page.waitForSelector("aside");
  await sleep(350);
  const afterReload = await page.evaluate(() => {
    const first = document.querySelector("[data-sidebar-item]");
    const box = first?.getBoundingClientRect();
    return {
      stored: localStorage.getItem("forui.sidebarRail"),
      asideWidth: document.querySelector("aside")?.getBoundingClientRect().width ?? -1,
      railItem: first?.getAttribute("data-rail") ?? null,
      railItemBox: box ? [Math.round(box.width), Math.round(box.height)] : null,
      expander: Boolean(document.querySelector('[aria-label="展开侧边栏"]')),
      about: Boolean(document.querySelector("[data-sidebar-about] button")),
    };
  });
  expect(
    "persistence: rail survives reload (stored=true, width 56, square items)",
    afterReload.stored === "true" &&
      Math.abs(afterReload.asideWidth - 56) <= 1 &&
      afterReload.railItem === "true" &&
      afterReload.expander,
    `${JSON.stringify(afterReload)} before=${collapsedBefore}`,
  );
  expect(
    "sidebar: 关于 stays reachable on the rail",
    afterReload.about,
    JSON.stringify(afterReload),
  );
  results.push({ name: "persistence", ...persisted, ...afterReload });
  await context.close();
}

/* ------------------------------------------------------------- wrap-up */

/* ------------------------------------------------------------- wrap-up */
await browser.close();
await fs.writeFile(
  path.join(OUT, "report.json"),
  JSON.stringify({ base: BASE, results, pageErrors, failures }, null, 2),
  "utf8",
);

console.log(JSON.stringify({ shots: results.length, pageErrors, failures }, null, 2));
if (failures.length > 0 || pageErrors.length > 0) process.exitCode = 1;
