import puppeteer from "puppeteer-core";
import { mkdirSync } from "node:fs";
import { dirname } from "node:path";

// 用法: node tools/cdp-verify.mjs <out.png> [hash] [w] [h]
const OUT = process.argv[2] ?? "E:\\WORK\\forui_tauri\\.captures\\hidden-now.png";
const HASH = process.argv[3] ?? "";
const W = Number(process.argv[4] ?? 0);
const H = Number(process.argv[5] ?? 0);

mkdirSync(dirname(OUT), { recursive: true });

let browser;
for (let i = 0; i < 40; i++) {
  try {
    browser = await puppeteer.connect({ browserURL: "http://127.0.0.1:9222", defaultViewport: null });
    break;
  } catch {
    await new Promise((r) => setTimeout(r, 250));
  }
}
if (!browser) {
  console.error(JSON.stringify({ ok: false, error: "CDP 9222 连不上" }));
  process.exit(2);
}

const pages = await browser.pages();
let page = pages.find((p) => p.url().includes("1420")) ?? pages[0];

if (W > 0 && H > 0) await page.setViewport({ width: W, height: H });

if (HASH) {
  await page.evaluate((h) => { location.hash = h; }, HASH);
}
await page.waitForSelector("aside", { timeout: 15000 }).catch(() => {});
await new Promise((r) => setTimeout(r, 700)); // 让 React 完成首帧 + 字体加载

await page.screenshot({ path: OUT, captureBeyondViewport: false });

const info = await page.evaluate(() => {
  const cs = getComputedStyle(document.documentElement);
  const px = (sel, prop = "fontSize") => {
    const el = document.querySelector(sel);
    return el ? getComputedStyle(el)[prop] : null;
  };
  return {
    url: location.href,
    hash: location.hash,
    title: document.title,
    inner: [innerWidth, innerHeight],
    dpr: devicePixelRatio,
    bodyLen: document.body.innerHTML.length,
    dom: document.querySelectorAll("*").length,
    aside: { display: px("aside", "display"), width: px("aside", "width") },
    mainRadius: px("main", "borderTopLeftRadius"),
    asideBorder: px("aside", "borderRightWidth"),
    fsSm: cs.getPropertyValue("--fs-sm").trim(),
    primary: cs.getPropertyValue("--primary").trim(),
    bg: px("body", "backgroundColor"),
    fontUi: cs.getPropertyValue("--font-ui").trim(),
    accent: document.documentElement.getAttribute("data-accent"),
    theme: document.documentElement.getAttribute("class") ?? "(none)",
    accentAttr: document.documentElement.getAttribute("data-accent"),
    h2Font: px("h2", "fontFamily"),
    h2Size: px("h2", "fontSize"),
    transformNone: px("main", "transform") === "none",
  };
});
console.log(JSON.stringify(info, null, 2));
await browser.disconnect();

if (!info.bodyLen || info.bodyLen < 1000) {
  console.error(JSON.stringify({ ok: false, error: "页面几乎空白", bodyLen: info.bodyLen }));
  process.exit(3);
}
process.exit(0);
