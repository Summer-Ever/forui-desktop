import puppeteer from "puppeteer-core";
import { mkdirSync } from "node:fs";

const EDGE = "C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe";
const OUT = "E:\\WORK\\forui_tauri\\.tmp\\render";
mkdirSync(OUT, { recursive: true });

const box = (extra) => `<!doctype html><html><head><style>
  *{margin:0;padding:0;box-sizing:border-box}
  body{background:#fff}
  #t{position:absolute;left:20px;top:20px;width:240px;padding:8px;
     border:1px solid #111;background:#fff;color:#111;
     font-family:"Segoe UI","Microsoft YaHei UI",system-ui,sans-serif;
     font-size:16px;line-height:1.4;transform-origin:top left}
</style></head><body><div id="t" style="${extra}">18 ms 系统概览 Aa</div></body></html>`;

const cases = {
  zoom128: "zoom:1.28",
  transform128: "transform:scale(1.28)",
  fontsize2048: "font-size:20.48px",
};

const browser = await puppeteer.launch({
  executablePath: EDGE,
  headless: "new",
  args: ["--force-device-scale-factor=1", "--hide-scrollbars"],
});
const page = await browser.newPage();
await page.setViewport({ width: 480, height: 240, deviceScaleFactor: 1 });

const out = {};
for (const [name, css] of Object.entries(cases)) {
  await page.setContent(box(css));
  await page.evaluate(() => document.fonts.ready);
  const el = await page.$("#t");
  const r = await page.evaluate(() => {
    const b = document.getElementById("t").getBoundingClientRect();
    return { x: b.x, y: b.y, width: b.width, height: b.height };
  });
  await el.screenshot({ path: `${OUT}\\${name}.png` });
  out[name] = r;
}
console.log(JSON.stringify(out, null, 2));
await browser.close();
