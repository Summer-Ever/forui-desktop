import puppeteer from "puppeteer-core";
const EDGE = "C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe";
const BASE = "http://localhost:1420/";
const b = await puppeteer.launch({ executablePath: EDGE, headless: "new" });
const page = await b.newPage();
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
await page.keyboard.down("Control"); await page.keyboard.press("KeyK"); await page.keyboard.up("Control");
await page.waitForSelector("[data-command-palette]");
await page.focus("[data-command-palette] input");
await page.keyboard.sendCharacter("界面缩放");
await new Promise((r) => setTimeout(r, 180));
await page.keyboard.press("Enter");
await new Promise((r) => setTimeout(r, 450));
const s = await page.evaluate(() => ({
  hash: location.hash,
  row: !!document.getElementById("setting-ui-scale"),
  ids: [...document.querySelectorAll("[id^='setting-']")].map((n) => n.id),
  main: document.querySelector("main")?.innerText?.slice(0, 60),
  ring: (() => { const r = document.getElementById("setting-ui-scale"); return r ? getComputedStyle(r).boxShadow.slice(0, 40) : null; })(),
}));
console.log(JSON.stringify(s, null, 1));
await b.close();