import puppeteer from "puppeteer-core";
import { mkdirSync } from "node:fs";

const EDGE = "C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe";
const OUT = "E:\\WORK\\forui_tauri\\.tmp\\render2";
mkdirSync(OUT, { recursive: true });

const DPR = 1.25;
const page_ = (fs) => `<!doctype html><html><head><style>
  *{margin:0;padding:0;box-sizing:border-box}
  body{background:#fff}
  #t{position:absolute;left:10px;top:10px;width:260px;padding:6px;background:#fff;color:#111;
     font-family:"Segoe UI","Microsoft YaHei UI",system-ui,sans-serif;
     font-size:${fs}px;line-height:1.5;white-space:nowrap}
</style></head><body><div id="t">18 ms 系统概览 Aa 0123</div></body></html>`;

const cases = {
  "css17.92_dev22.4": 17.92,
  "css17.6_dev22.0": 17.6,
  "css18.0_dev22.5": 18.0,
  "css18.4_dev23.0": 18.4,
};

const browser = await puppeteer.launch({
  executablePath: EDGE,
  headless: "new",
  args: ["--hide-scrollbars"],
});
const page = await browser.newPage();
await page.setViewport({ width: 320, height: 120, deviceScaleFactor: DPR });

for (const [name, fs] of Object.entries(cases)) {
  await page.setContent(page_(fs));
  await page.evaluate(() => document.fonts.ready);
  const el = await page.$("#t");
  await el.screenshot({ path: `${OUT}\\${name.replace(/\./g, "_")}.png` });
}
console.log("done", Object.keys(cases).join(", "), "dpr=" + DPR);
await browser.close();
