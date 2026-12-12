import puppeteer from "puppeteer-core";
const b = await puppeteer.launch({ executablePath: "C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe", headless: true, args: ["--no-sandbox"] });
const p = await b.newPage();
await p.setViewport({ width: 1280, height: 900 });
await p.goto("http://localhost:1420/#/overview", { waitUntil: "domcontentloaded" });
await p.waitForFunction(() => document.body.innerText.includes("主导航"), { timeout: 20000 });
await new Promise((r) => setTimeout(r, 600));
const info = await p.evaluate(() => {
  const h = document.querySelector('[role="separator"][aria-label="调整侧边栏宽度"]');
  const a = document.querySelector("aside");
  const hr = h.getBoundingClientRect();
  return { handle: { l: hr.left, t: hr.top, w: hr.width, h: hr.height }, asideW: Math.round(a.getBoundingClientRect().width) };
});
const { handle, asideW } = info;
const cx = Math.round(handle.l + handle.w / 2);
const cy = Math.round(handle.t + handle.h / 2);
const readW = () => p.evaluate(() => Math.round(document.querySelector("aside").getBoundingClientRect().width));
const steps = [];
await p.mouse.move(cx, cy);
await p.mouse.down();
for (const dx of [0, 1, 2, 3, 5, 8, 12, 20]) {
  await p.mouse.move(cx + dx, cy);
  await new Promise((r) => setTimeout(r, 60));
  steps.push({ dx, width: await readW() });
}
await p.mouse.up();
const afterUp = await readW();
console.log(JSON.stringify({ handle, startAsideW: asideW, steps, afterUp }, null, 2));
await b.close();
