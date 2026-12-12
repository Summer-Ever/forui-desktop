// Reproduces the command-palette deep link and prints what actually happened.
// Run: node .tmp\deeplink.mjs
import puppeteer from "puppeteer-core";

const EDGE = "C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe";
const BASE = process.env.SHOOT_BASE ?? "http://localhost:1420/";

const browser = await puppeteer.launch({ executablePath: EDGE, headless: "new" });
const page = await browser.newPage();
const errors = [];
page.on("pageerror", (e) => errors.push(e.message));
page.on("console", (m) => {
  if (m.type() === "error") errors.push(`console: ${m.text()}`);
});
await page.setViewport({ width: 1280, height: 720, deviceScaleFactor: 1 });
await page.goto(`${BASE}#/overview`, { waitUntil: "networkidle0" });
await new Promise((r) => setTimeout(r, 600));

await page.keyboard.down("Control");
await page.keyboard.press("KeyK");
await page.keyboard.up("Control");
await page.waitForSelector("[data-command-palette]", { timeout: 3000 });
await page.focus("[data-command-palette] input");
await page.keyboard.sendCharacter("界面缩放");
await new Promise((r) => setTimeout(r, 200));

const items = await page.evaluate(() =>
  [...document.querySelectorAll("[cmdk-item]")].map((el) => el.textContent?.trim()),
);

await page.keyboard.press("Enter");
await new Promise((r) => setTimeout(r, 450));

const state = await page.evaluate(() => {
  const ids = [...document.querySelectorAll("[id^='setting-']")].map((el) => el.id);
  const row = document.getElementById("setting-ui-scale");
  return {
    hash: location.hash,
    title: document.title,
    settingIds: ids,
    ring: row ? getComputedStyle(row).boxShadow : null,
    cls: row?.className ?? null,
    html: document.querySelector("main")?.innerText?.slice(0, 160),
  };
});

console.log(JSON.stringify({ items, ...state, errors }, null, 2));
await browser.close();
