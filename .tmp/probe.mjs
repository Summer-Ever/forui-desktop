import puppeteer from "puppeteer-core";

const browser = await puppeteer.connect({ browserURL: "http://127.0.0.1:9222", defaultViewport: null });
const pages = await browser.pages();
const page = pages.find((p) => p.url().includes("1420")) ?? pages[0];

const info = await page.evaluate(() => {
  const root = document.documentElement;
  const cs = getComputedStyle(root);
  const h2 = document.querySelector("h2");
  const h2cs = h2 ? getComputedStyle(h2) : null;
  return {
    prefs: (() => { try { return JSON.parse(localStorage.getItem("forui.prefs.v1") ?? "null"); } catch { return localStorage.getItem("forui.prefs.v1"); } })(),
    keys: Object.keys(localStorage),
    dpr: window.devicePixelRatio,
    uiZoom: cs.getPropertyValue("--ui-zoom").trim(),
    uiScale: cs.getPropertyValue("--ui-scale").trim(),
    sysText: cs.getPropertyValue("--system-text-scale").trim(),
    deviceFactor: cs.getPropertyValue("--device-factor").trim(),
    fs2xl: cs.getPropertyValue("--fs-2xl").trim(),
    fs3xl: cs.getPropertyValue("--fs-3xl").trim(),
    h2Class: h2?.className ?? null,
    h2Font: h2cs?.fontSize ?? null,
    h2Rects: h2 ? Math.round(h2.getBoundingClientRect().height) : null,
    htmlFont: cs.fontSize,
  };
});
console.log(JSON.stringify(info, null, 2));
await browser.disconnect();
