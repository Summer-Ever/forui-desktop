import puppeteer from "puppeteer-core";
const EDGE = "C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe";
const BASE = "http://localhost:1420/";
const b = await puppeteer.launch({ executablePath: EDGE, headless: "new" });
const page = await b.newPage();
const logs = [];
page.on("console", (m) => logs.push(`${m.type()}: ${m.text().slice(0, 120)}`));
page.on("pageerror", (e) => logs.push(`pageerror: ${e.message.slice(0, 160)}`));
await page.setViewport({ width: 1280, height: 720, deviceScaleFactor: 1 });
await page.goto(`${BASE}#/overview`, { waitUntil: "networkidle0" });
await new Promise((r) => setTimeout(r, 400));
await page.keyboard.down("Control"); await page.keyboard.press("KeyK"); await page.keyboard.up("Control");
await page.waitForSelector("[data-command-palette]");
await page.focus("[data-command-palette] input");
await page.keyboard.sendCharacter("设置");
await new Promise((r) => setTimeout(r, 180));
await page.keyboard.press("Enter");
await new Promise((r) => setTimeout(r, 380));
const s1 = await page.evaluate(() => ({ hash: location.hash, h1: document.querySelector("main h1")?.textContent }));
await page.keyboard.down("Control"); await page.keyboard.press("KeyK"); await page.keyboard.up("Control");
await page.waitForSelector("[data-command-palette]");
await page.focus("[data-command-palette] input");
await page.keyboard.sendCharacter("界面缩放");
await new Promise((r) => setTimeout(r, 180));
await page.keyboard.press("Enter");
for (const wait of [50, 150, 300, 600]) {
  await new Promise((r) => setTimeout(r, wait));
  const s = await page.evaluate(() => ({
    t: Date.now(),
    hash: location.hash,
    h1: document.querySelector("main h1")?.textContent,
    active: [...document.querySelectorAll("[data-sidebar-item][data-active='true'], [data-sidebar-item]")].filter((n) => getComputedStyle(n).backgroundColor !== "rgba(0, 0, 0, 0)").map((n) => n.textContent?.trim())[0] ?? null,
  }));
  console.log(JSON.stringify({ wait, ...s, hash2: s.hash, h12: s.h1 }));
}
console.log(JSON.stringify({ logs: logs.slice(-6) }, null, 1));
await b.close();