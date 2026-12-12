/**
 * Headless check for the information-architecture pages (port 1423).
 * Verifies that each page paints (no pageerror, real content), screenshots it
 * into .captures/shell, and exercises the interactive bits without any modal.
 */
import puppeteer from "puppeteer-core";
import { mkdirSync } from "node:fs";
import { join } from "node:path";

const EDGE = "C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe";
const ROOT = "E:\\WORK\\forui_tauri";
const OUT = join(ROOT, ".captures", "shell");
const BASE = process.env.DIAG_BASE ?? "http://localhost:1423/";
mkdirSync(OUT, { recursive: true });

const results = [];
const consoleLogs = [];

function record(name, payload) {
  results.push({ name, ...payload });
}

const browser = await puppeteer.launch({
  executablePath: EDGE,
  headless: "new",
  args: ["--hide-scrollbars"],
});
const page = await browser.newPage();

page.on("console", (message) => {
  if (message.type() === "error" || message.type() === "warning") {
    consoleLogs.push(`[console.${message.type()}] ${message.text()}`);
  }
});
page.on("pageerror", (error) => {
  consoleLogs.push(`[pageerror] ${error.message}\n${error.stack ?? ""}`);
});
page.on("requestfailed", (request) => {
  consoleLogs.push(`[reqfail] ${request.url()} ${request.failure()?.errorText}`);
});

await page.setViewport({ width: 1280, height: 720, deviceScaleFactor: 1.25 });

async function gotoHash(hash) {
  await page.goto(`${BASE}#${hash}`, { waitUntil: "networkidle0", timeout: 30000 });
  await page.evaluate(() => {
    try {
      window.localStorage.setItem("forui.themeMode", "system");
    } catch {
      /* ignore */
    }
  });
  await new Promise((resolve) => setTimeout(resolve, 900));
}

async function snapshot(selector) {
  return page.evaluate((sel) => {
    const body = document.body;
    const heading = document.querySelector("main h2, h2");
    const target = sel ? document.querySelector(sel) : body;
    return {
      bodyLen: body.innerHTML.length,
      heading: heading?.textContent?.trim() ?? "",
      targetText: (target?.textContent ?? "").replace(/\s+/g, " ").slice(0, 400),
      fsSm: getComputedStyle(document.documentElement).getPropertyValue("--fs-sm").trim(),
      bg: getComputedStyle(body).backgroundColor,
      hasSidenav: Boolean(document.querySelector("nav")),
      url: location.hash,
    };
  }, selector);
}

async function shoot(name, dark = false) {
  if (dark) {
    await page.evaluate(() => document.documentElement.classList.add("dark"));
    await new Promise((resolve) => setTimeout(resolve, 350));
  }
  const path = join(OUT, `${name}${dark ? "-dark" : "-light"}.png`);
  await page.screenshot({ path });
  if (dark) {
    await page.evaluate(() => document.documentElement.classList.remove("dark"));
  }
  return path;
}

/* ---------------------------------------------------------------- catalog */
try {
  await gotoHash("/catalog");
  const info = await snapshot("[data-catalog-list]");
  const rows = await page.$$eval("[data-catalog-row]", (nodes) =>
    nodes.map((node) => node.getAttribute("data-status")),
  );
  const stats = await page.$eval("[data-catalog-stats]", (node) =>
    (node.textContent ?? "").replace(/\s+/g, " ").trim(),
  );
  const footer = await page.evaluate(() =>
    (document.body.textContent ?? "").includes("tools/gen-catalog.mjs"),
  );

  // "只看 demo" filter: every remaining row must be a demo row.
  await page.click('[aria-label="只看 demo"]');
  await new Promise((resolve) => setTimeout(resolve, 300));
  const demoRows = await page.$$eval("[data-catalog-row]", (nodes) =>
    nodes.map((node) => node.getAttribute("data-status")),
  );
  await page.click('[aria-label="只看 demo"]');

  await page.type("[data-catalog-search]", "帮助");
  await new Promise((resolve) => setTimeout(resolve, 250));
  const searchRows = await page.$$eval("[data-catalog-row]", (nodes) => nodes.length);
  await page.$eval("[data-catalog-search]", (node) => {
    node.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
  });

  const light = await shoot("catalog");
  const dark = await shoot("catalog", true);

  record("catalog", {
    ...info,
    rows: rows.length,
    counts: rows.reduce((acc, status) => {
      acc[status] = (acc[status] ?? 0) + 1;
      return acc;
    }, {}),
    stats,
    footer,
    demoFilterRows: demoRows,
    searchRows,
    screenshots: [light, dark],
  });
} catch (error) {
  record("catalog", { error: error.message });
}

/* ------------------------------------------------------------------- help */
try {
  await gotoHash("/help");
  const info = await snapshot("[data-help-faq]");
  const shortcuts = await page.$$eval("kbd", (nodes) => nodes.length);
  const faqs = await page.$$eval("details[data-help-faq]", (nodes) => nodes.length);

  // First <details> opens inline, no dialog.
  const opened = await page.evaluate(() => {
    const details = document.querySelector("details[data-help-faq]");
    if (!details) return { found: false, open: false };
    details.querySelector("summary")?.click();
    return { found: true, open: details.open, text: details.textContent?.slice(0, 80) };
  });

  // Copy button must respond (clipboard may be denied in headless; the page
  // then shows a toast instead of crashing).
  await page.click("[data-help-copy]");
  await new Promise((resolve) => setTimeout(resolve, 400));
  const copyFeedback = await page.evaluate(() => {
    const text = document.body.textContent ?? "";
    return {
      copied: text.includes("已复制"),
      toast: Boolean(document.querySelector("[data-sonner-toast]")),
    };
  });

  const light = await shoot("help");
  record("help", {
    ...info,
    shortcuts,
    faqs,
    opened,
    copyFeedback,
    screenshots: [light],
  });
} catch (error) {
  record("help", { error: error.message });
}

