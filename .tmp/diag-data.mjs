/**
 * Data-domain headless check, same Edge/puppeteer-core approach as tools/shoot.mjs.
 *
 *   node .tmp/diag-data.mjs                     # diag one page (DIAG_BASE/DIAG_HASH)
 *   DIAG_SHOT=1 node .tmp/diag-data.mjs         # 4 pages x light/dark -> .captures/data
 */
import puppeteer from "puppeteer-core";
import { mkdirSync } from "node:fs";

const EDGE = "C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe";
const OUT = "E:\\WORK\\forui_tauri\\.captures\\data";
mkdirSync(OUT, { recursive: true });

const BASE = process.env.DIAG_BASE || "http://127.0.0.1:1421/";
const HASH = process.env.DIAG_HASH || "/data-table";
const SHOT = process.env.DIAG_SHOT === "1";

const PAGES = [
  { hash: "/data-table", name: "data-table" },
  { hash: "/form", name: "form" },
  { hash: "/tasks", name: "tasks" },
  { hash: "/states", name: "states" },
];

const browser = await puppeteer.launch({
  executablePath: EDGE,
  headless: "new",
  args: ["--hide-scrollbars", "--force-color-profile=srgb"],
});

async function visit(hash, { dark = false } = {}) {
  const context = await browser.createBrowserContext();
  const page = await context.newPage();
  const errors = [];
  page.on("pageerror", (e) => errors.push(`[pageerror] ${e.message}`));
  page.on("console", (m) => {
    if (m.type() === "error") errors.push(`[console.error] ${m.text()}`);
  });
  page.on("requestfailed", (r) =>
    errors.push(`[reqfail] ${r.url()} ${r.failure()?.errorText}`),
  );

  await page.setViewport({ width: 1280, height: 720, deviceScaleFactor: 1 });
  if (dark) {
    await page.emulateMediaFeatures([
      { name: "prefers-color-scheme", value: "dark" },
    ]);
  }
  await page.goto(`${BASE}#${hash}`, {
    waitUntil: "networkidle2",
    timeout: 30000,
  });
  await page.waitForSelector("h2", { timeout: 10000 }).catch(() => {});
  await new Promise((r) => setTimeout(r, 700));

  const info = await page.evaluate(() => {
    const heading = document.querySelector("h2");
    const table = document.querySelector("table");
    return {
      hash: window.location.hash,
      title: document.title,
      bodyLen: document.body.innerHTML.length,
      bodyText: document.body.innerText.slice(0, 200),
      h2: heading?.textContent?.trim() ?? null,
      tableRows: table ? table.querySelectorAll("tbody tr").length : -1,
      dark: getComputedStyle(document.body).backgroundColor,
    };
  });
  return { page, context, info, errors };
}

