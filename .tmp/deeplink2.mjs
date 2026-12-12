import puppeteer from "puppeteer-core";
const EDGE = "C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe";
const BASE = "http://localhost:1420/";
const b = await puppeteer.launch({ executablePath: EDGE, headless: "new" });
const page = await b.newPage();
await page.setViewport({ width: 1280, height: 720, deviceScaleFactor: 1 });
await page.goto(`${BASE}#/overview`, { waitUntil: "networkidle0" });
await new Promise((r) => setTimeout(r, 500));
// Step 1: palette -> "设置" -> Enter (lands on settings without focus).
await page.keyboard.down("Control"); await page.keyboard.press("KeyK"); await page.keyboard.up("Control");
await page.waitForSelector("[data-command-palette]");
await page.focus("[data-command-palette] input");
await page.keyboard.sendCharacter("设置");
await new Promise((r) => setTimeout(r, 200));
await page.keyboard.press("Enter");
await new Promise((r) => setTimeout(r, 400));
const step1 = await page.evaluate(() => ({ hash: location.hash, hasRow: !!document.getElementById("setting-ui-scale"), main: document.querySelector("main")?.innerText?.slice(0, 40) }));
// Step 2: deep link to 界面缩放.
await page.keyboard.down("Control"); await page.keyboard.press("KeyK"); await page.keyboard.up("Control");
await page.waitForSelector("[data-command-palette]");
await page.focus("[data-command-palette] input");
await page.keyboard.sendCharacter("界面缩放");
await new Promise((r) => setTimeout(r, 200));
const items = await page.evaluate(() => [...document.querySelectorAll("[cmdk-item]")].map((n) => n.textContent?.trim()));
await page.keyboard.press("Enter");
await new Promise((r) => setTimeout(r, 450));
const step2 = await page.evaluate(() => {
  const row = document.getElementById("setting-ui-scale");
  return { hash: location.hash, row: !!row, ring: row ? getComputedStyle(row).boxShadow : null, main: document.querySelector("main")?.innerText?.slice(0, 40) };
});
console.log(JSON.stringify({ step1, items, step2 }, null, 2));
await b.close();