/**
 * Refresh-and-check for the running app (CRISP build).
 *
 *   node .tmp\verify.mjs                        # 1421, dpr 1.25 (real-DPI sim)
 *   node .tmp\verify.mjs http://localhost:1420/ # the app's own dev server
 *   node .tmp\verify.mjs http://127.0.0.1:1421/ 1
 *
 * Prints bodyLen / bodyText / pageerror and the crisp-text numbers. A white
 * screen shows up as bodyLen < 10000; a render crash as a pageerror line.
 */
import puppeteer from "puppeteer-core";

const EDGE = "C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe";
const BASE = process.argv[2] ?? "http://127.0.0.1:1421/";
const DPR = Number(process.argv[3] ?? 1.25);

const browser = await puppeteer.launch({
  executablePath: EDGE,
  headless: "new",
  args: ["--hide-scrollbars", `--force-device-scale-factor=${DPR}`],
});
const page = await browser.newPage();
const logs = [];
page.on("console", (m) => {
  if (m.type() === "error") logs.push(`[console.error] ${m.text()}`);
});
page.on("pageerror", (e) => logs.push(`[pageerror] ${e.message}`));

await page.setViewport({ width: 1280, height: 720, deviceScaleFactor: DPR });
try {
  await page.goto(BASE, { waitUntil: "networkidle0", timeout: 25000 });
} catch (e) {
  logs.push(`[goto] ${e.message}`);
}
await new Promise((r) => setTimeout(r, 1500));

const info = await page.evaluate(() => {
  const root = document.documentElement;
  const cs = getComputedStyle(root);
  const out = {
    bodyLen: document.body.innerHTML.length,
    bodyText: document.body.innerText.replace(/\s+/g, " ").slice(0, 220),
    rootChildren: document.getElementById("root")?.children.length ?? -1,
    dpr: window.devicePixelRatio,
    zoom: getComputedStyle(document.querySelector(".ui-scale-root") ?? root)
      .zoom,
    deviceFactor: cs.getPropertyValue("--device-factor").trim(),
    hairline: cs.getPropertyValue("--hairline").trim(),
    fs: {
      "2xs": cs.getPropertyValue("--fs-2xs").trim(),
      xs: cs.getPropertyValue("--fs-xs").trim(),
      sm: cs.getPropertyValue("--fs-sm").trim(),
      md: cs.getPropertyValue("--fs-md").trim(),
      lg: cs.getPropertyValue("--fs-lg").trim(),
      "2xl": cs.getPropertyValue("--fs-2xl").trim(),
    },
    bodyFontSize: getComputedStyle(document.body).fontSize,
  };
  const sizes = new Set();
  for (const el of document.querySelectorAll("h2,p,span,button")) {
    const r = el.getBoundingClientRect();
    if (r.width > 2 && r.height > 2) sizes.add(getComputedStyle(el).fontSize);
  }
  out.textSizes = [...sizes].sort((a, b) => parseFloat(a) - parseFloat(b));
  return out;
});

await page.screenshot({ path: "E:\\WORK\\forui_tauri\\.tmp\\verify.png" });
console.log(JSON.stringify(info, null, 2));
console.log("---- logs ----");
console.log(logs.join("\n").slice(0, 3000) || "(none)");
await browser.close();
