import puppeteer from "puppeteer-core";

const browser = await puppeteer.connect({ browserURL: "http://127.0.0.1:9222", defaultViewport: null });
const pages = await browser.pages();
const page = pages.find((p) => p.url().includes("1420")) ?? pages[0];

const r = await page.evaluate(() => {
  const aside = document.querySelector("aside");
  const main = document.querySelector("main");
  const h2 = document.querySelector("h2");
  const cs = (el) => (el ? getComputedStyle(el) : null);
  const abox = aside?.getBoundingClientRect();
  const mbox = main?.getBoundingClientRect();
  const root = getComputedStyle(document.documentElement);
  return {
    asideBg: cs(aside)?.backgroundColor ?? null,
    asideBorderRight: cs(aside)?.borderRightWidth ?? null,
    mainBg: cs(main)?.backgroundColor ?? null,
    mainBorderLeft: cs(main)?.borderLeftWidth ?? null,
    mainRadius: cs(main)?.borderTopLeftRadius ?? null,
    asideRect: abox ? [Math.round(abox.x), Math.round(abox.y), Math.round(abox.width), Math.round(abox.height)] : null,
    mainRect: mbox ? [Math.round(mbox.x), Math.round(mbox.y), Math.round(mbox.width), Math.round(mbox.height)] : null,
    h2Top: h2 ? Math.round(h2.getBoundingClientRect().top) : null,
    fsSm: root.getPropertyValue("--fs-sm").trim(),
    hairline: root.getPropertyValue("--hairline").trim(),
    zoomVar: root.getPropertyValue("--ui-zoom").trim(),
    deviceFactor: root.getPropertyValue("--device-factor").trim(),
    dpr: window.devicePixelRatio,
    fontScale: localStorage.getItem("forui.fontScale"),
    uiScale: localStorage.getItem("forui.uiScale"),
    theme: localStorage.getItem("forui.themeMode"),
  };
});
console.log(JSON.stringify(r, null, 2));
await page.screenshot({ path: "E:\\WORK\\forui_tauri\\.captures\\live-now-2112.png" });
await browser.disconnect();
