// Verifies that the page registry drives the sidebar and the command palette.
//
// Run: node tools\glob-probe.mjs
// Env:  SHOOT_BASE (default http://localhost:1420/)
//
// Prints the sidebar groups (in render order), their items, the palette entry
// count, and saves .captures\nav-groups.png. Exits non-zero when the registry
// and the rendered navigation disagree.
import puppeteer from "puppeteer-core";
import { mkdirSync } from "node:fs";

const EDGE =
  process.env.EDGE_PATH ??
  "C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe";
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
await page.setViewport({ width: 1280, height: 720, deviceScaleFactor: 1.25 });
await page.goto(`${BASE}#/overview`, { waitUntil: "networkidle0", timeout: 20000 });
await page.waitForSelector("[data-nav-group]", { timeout: 10000 });
await new Promise((r) => setTimeout(r, 900));

const state = await page.evaluate(() => {
  const groups = [...document.querySelectorAll("[data-nav-group]")].map((el) => ({
    group: el.getAttribute("data-nav-group"),
    items: [...el.querySelectorAll("[data-sidebar-item]")].map((item) =>
      (item.getAttribute("data-label") ?? item.textContent ?? "").trim(),
    ),
  }));
  const pinned = document.querySelector("[data-sidebar-about]");
  return {
    groups,
    pinnedAbout: pinned?.textContent?.trim() ?? null,
    title: document.title,
    bodyLen: document.body.innerHTML.length,
  };
});

// Palette: every registered page must be reachable from Ctrl+K.
await page.click("[data-command-trigger]");
await new Promise((r) => setTimeout(r, 350));
const palette = await page.evaluate(() => {
  const items = [...document.querySelectorAll("[cmdk-item]")].map((el) =>
    (el.textContent ?? "").trim(),
  );
  const pageGroup = items.filter((text) => text.includes("页面")).length;
  return { total: items.length, pageGroup, items };
});
await page.keyboard.press("Escape");
await new Promise((r) => setTimeout(r, 200));
await page.screenshot({ path: `${OUT}\\nav-groups.png` });
await browser.close();

const labels = state.groups.flatMap((g) => g.items);
const withoutAbout = labels.filter((label) => label !== state.pinnedAbout);
const duplicates = withoutAbout.filter(
  (label, index) => withoutAbout.indexOf(label) !== index,
);
const report = {
  ...state,
  paletteTotal: palette.total,
  palettePageGroup: palette.pageGroup,
  duplicatedEntries: [...new Set(duplicates)],
  pageErrors: errors,
  shot: `${OUT}\\nav-groups.png`,
};
console.log(JSON.stringify(report, null, 2));

const failures = [];
if (errors.length) failures.push(`pageerror: ${errors.join(" | ")}`);
if (!state.groups.length) failures.push("no [data-nav-group] rendered");
if (state.groups[0]?.group !== "主导航")
  failures.push(`first group is ${state.groups[0]?.group}, expected 主导航`);
if (!state.pinnedAbout) failures.push("关于 is not pinned at the bottom");
if (duplicates.length)
  failures.push(`duplicated nav entries: ${duplicates.join(", ")}`);
if (palette.total < labels.length)
  failures.push(
    `palette has ${palette.total} entries but sidebar lists ${labels.length}`,
  );
if (state.bodyLen < 10000) failures.push(`body too small: ${state.bodyLen}`);

if (failures.length) {
  console.log("FAIL\n" + failures.map((f) => " - " + f).join("\n"));
  process.exit(1);
}
console.log(`PASS groups=${state.groups.length} items=${labels.length} palette=${palette.total}`);
