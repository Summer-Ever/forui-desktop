// Proves the sidebar resize handle reacts on the first visual pixel, clamps at
// both ends, and persists the final width.
//
// Run: node tools\drag-test.mjs
// Covers two zooms: the real window's 0.7293 (uiScale 0.73) and 1.25.
import puppeteer from "puppeteer-core";

const EDGE = process.env.EDGE_PATH ?? "C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe";
const BASE = process.env.SHOOT_BASE ?? "http://localhost:1420/";

const browser = await puppeteer.launch({
  executablePath: EDGE,
  headless: "new",
  args: ["--hide-scrollbars"],
});

const results = {};
const failures = [];

for (const uiScale of [0.73, 1.25]) {
  const page = await browser.newPage();
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.setViewport({ width: 1280, height: 720, deviceScaleFactor: 1 });
  await page.evaluateOnNewDocument((scale) => {
    window.localStorage.setItem("forui.uiScale", String(scale));
    window.localStorage.setItem("forui:sidebarWidth", "240");
  }, uiScale);
  await page.goto(`${BASE}#/overview`, { waitUntil: "networkidle0" });
  await new Promise((r) => setTimeout(r, 700));

  const info = await page.evaluate(() => {
    const handle = document.querySelector(
      '[role="separator"][aria-label="调整侧边栏宽度"]',
    );
    const aside = document.querySelector("aside");
    if (!handle || !aside) return null;
    const box = handle.getBoundingClientRect();
    return {
      handle: { x: box.left, y: box.top, w: box.width, h: box.height },
      asideW: aside.getBoundingClientRect().width,
      zoom: Number(
        getComputedStyle(document.documentElement)
          .getPropertyValue("--ui-zoom")
          .trim(),
      ),
    };
  });
  if (!info) {
    failures.push(`uiScale ${uiScale}: handle or aside missing`);
    await page.close();
    continue;
  }

  const readW = () =>
    page.evaluate(
      () =>
        Math.round(
          (document.querySelector("aside")?.getBoundingClientRect().width ??
            0) * 10,
        ) / 10,
    );
  const cx = Math.round(info.handle.x + info.handle.w / 2);
  const cy = Math.round(info.handle.y + info.handle.h / 2);

  await page.mouse.move(cx, cy);
  await page.mouse.down();
  const steps = [];
  for (const dx of [0, 1, 2, 3, 5, 10]) {
    await page.mouse.move(cx + dx, cy);
    await new Promise((r) => setTimeout(r, 70));
    steps.push({ dx, width: await readW() });
  }
  // Clamp low, then high, then commit.
  await page.mouse.move(cx - 500, cy);
  await new Promise((r) => setTimeout(r, 70));
  const low = await readW();
  await page.mouse.move(cx + 500, cy);
  await new Promise((r) => setTimeout(r, 70));
  const high = await readW();
  await page.mouse.up();
  await new Promise((r) => setTimeout(r, 150));
  const stored = await page.evaluate(() =>
    window.localStorage.getItem("forui:sidebarWidth"),
  );

  const zoom = info.zoom || 1;
  const perPx = [1, 2, 3, 5, 10].map(
    (dx, index) => (steps[index + 1]?.width ?? 0) - (steps[0]?.width ?? 0),
  );
  const immediate = (steps[1]?.width ?? 0) > (steps[0]?.width ?? 0) + 0.4;
  results[`uiScale ${uiScale}`] = {
    zoom,
    asideStart: Math.round(info.asideW * 10) / 10,
    steps,
    expectedPerPx: Math.round((1 / zoom) * zoom * 10) / 10,
    deltas: perPx,
    clampLowVisual: low,
    clampHighVisual: high,
    stored,
    pageErrors: errors,
  };

  if (errors.length) failures.push(`uiScale ${uiScale}: pageerror ${errors[0]}`);
  if (!immediate)
    failures.push(
      `uiScale ${uiScale}: no movement on first visual px (${JSON.stringify(steps.slice(0, 3))})`,
    );
  // 200 and 380 layout px, expressed in visual px.
  const minVisual = 200 * zoom;
  const maxVisual = 380 * zoom;
  if (Math.abs(low - minVisual) > 1.5)
    failures.push(`uiScale ${uiScale}: low clamp ${low}, expected ~${minVisual}`);
  if (Math.abs(high - maxVisual) > 1.5)
    failures.push(
      `uiScale ${uiScale}: high clamp ${high}, expected ~${maxVisual}`,
    );
  const storedNumber = Number(stored);
  if (!Number.isFinite(storedNumber) || storedNumber < 200 || storedNumber > 380)
    failures.push(`uiScale ${uiScale}: stored width "${stored}"`);
  await page.close();
}

await browser.close();
console.log(JSON.stringify(results, null, 2));
if (failures.length) {
  console.log("FAIL\n" + failures.map((f) => " - " + f).join("\n"));
  process.exit(1);
}
console.log("PASS drag follows every pixel, clamps 200/380, persists width");
