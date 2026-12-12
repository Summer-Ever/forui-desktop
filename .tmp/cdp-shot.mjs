import puppeteer from "puppeteer-core";

const OUT = process.argv[2] ?? "E:\\WORK\\forui_tauri\\.captures\\cdp-now.png";

const browser = await puppeteer.connect({ browserURL: "http://127.0.0.1:9222", defaultViewport: null });
const pages = await browser.pages();
const page = pages.find((p) => p.url().includes("1420")) ?? pages[0];
await page.bringToFront().catch(() => {});
await page.screenshot({ path: OUT });

const info = await page.evaluate(() => {
  const root = document.documentElement;
  const cs = getComputedStyle(root);
  const pick = (sel) => {
    const el = document.querySelector(sel);
    if (!el) return null;
    const c = getComputedStyle(el);
    return { fs: c.fontSize, text: (el.textContent ?? "").trim().slice(0, 40) };
  };
  return {
    inner: [window.innerWidth, window.innerHeight],
    dpr: window.devicePixelRatio,
    zoomVar: cs.getPropertyValue("--ui-zoom").trim(),
    deviceFactor: cs.getPropertyValue("--device-factor").trim(),
    fs: {
      sm: cs.getPropertyValue("--fs-sm").trim(),
      md: cs.getPropertyValue("--fs-md").trim(),
    },
    bodyLen: document.body.innerHTML.length,
    h2: pick("h2"),
    brands: Array.from(document.querySelectorAll("aside span")).slice(0, 6).map((e) => (e.textContent ?? "").trim()),
    rootFont: cs.fontSize,
    htmlBg: getComputedStyle(document.body).backgroundColor,
  };
});
console.log(JSON.stringify(info, null, 2));
await browser.disconnect();
