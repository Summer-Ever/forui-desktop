/**
 * Headless diagnosis for the component gallery page (port 1422).
 * Verifies: no page errors, gallery rendered, 32 sections, catalog parity,
 * filters/menus/drawer work, and captures light/dark + per-category shots.
 */
import puppeteer from "puppeteer-core";
import { mkdirSync, writeFileSync } from "node:fs";

const EDGE = "C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe";
const OUT = "E:\\WORK\\forui_tauri\\.captures\\ui";
const BASE = "http://127.0.0.1:1422/";
mkdirSync(OUT, { recursive: true });

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const logs = [];
const result = { checks: {}, sections: 0, screenshots: [] };

const browser = await puppeteer.launch({
  executablePath: EDGE,
  headless: true,
  args: ["--hide-scrollbars", "--force-device-scale-factor=1"],
  defaultViewport: null,
});

async function open({ dark = false } = {}) {
  const context = await browser.createBrowserContext();
  const page = await context.newPage();
  page.on("console", (m) => {
    if (m.type() === "error") logs.push(`[console.error] ${m.text()}`);
  });
  page.on("pageerror", (e) =>
    logs.push(`[pageerror] ${e.message}\n${e.stack ?? ""}`),
  );
  page.on("requestfailed", (r) =>
    logs.push(`[reqfail] ${r.url()} ${r.failure()?.errorText}`),
  );
  await page.setViewport({ width: 1280, height: 720, deviceScaleFactor: 1 });
  await page.evaluateOnNewDocument((seed) => {
    for (const [key, value] of Object.entries(seed)) {
      window.localStorage.setItem(key, value);
    }
  }, { "forui.themeMode": dark ? "dark" : "light" });
  await page.goto(`${BASE}#/components`, { waitUntil: "networkidle2", timeout: 30000 });
  await page.waitForSelector("[data-components-gallery]", { timeout: 20000 });
  await page.waitForSelector("[data-component-section]", { timeout: 20000 });
  await sleep(500);
  return { page, context };
}

async function countSections(page) {
  return page.$$eval("[data-component-section]", (els) => els.length);
}

async function snapshot(page, name, fullPage = false) {
  const path = `${OUT}\\${name}.png`;
  await page.screenshot({ path, fullPage });
  result.screenshots.push(path);
}

const { page, context } = await open();
result.checks.route = await page.evaluate(
  () => location.hash === "#/components",
);
result.checks.bodyLen = await page.evaluate(
  () => document.body.innerHTML.length,
);
result.sections = await countSections(page);
result.checks.sectionCount32 = result.sections === 32;
result.checks.catalogCount = await page.evaluate(
  () => Number(document.querySelector("[data-components-gallery]")?.dataset.componentCount),
);
result.checks.catalogParity = result.checks.catalogCount === result.sections;
result.checks.noDialog = await page.evaluate(
  () => document.querySelectorAll('[role="dialog"]').length === 0,
);
result.checks.noForbiddenCss = await page.evaluate(() => {
  const offenders = [];
  for (const el of document.querySelectorAll("body *")) {
    const style = getComputedStyle(el);
    if (style.filter !== "none") offenders.push(`${el.tagName}.filter=${style.filter}`);
    if ((style.backdropFilter || "none") !== "none")
      offenders.push(`${el.tagName}.backdrop=${style.backdropFilter}`);
    if ((style.textShadow || "none") !== "none")
      offenders.push(`${el.tagName}.textShadow=${style.textShadow}`);
    if (style.backgroundImage !== "none" && style.backgroundImage.includes("gradient"))
      offenders.push(`${el.tagName}.gradient`);
  }
  return offenders.slice(0, 5);
});

/* ---- search filter ---- */
const search = await page.$('input[aria-label="搜索组件"]');
await search.click();
await search.type("comb");
await sleep(250);
const filteredSections = await countSections(page);
result.checks.searchFiltersToCombobox =
  filteredSections === 1 &&
  (await page.$eval("[data-component-section]", (el) => el.dataset.component));
await page.click('button[aria-label="清空搜索"]');
await sleep(250);
result.checks.searchReset = (await countSections(page)) === 32;

/* ---- "只看 demo" switch ---- */
const switches = await page.$$('button[role="switch"]');
await switches[0].click();
await sleep(250);
result.checks.demoOnly = (await countSections(page)) === 3;
await switches[0].click();
await sleep(250);

/* ---- "只看可删" switch ---- */
const switchesAfter = await page.$$('button[role="switch"]');
await switchesAfter[1].click();
await sleep(250);
result.checks.removableOnly = (await countSections(page)) === 22;
await switchesAfter[1].click();
await sleep(250);
result.checks.filtersReset = (await countSections(page)) === 32;

/* ---- combobox opens without modal ---- */
await page.click('button[aria-label="部署区域"]');
await page.waitForSelector('[role="listbox"]', { timeout: 5000 });
result.checks.comboboxOpens = true;
result.checks.comboboxHasNoDialog = await page.evaluate(
  () => document.querySelectorAll('[role="dialog"]').length === 0,
);
await page.click('button[aria-label="部署区域"]');
await sleep(150);
result.checks.comboboxToggles =
  (await page.$('[role="listbox"]')) === null;

