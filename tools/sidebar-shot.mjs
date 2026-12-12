// Crops the sidebar so the search affordance on the 主导航 row is inspectable.
// Run: node tools\sidebar-shot.mjs
import puppeteer from "puppeteer-core";

const EDGE = "C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe";
const BASE = process.env.SHOOT_BASE ?? "http://localhost:1420/";
const OUT = ".captures\\sidebar-search-icon.png";

const browser = await puppeteer.launch({ executablePath: EDGE, headless: "new", args: ["--hide-scrollbars"] });
const page = await browser.newPage();
await page.setViewport({ width: 1280, height: 720, deviceScaleFactor: 2 });
await page.goto(`${BASE}#/overview`, { waitUntil: "networkidle0" });
await new Promise((r) => setTimeout(r, 700));
const box = await page.evaluate(() => {
  const aside = document.querySelector("aside");
  const rect = aside?.getBoundingClientRect();
  return rect ? { x: rect.x, y: rect.y, width: rect.width, height: 340 } : null;
});
if (!box) throw new Error("aside missing");
await page.screenshot({ path: OUT, clip: box });
console.log(JSON.stringify({ out: OUT, clip: box }, null, 2));
await browser.close();