if (process.env.DIAG_PROBE === "1") {
  const rows = [];
  const record = (name, value) => rows.push({ name, value });

  {
    const { page, info, errors } = await visit("/data-table");
    const probe = await page.evaluate(async () => {
      const wait = (ms) => new Promise((r) => setTimeout(r, ms));
      const out = {};
      const th = [...document.querySelectorAll("th")].find((el) =>
        el.innerText.includes("姓名"),
      );
      th?.querySelector("button")?.click();
      await wait(120);
      out.sort = th?.getAttribute("aria-sort");
      document.querySelector('tbody tr button[role="checkbox"]')?.click();
      await wait(150);
      out.bulk =
        document
          .querySelector('[aria-label="批量操作"]')
          ?.innerText.replace(/\s+/g, " ")
          .slice(0, 60) ?? null;
      document.querySelector('button[aria-label="第 2 页"]')?.click();
      await wait(220);
      out.page = document
        .querySelector('button[aria-current="page"]')
        ?.getAttribute("aria-label");
      out.firstRow = document
        .querySelector("tbody tr")
        ?.innerText.replace(/\s+/g, " ")
        .slice(0, 40);
      [...document.querySelectorAll("button")]
        .find((b) => b.textContent.trim() === "加载失败")
        ?.click();
      await wait(180);
      out.retry = Boolean(
        [...document.querySelectorAll("button")].find(
          (b) => b.textContent.trim() === "重试",
        ),
      );
      out.errorTitle = document.body.innerText.includes("数据加载失败");
      [...document.querySelectorAll("button")]
        .find((b) => b.textContent.trim() === "正常")
        ?.click();
      await wait(150);
      out.rows = document.querySelectorAll("tbody tr").length;
      out.dialogs = document.querySelectorAll('[role="dialog"]').length;
      return out;
    });
    record("data-table", { ...probe, h2: info.h2, errors });
  }

  {
    const { page, info, errors } = await visit("/form", {
      dark: process.env.DIAG_DARK === "1",
    });
    const probe = await page.evaluate(async () => {
      const wait = (ms) => new Promise((r) => setTimeout(r, ms));
      const out = {};
      [...document.querySelectorAll("button")]
        .find((b) => b.textContent.trim() === "提交表单")
        ?.click();
      await wait(250);
      out.alerts = document.querySelectorAll('[role="alert"]').length;
      out.firstAlert =
        document
          .querySelector('[role="alert"]')
          ?.textContent?.trim()
          .slice(0, 40) ?? null;
      const input = document.querySelector("#username");
      if (input) {
        const setter = Object.getOwnPropertyDescriptor(
          window.HTMLInputElement.prototype,
          "value",
        ).set;
        setter.call(input, "admin");
        input.dispatchEvent(new Event("input", { bubbles: true }));
      }
      await wait(1100);
      out.asyncTaken = document.body.innerText.includes("已被占用");
      const sw = document.querySelector("#enabled");
      if (sw) {
        document.documentElement.classList.add("dark");
        await wait(420);
        const cs = getComputedStyle(sw);
        const thumb = sw.firstElementChild;
        out.switch = {
          state: sw.getAttribute("data-state"),
          checked: sw.getAttribute("aria-checked"),
          bg: cs.backgroundColor,
          width: cs.width,
          cls: sw.className,
          matchesChecked: sw.matches('[data-state="checked"]'),
          varInput: getComputedStyle(document.documentElement).getPropertyValue("--input"),
          varPrimary: getComputedStyle(document.documentElement).getPropertyValue("--primary"),
          thumbTransform: thumb ? getComputedStyle(thumb).transform : null,
          thumbTranslate: thumb ? getComputedStyle(thumb).translate : null,
          translate: cs.translate,
          light: document.documentElement.classList.contains("light"),
          label: sw.parentElement?.innerText?.replace(/\s+/g, " ").slice(0, 30) ?? null,
        };
      }
      out.dialogs = document.querySelectorAll('[role="dialog"]').length;
      return out;
    });
    record("form", { ...probe, h2: info.h2, errors });
  }

  {
    const { page, info, errors } = await visit("/tasks");
    const probe = await page.evaluate(async () => {
      const wait = (ms) => new Promise((r) => setTimeout(r, ms));
      const out = {};
      [...document.querySelectorAll("button")]
        .find((b) => b.textContent.trim() === "取消")
        ?.click();
      await wait(150);
      out.confirmBar =
        document
          .querySelector('[aria-label="取消任务确认"]')
          ?.innerText?.replace(/\s+/g, " ")
          .slice(0, 80) ?? null;
      [...document.querySelectorAll("button")]
        .find((b) => b.textContent.trim() === "确认取消")
        ?.click();
      await wait(200);
      out.afterConfirm = document.body.innerText.includes("已取消");
      out.dialogs = document.querySelectorAll('[role="dialog"]').length;
      return out;
    });
    record("tasks", { ...probe, h2: info.h2, errors });
  }

  {
    const { page, info, errors } = await visit("/states");
    const probe = await page.evaluate(async () => {
      const wait = (ms) => new Promise((r) => setTimeout(r, ms));
      const out = {};
      [...document.querySelectorAll("button")]
        .find((b) => b.textContent.trim() === "重试")
        ?.click();
      await wait(120);
      out.busy =
        document.querySelector('[role="status"]')?.textContent?.trim() ?? null;
      await wait(1100);
      out.recovered = document.body.innerText.includes("请求成功（200）");
      out.dialogs = document.querySelectorAll('[role="dialog"]').length;
      return out;
    });
    record("states", { ...probe, h2: info.h2, errors });
  }

  console.log(JSON.stringify(rows, null, 2));
  const bad = rows.some((row) => row.value.errors.length > 0);
  await browser.close();
  process.exit(bad ? 1 : 0);
}

if (SHOT) {
  const summary = [];
  for (const entry of PAGES) {
    for (const dark of [false, true]) {
      const { page, context, info, errors } = await visit(entry.hash, { dark });
      const suffix = dark ? "dark" : "light";
      const file = `${OUT}\\${entry.name}-${suffix}.png`;
      await page.screenshot({ path: file });
      summary.push({ page: entry.name, suffix, file, ...info, errors });
      await context.close();
    }
  }
  console.log(JSON.stringify(summary, null, 2));
  const bad = summary.filter((row) => row.errors.length > 0);
  await browser.close();
  process.exit(bad.length > 0 ? 1 : 0);
} else {
  const { page, info, errors } = await visit(HASH);
  await page.screenshot({
    path: `${OUT}\\diag-${HASH.replace(/\//g, "") || "root"}.png`,
  });
  console.log(JSON.stringify(info, null, 2));
  console.log("---- logs ----");
  console.log(errors.join("\n").slice(0, 6000) || "(no pageerror)");
  await browser.close();
  process.exit(errors.length > 0 ? 1 : 0);
}
