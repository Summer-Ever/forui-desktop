import puppeteer from "puppeteer-core";
const b = await puppeteer.connect({ browserURL: "http://127.0.0.1:9222", defaultViewport: null });
const p = (await b.pages()).find((x) => x.url().includes("1420"));
const info = await p.evaluate(() => {
  const h = document.querySelector('[role="separator"][aria-label="调整侧边栏宽度"]');
  const a = document.querySelector("aside");
  if (!h || !a) return null;
  const hr = h.getBoundingClientRect();
  const cs = getComputedStyle(document.documentElement);
  return { handle: { l: hr.left, t: hr.top, w: hr.width, h: hr.height }, asideW: a.getBoundingClientRect().width, zoom: cs.getPropertyValue("--ui-zoom").trim() };
});
if (!info) { console.log("handle/aside missing"); await b.disconnect(); process.exit(0); }
const cx = Math.round(info.handle.l + info.handle.w / 2);
const cy = Math.round(info.handle.t + info.handle.h / 2);
const readW = () => p.evaluate(() => Math.round(document.querySelector("aside").getBoundingClientRect().width * 10) / 10);
const steps = [];
await p.mouse.move(cx, cy);
await p.mouse.down();
for (const dx of [0, 1, 2, 3, 5, 10, 20]) {
  await p.mouse.move(cx + dx, cy);
  await new Promise((r) => setTimeout(r, 80));
  steps.push({ dx, width: await readW() });
}
await p.mouse.up();
console.log(JSON.stringify({ ...info, cx, cy, steps, afterUp: await readW() }, null, 2));
await b.disconnect();
