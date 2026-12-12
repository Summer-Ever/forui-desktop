/**
 * Assert the 「启动」 group on the settings page in the REAL running dev window,
 * over WebView2's CDP endpoint (port 9222), and save a screenshot.
 *
 * The app must be started with
 *   FORUI_HIDDEN=1
 *   WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS=--remote-debugging-port=9222
 *   npx tauri dev
 *
 * What it asserts (structure only):
 *   - #setting-autostart and #setting-silent-start exist
 *   - each row contains exactly one role=switch
 *   - the rows sit inside the 「启动」 tile group
 *   - zero pageerror / console.error events since navigation
 * The on/off state is recorded but NOT asserted: it is owned by the Rust
 * `settings_*` commands, which may legitimately be absent or mid-development.
 *
 *   node tools\verify-autostart.mjs
 */
import { mkdirSync } from "node:fs";
import path from "node:path";
import puppeteer from "puppeteer-core";

const ENDPOINT = process.env.CDP_ENDPOINT ?? "http://127.0.0.1:9222";
const OUT = path.resolve(".captures");
const SHOT = path.join(OUT, "settings-autostart.png");
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const failures = [];
const pageErrors = [];
const consoleErrors = [];

const check = (label, ok, detail = "") => {
  if (!ok) failures.push({ label, detail });
  console.log(`${ok ? "PASS" : "FAIL"}  ${label}${detail ? `  ${detail}` : ""}`);
};

async function connect() {
  for (let attempt = 0; attempt < 40; attempt += 1) {
    try {
      const version = await (await fetch(`${ENDPOINT}/json/version`)).json();
      return await puppeteer.connect({
        browserWSEndpoint: version.webSocketDebuggerUrl,
        defaultViewport: null,
      });
    } catch {
      await sleep(250);
    }
  }
  throw new Error(`CDP endpoint not reachable: ${ENDPOINT}`);
}

const browser = await connect();
try {
  const pages = await browser.pages();
  const page =
    pages.find((p) => p.url().includes("localhost:1420")) ??
    pages.find((p) => p.url().includes("tauri.localhost")) ??
    pages[0];
  if (!page) throw new Error("no page target found on the WebView2 endpoint");

  page.on("pageerror", (error) => pageErrors.push(String(error?.message ?? error)));
  page.on("console", (message) => {
    if (message.type() === "error") consoleErrors.push(message.text());
  });

  await page.evaluate(() => {
    localStorage.setItem("forui.themeMode", "light");
    location.hash = "#/settings";
  });
  await page.reload({ waitUntil: "domcontentloaded" });
  await page.waitForSelector("#setting-autostart [role=switch]", { timeout: 20000 });
  await page.waitForSelector("#setting-silent-start [role=switch]", { timeout: 20000 });
  await sleep(900);

  const report = await page.evaluate(() => {
    const row = (id) => {
      const el = document.getElementById(id);
      if (!el) return null;
      const switches = [...el.querySelectorAll('[role="switch"]')];
      return {
        id,
        text: (el.textContent ?? "").replace(/\s+/g, " ").trim(),
        dataSettingRow: el.getAttribute("data-setting-row"),
        switchCount: switches.length,
        switches: switches.map((sw) => ({
          ariaLabel: sw.getAttribute("aria-label"),
          ariaChecked: sw.getAttribute("aria-checked"),
          disabled: sw.disabled,
        })),
      };
    };
    const group = document.querySelector('[data-tile-group="启动"]');
    return {
      url: location.href,
      groupExists: Boolean(group),
      groupSwitches: group ? group.querySelectorAll('[role="switch"]').length : 0,
      autostart: row("setting-autostart"),
      silent: row("setting-silent-start"),
    };
  });

  check("settings page loaded at #/settings", report.url.includes("#/settings"), report.url);
  check("「启动」tile group exists", report.groupExists);
  check("#setting-autostart exists", Boolean(report.autostart));
  check("#setting-silent-start exists", Boolean(report.silent));
  check(
    "#setting-autostart contains exactly one role=switch",
    report.autostart?.switchCount === 1,
    `switchCount=${report.autostart?.switchCount}`,
  );
  check(
    "#setting-silent-start contains exactly one role=switch",
    report.silent?.switchCount === 1,
    `switchCount=${report.silent?.switchCount}`,
  );
  check(
    "startup group contains exactly two role=switch",
    report.groupSwitches === 2,
    `groupSwitches=${report.groupSwitches}`,
  );
  check(
    "row titles match the requested copy",
    Boolean(report.autostart?.text.includes("开机自启")) &&
      Boolean(report.silent?.text.includes("静默启动到托盘")),
  );

  // Screenshot: scroll the group to the top of the page's own scroll container,
  // then capture the viewport so the settings page context stays visible.
  const groupHandle = await page.$('[data-tile-group="启动"]');
  if (groupHandle) {
    await groupHandle.evaluate((el) => el.scrollIntoView({ block: "start" }));
    await sleep(350);
    mkdirSync(OUT, { recursive: true });
    await page.screenshot({ path: SHOT, captureBeyondViewport: false });
  }

  check("zero pageerror events", pageErrors.length === 0, JSON.stringify(pageErrors.slice(0, 5)));
  check(
    "zero console.error events",
    consoleErrors.length === 0,
    JSON.stringify(consoleErrors.slice(0, 5)),
  );

  const summary = {
    shot: path.relative(process.cwd(), SHOT),
    report,
    pageErrors,
    consoleErrors,
    failures,
  };
  console.log(JSON.stringify(summary, null, 2));
} finally {
  await browser.disconnect();
}

if (failures.length > 0) process.exitCode = 1;