/* ---------------------------------------------------------- notifications */
try {
  // Generate a few log entries by navigating around first.
  await gotoHash("/overview");
  await gotoHash("/settings");
  await gotoHash("/notifications");
  const info = await snapshot("[data-notifications-list]");
  const rows = await page.$$eval("[data-notifications-row]", (nodes) => nodes.length);
  const listText = await page.$eval("[data-notifications-list]", (node) =>
    (node.textContent ?? "").replace(/\s+/g, " ").slice(0, 300),
  );

  const firstUnread = await page.$("[data-notifications-row][data-unread='true']");
  let openedDetail = false;
  const firstRowButton = await page.$("[data-notifications-row] button[aria-expanded]");
  if (firstRowButton) {
    await firstRowButton.click();
    await new Promise((resolve) => setTimeout(resolve, 250));
    openedDetail = Boolean(await page.$("[data-notifications-detail]"));
  }

  const readAllDisabled = await page.$eval(
    "[data-notifications-read-all]",
    (node) => node.disabled,
  );

  // Inline clear confirmation (no modal): open it, verify, dismiss it.
  await page.click("[data-notifications-clear]");
  await new Promise((resolve) => setTimeout(resolve, 250));
  const confirmVisible = Boolean(await page.$("[data-notifications-confirm]"));
  const dialogCount = await page.$$eval('[role="dialog"]', (nodes) => nodes.length);
  if (confirmVisible) {
    const buttons = await page.$$("[data-notifications-confirm] button");
    if (buttons[1]) await buttons[1].click();
  }
  await new Promise((resolve) => setTimeout(resolve, 250));

  const light = await shoot("notifications");
  record("notifications", {
    ...info,
    rows,
    listText,
    hasUnread: Boolean(firstUnread),
    openedDetail,
    readAllDisabled,
    confirmVisible,
    dialogCount,
    screenshots: [light],
  });
} catch (error) {
  record("notifications", { error: error.message });
}

/* ----------------------------------------------------------------- search */
try {
  await gotoHash("/search");
  const info = await snapshot("[data-search-results]");
  const input = await page.$("[data-search-input]");
  await input.type("主题");
  await new Promise((resolve) => setTimeout(resolve, 400));
  const typed = await page.evaluate(() => {
    const items = Array.from(document.querySelectorAll("[data-search-item]"));
    return {
      items: items.length,
      active: document.querySelector('[data-search-item][data-active="true"]')?.textContent?.slice(0, 80) ?? "",
      marks: document.querySelectorAll("mark").length,
      groups: Array.from(document.querySelectorAll("section > div h3")).map((node) =>
        node.textContent?.trim(),
      ),
      empty: (document.body.textContent ?? "").includes("没有匹配结果"),
    };
  });

  await page.keyboard.press("ArrowDown");
  const activeAfterDown = await page.$eval(
    '[data-search-item][data-active="true"]',
    (node) => node.textContent?.slice(0, 80) ?? "",
  );
  await page.keyboard.press("Escape");
  await new Promise((resolve) => setTimeout(resolve, 250));
  const cleared = await page.$eval("[data-search-input]", (node) => node.value);

  await page.type("[data-search-input]", "zzz-no-such-thing");
  await new Promise((resolve) => setTimeout(resolve, 400));
  const emptyState = await page.evaluate(() =>
    (document.body.textContent ?? "").includes("没有匹配结果"),
  );
  await page.keyboard.press("Escape");

  const light = await shoot("search");
  await page.evaluate(() => document.documentElement.classList.add("dark"));
  await page.type("[data-search-input]", "主题");
  await new Promise((resolve) => setTimeout(resolve, 400));
  const dark = await shoot("search", true);

  record("search", {
    ...info,
    typed,
    activeAfterDown,
    cleared,
    emptyState,
    screenshots: [light, dark],
  });
} catch (error) {
  record("search", { error: error.message });
}

await browser.close();

/* --------------------------------------------------------------- verdict */
const problems = [];
for (const result of results) {
  if (result.error) problems.push(`${result.name}: ${result.error}`);
  else if (Number(result.bodyLen) <= 5000) {
    problems.push(`${result.name}: bodyLen ${result.bodyLen} <= 5000 (blank page?)`);
  }
}
const pageErrors = consoleLogs.filter((line) => line.startsWith("[pageerror]") || line.startsWith("[console.error]"));
if (pageErrors.length > 0) problems.push(`${pageErrors.length} page error(s)`);

console.log(JSON.stringify({ results, pageErrors: pageErrors.slice(0, 10), consoleLogs: consoleLogs.slice(0, 30) }, null, 2));
console.log(problems.length === 0 ? "VERDICT: OK" : `VERDICT: PROBLEMS\n- ${problems.join("\n- ")}`);
process.exit(problems.length === 0 ? 0 : 1);