/* ---- sheet close / open ---- */
const sheetSelector = 'aside[aria-label="构建 #128"]';
const sheetClose = await page.$(`${sheetSelector} button[aria-label="关闭面板"]`);
if (sheetClose) {
  await sheetClose.click();
  await sleep(250);
  result.checks.sheetCloses = (await page.$(sheetSelector)) === null;
  const opened = await page.evaluate(() => {
    const button = [...document.querySelectorAll("button")].find(
      (el) => el.textContent?.trim() === "打开抽屉",
    );
    button?.click();
    return Boolean(button);
  });
  await sleep(300);
  result.checks.sheetReopens =
    opened && (await page.$(sheetSelector)) !== null;
} else {
  result.checks.sheetCloses = false;
  result.checks.sheetReopens = false;
}

/* ---- tabs switch (Radix activates on mousedown, so use a real mouse click) ---- */
const tabBox = await page.evaluate(() => {
  const tab = [...document.querySelectorAll('button[role="tab"]')].find(
    (el) => el.textContent?.trim() === "配置",
  );
  if (!tab) return null;
  tab.scrollIntoView({ block: "center" });
  const rect = tab.getBoundingClientRect();
  return { x: rect.x, y: rect.y, width: rect.width, height: rect.height };
});
if (tabBox) {
  await sleep(150);
  const box2 = await page.evaluate(() => {
    const tab = [...document.querySelectorAll('button[role="tab"]')].find(
      (el) => el.textContent?.trim() === "配置",
    );
    const rect = tab.getBoundingClientRect();
    return { x: rect.x, y: rect.y, width: rect.width, height: rect.height };
  });
  await page.mouse.click(box2.x + box2.width / 2, box2.y + box2.height / 2);
  await sleep(350);
  result.checks.tabsSwitch = await page.evaluate(() =>
    document.body.innerText.includes("windows-x86_64"),
  );
} else {
  result.checks.tabsSwitch = false;
}

/* ---- tooltip ---- */
const tooltipTrigger = await page.$('button[aria-label="收藏"]');
if (tooltipTrigger) {
  await tooltipTrigger.hover();
  await sleep(450);
  result.checks.tooltipOpens = (await page.$('[role="tooltip"]')) !== null;
  await page.mouse.move(10, 10);
  await sleep(150);
} else {
  result.checks.tooltipOpens = false;
}

/* ---- context menu opens on right click ---- */
const contextArea = await page.$("[data-demo-context]");
if (contextArea) {
  await page.evaluate((el) => el.scrollIntoView({ block: "center" }), contextArea);
  await sleep(200);
  const box = await contextArea.boundingBox();
  await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2, {
    button: "right",
  });
  await sleep(300);
  result.checks.contextMenuOpens = (await page.$('[role="menu"]')) !== null;
  await page.keyboard.press("Escape");
  await sleep(200);
  result.checks.contextMenuEscapes = (await page.$('[role="menu"]')) === null;
} else {
  result.checks.contextMenuOpens = false;
}

/* Esc above also closes the sheet — reopen it for the gallery screenshots. */
const reopened = await page.evaluate(() => {
  const button = [...document.querySelectorAll("button")].find(
    (el) => el.textContent?.trim() === "打开抽屉",
  );
  button?.click();
  return Boolean(button);
});
await sleep(300);
result.checks.sheetReopenedForShots =
  reopened || (await page.$(sheetSelector)) !== null;

/* ---- screenshots: light viewport top (gallery scrolls inside its own root) ---- */
await page.evaluate(() => {
  const gallery = document.querySelector("[data-components-gallery]");
  if (gallery) gallery.scrollTop = 0;
  window.scrollTo(0, 0);
});
await sleep(400);
await snapshot(page, "gallery-light", false);

/* ---- per-category 1280x720 ---- */
const categories = ["基础", "表单", "反馈", "导航", "数据展示", "布局"];
for (let index = 0; index < categories.length; index += 1) {
  const category = categories[index];
  const found = await page.evaluate((name) => {
    const id = `cat-${name}`;
    const el = document.getElementById(id);
    if (!el) return false;
    el.scrollIntoView({ block: "start" });
    return true;
  }, category);
  if (!found) {
    logs.push(`[missing] category ${category}`);
    continue;
  }
  await sleep(350);
  await snapshot(page, `section-${String(index + 1).padStart(2, "0")}-${category}`, false);
}

await context.close();

/* ---- dark full page ---- */
const darkRun = await open({ dark: true });
result.checks.darkClass = await darkRun.page.evaluate(() =>
  document.documentElement.classList.contains("dark"),
);
await darkRun.page.evaluate(() => {
  const gallery = document.querySelector("[data-components-gallery]");
  if (gallery) gallery.scrollTop = 0;
  window.scrollTo(0, 0);
});
await sleep(400);
await snapshot(darkRun.page, "gallery-dark", false);
await darkRun.context.close();

result.checks.pageErrors = logs.filter((line) => line.startsWith("[pageerror]"));
result.checks.consoleErrors = logs.filter((line) => line.startsWith("[console.error]"));
result.logs = logs.slice(0, 5000);
writeFileSync(`${OUT}\\diag-ui.json`, JSON.stringify(result, null, 2));
console.log(JSON.stringify(result, null, 2));
await browser.close();
