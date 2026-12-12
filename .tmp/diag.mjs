import puppeteer from "puppeteer-core";
import { mkdirSync } from "node:fs";

const EDGE = "C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe";
const OUT = "E:\\WORK\\forui_tauri\\.tmp";
mkdirSync(OUT, { recursive: true });

const browser = await puppeteer.launch({ executablePath: EDGE, headless: "new", args: ["--hide-scrollbars"] });
const page = await browser.newPage();
const logs = [];
page.on("console", (m) => logs.push(`[console.${m.type()}] ${m.text()}`));
page.on("pageerror", (e) => logs.push(`[pageerror] ${e.message}\n${e.stack ?? ""}`));
page.on("requestfailed", (r) => logs.push(`[reqfail] ${r.url()} ${r.failure()?.errorText}`));

await page.setViewport({ width: 1280, height: 720, deviceScaleFactor: 1.25 });
try {
  await page.goto("http://localhost:1420/", { waitUntil: "networkidle0", timeout: 20000 });
} catch (e) {
  logs.push("[goto] " + e.message);
}
await new Promise((r) => setTimeout(r, 1200));
const info = await page.evaluate(() => ({
  bodyLen: document.body.innerHTML.length,
  bodyText: document.body.innerText.slice(0, 300),
  rootChildren: document.getElementById("root")?.children.length ?? -1,
  fsSm: getComputedStyle(document.documentElement).getPropertyValue("--fs-sm"),
  fsBody: getComputedStyle(document.body).fontSize,
  bg: getComputedStyle(document.body).backgroundColor,
}));
await page.screenshot({ path: `${OUT}\\diag-white.png` });
console.log(JSON.stringify(info, null, 2));
console.log("---- logs ----");
console.log(logs.join("\n").slice(0, 4000));
await browser.close();
