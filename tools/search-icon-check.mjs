// Checks the compact search affordance that replaced the sidebar search field:
// no placeholder text left in the sidebar, the icon sits at the right end of the
// 主导航 label row, and Ctrl+K still opens the palette.
//
// Run: node tools\search-icon-check.mjs
import puppeteer from "puppeteer-core";

const EDGE = process.env.EDGE_PATH ?? "C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe";
const BASE = process.env.SHOOT_BASE ?? "http://localhost:1420/";

const browser = await puppeteer.launch({
  executablePath: EDGE,
  headless: "new",
  args: ["--hide-scrollbars"],
});
const page = await browser.newPage();
const errors = [];
page.on("pageerror", (e) => errors.push(e.message));
await page.setViewport({ width: 1280, height: 720, deviceScaleFactor: 2 });
await page.goto(`${BASE}#/overview`, { waitUntil: "networkidle0" });
await new Promise((r) => setTimeout(r, 800));

const result = await page.evaluate(() => {
  const aside = document.querySelector("aside");
  const button = document.querySelector("[data-sidebar-search]");
  const label = document.querySelector('[data-nav-group-label="主导航"]');
  const labelText = label?.querySelector("span");
  const box = button?.getBoundingClientRect();
  const labelBox = labelText?.getBoundingClientRect();
  const rowPadRight = label ? parseFloat(getComputedStyle(label).paddingRight) : 0;
  const rowBox = label?.getBoundingClientRect();
  const round = (value) => Math.round((value ?? 0) * 100) / 100;
  return {
    asideText: aside?.innerText ?? "",
    hasPlaceholder: (aside?.innerText ?? "").includes("搜索…"),
    hasCtrlKText: (aside?.innerText ?? "").includes("Ctrl K"),
    button: button
      ? {
          ariaLabel: button.getAttribute("aria-label"),
          title: button.getAttribute("title"),
          w: round(box?.width),
          h: round(box?.height),
          right: round(box?.right),
          centerY: round((box?.top ?? 0) + (box?.height ?? 0) / 2),
        }
      : null,
    labelText: labelBox
      ? { centerY: round(labelBox.top + labelBox.height / 2) }
      : null,
    rowContentRight: rowBox ? round(rowBox.right - rowPadRight) : null,
  };
});

// Ctrl+K must still open the palette.
await page.keyboard.down("Control");
await page.keyboard.press("KeyK");
await page.keyboard.up("Control");
await new Promise((r) => setTimeout(r, 500));
const paletteOpen = await page.evaluate(() => {
  const dialog = document.querySelector("[data-command-palette]");
  return dialog instanceof HTMLElement && dialog.offsetHeight > 0;
});
await page.keyboard.press("Escape");
await new Promise((r) => setTimeout(r, 250));

const failures = [];
if (result.hasPlaceholder) failures.push("sidebar still contains 搜索…");
if (result.hasCtrlKText) failures.push("sidebar still contains Ctrl K");
if (!result.button) failures.push("no [data-sidebar-search] button");
if (result.button && (result.button.w < 27 || result.button.w > 29))
  failures.push(`button width ${result.button.w}, expected ~28`);
if (result.button && result.button.h < 27)
  failures.push(`button height ${result.button.h}, expected ~28`);
if (result.button && result.labelText) {
  if (Math.abs(result.button.centerY - result.labelText.centerY) > 3)
    failures.push(
      `button centerY ${result.button.centerY} vs label text ${result.labelText.centerY}`,
    );
}
if (result.button && result.rowContentRight !== null) {
  if (Math.abs(result.button.right - result.rowContentRight) > 2)
    failures.push(
      `button right ${result.button.right} vs row content right ${result.rowContentRight}`,
    );
}
if (!paletteOpen) failures.push("Ctrl+K did not open the palette");
if (errors.length) failures.push(`pageerror ${errors[0]}`);

console.log(JSON.stringify({ ...result, paletteOpen, pageErrors: errors }, null, 2));
await browser.close();
if (failures.length) {
  console.log("FAIL\n" + failures.map((f) => " - " + f).join("\n"));
  process.exit(1);
}
console.log("PASS search icon on 主导航 row, field gone, Ctrl+K opens palette");
