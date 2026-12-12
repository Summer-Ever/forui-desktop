import puppeteer from "puppeteer-core";
const b = await puppeteer.connect({ browserURL: "http://127.0.0.1:9222", defaultViewport: null });
const pages = await b.pages();
const p = pages.find((x) => x.url().includes("1420"));
if (!p) { console.log("no app page"); await b.disconnect(); process.exit(0); }
const out = await p.evaluate(() => {
  const cs = getComputedStyle(document.documentElement);
  const shell = document.querySelector("[data-shell-root]") || document.querySelector("#root > div");
  const aside = document.querySelector("aside");
  const main = document.querySelector("main");
  const r = (el) => { if (!el) return null; const b = el.getBoundingClientRect(); return { x: Math.round(b.x), y: Math.round(b.y), w: Math.round(b.width), h: Math.round(b.height) }; };
  return {
    inner: [innerWidth, innerHeight],
    dpr: devicePixelRatio,
    zoomVar: cs.getPropertyValue("--ui-zoom").trim(),
    uiScale: cs.getPropertyValue("--ui-scale").trim(),
    deviceFactor: cs.getPropertyValue("--device-factor").trim(),
    rootZoom: getComputedStyle(shell).zoom,
    docScrollW: document.documentElement.scrollWidth,
    docClientW: document.documentElement.clientWidth,
    bodyScrollW: document.body.scrollWidth,
    shell: r(shell), aside: r(aside), main: r(main),
    firstFew: [...document.querySelectorAll("aside *")].slice(0, 6).map((n) => ({ tag: n.tagName, cls: String(n.className).slice(0, 40), ...r(n) })),
  };
});
console.log(JSON.stringify(out, null, 2));
await b.disconnect();
