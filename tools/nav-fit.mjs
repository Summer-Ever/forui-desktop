// Checks that the sidebar navigation fits the small dev window without
// scrolling (854x546 CSS = a 1280x720 WebView2 at 150% text scale).
//
// Run: node tools\nav-fit.mjs
// Saves .captures\nav-854x546.png and exits non-zero when the nav overflows.
import puppeteer from "puppeteer-core";
import { mkdirSync } from "node:fs";

const EDGE = process.env.EDGE_PATH ?? "C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe";
const BASE = process.env.SHOOT_BASE ?? "http://localhost:1420/";
const OUT = "E:\\WORK\\forui_tauri\\.captures";
mkdirSync(OUT, { recursive: true });

const browser = await puppeteer.launch({
  executablePath: EDGE,
  headless: "new",
  args: ["--hide-scrollbars"],
});
const page = await browser.newPage();
const errors = [];
page.on("pageerror", (e) => errors.push(e.message));

const result = {};
for (const [width, height] of [
  [1280, 546],
  [1280, 720],
]) {
  await page.setViewport({ width, height, deviceScaleFactor: 1 });
  await page.goto(`${BASE}#/overview`, { waitUntil: "networkidle0" });
  await new Promise((r) => setTimeout(r, 500));
  const metrics = await page.evaluate(() => {
    const nav = document.querySelector("[data-sidebar-nav]");
    const items = [...document.querySelectorAll("[data-sidebar-item]")];
    const navBox = nav?.getBoundingClientRect();
    const hidden = items
      .filter((el) => {
        const box = el.getBoundingClientRect();
        return !navBox || box.bottom > navBox.bottom + 0.5;
      })
      .map((el) => (el.getAttribute("data-label") ?? el.textContent ?? "").trim());
    return {
      navClientH: nav?.clientHeight ?? -1,
      navScrollH: nav?.scrollHeight ?? -1,
      overflows: nav?.getAttribute("data-nav-overflow") ?? null,
      items: items.length,
      hidden,
      page: document.querySelector("h1,h2")?.textContent?.trim() ?? "",
    };
  });
  result[`${width}x${height}`] = metrics;
  await page.screenshot({ path: `${OUT}\\nav-${width}x${height}.png` });
}

await browser.close();
console.log(JSON.stringify({ ...result, pageErrors: errors }, null, 2));

const small = result["1280x546"];
const failures = [];
if (errors.length) failures.push(`pageerror: ${errors.join(" | ")}`);
const reallyOverflows = small.navScrollH > small.navClientH;
if (reallyOverflows && small.overflows !== "true")
  failures.push(
    `nav overflows at 1280x546 but is not flagged: scrollH=${small.navScrollH} clientH=${small.navClientH}`,
  );
if (!reallyOverflows && small.hidden.length)
  failures.push(`hidden items without overflow: ${small.hidden.join(", ")}`);

if (failures.length) {
  console.log("FAIL\n" + failures.map((f) => " - " + f).join("\n"));
  process.exit(1);
}
console.log(
  `PASS 1280x546 nav ${small.navClientH}px / ${small.items} items, overflow=${small.overflows}`,
);
