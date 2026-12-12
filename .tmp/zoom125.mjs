import puppeteer from "puppeteer-core";
const b = await puppeteer.launch({ executablePath: "C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe", headless: true, args: ["--no-sandbox"] });
const p = await b.newPage();
const errs = [];
p.on("pageerror", (e) => errs.push(String(e)));
await p.setViewport({ width: 854, height: 608, deviceScaleFactor: 1.25 });
await p.goto("http://localhost:1420/#/overview", { waitUntil: "domcontentloaded" });
await p.evaluate(() => localStorage.setItem("forui.uiScale", "1.25"));
await p.reload({ waitUntil: "domcontentloaded" });
await new Promise((r) => setTimeout(r, 2500));
const out = await p.evaluate(() => {
  const cs = getComputedStyle(document.documentElement);
  const off = [...document.querySelectorAll("body *")]
    .map((el) => ({ el, r: el.getBoundingClientRect() }))
    .filter(({ r }) => r.width > 4 && r.height > 4 && r.right > 0 && r.left < -1)
    .slice(0, 10)
    .map(({ el, r }) => ({ tag: el.tagName, cls: String(el.className).slice(0, 40), t: (el.textContent || "").trim().slice(0, 16), l: Math.round(r.left), w: Math.round(r.width) }));
  const aside = document.querySelector("aside");
  return {
    inner: [innerWidth, innerHeight], dpr: devicePixelRatio,
    uiScale: cs.getPropertyValue("--ui-scale").trim(), zoomVar: cs.getPropertyValue("--ui-zoom").trim(),
    bodyLen: document.body.innerText.length,
    bodyHead: document.body.innerText.trim().slice(0, 80),
    hasNav: document.body.innerText.includes("主导航"),
    aside: aside ? (() => { const r = aside.getBoundingClientRect(); return { l: Math.round(r.left), w: Math.round(r.width) }; })() : null,
    off,
  };
});
out.errs = errs;
console.log(JSON.stringify(out, null, 2));
await p.screenshot({ path: "E:\\WORK\\forui_tauri\\.captures\\zoom125.png" });
await b.close();
