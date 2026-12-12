import puppeteer from "puppeteer-core";
const b = await puppeteer.connect({ browserURL: "http://127.0.0.1:9222", defaultViewport: null });
const p = (await b.pages()).find((x) => x.url().includes("1420"));
await p.evaluate(() => {
  window.__ev = [];
  const log = (e) => window.__ev.push({ type: e.type, x: Math.round(e.clientX), y: Math.round(e.clientY), target: (e.target.className || "").toString().slice(0, 40), role: e.target.getAttribute?.("role") || "" });
  ["pointerdown", "pointermove", "pointerup"].forEach((t) => window.addEventListener(t, log, true));
});
const info = await p.evaluate(() => {
  const h = document.querySelector('[role="separator"][aria-label="调整侧边栏宽度"]');
  const r = h.getBoundingClientRect();
  return { l: r.left, w: r.width, min: h.getAttribute("aria-valuemin"), max: h.getAttribute("aria-valuemax"), now: h.getAttribute("aria-valuenow") };
});
const cx = Math.round(info.l + info.w / 2), cy = 300;
await p.mouse.move(cx, cy);
await p.mouse.down();
await p.mouse.move(cx + 25, cy, { steps: 5 });
await new Promise((r) => setTimeout(r, 200));
const evs = await p.evaluate(() => window.__ev.slice(0, 12));
const widthNow = await p.evaluate(() => Math.round(document.querySelector("aside").getBoundingClientRect().width));
await p.mouse.up();
console.log(JSON.stringify({ info, cx, cy, events: evs, widthNow }, null, 2));
await b.disconnect();
