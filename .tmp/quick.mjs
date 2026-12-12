import puppeteer from "puppeteer-core";
import path from "node:path";
const BASE = "http://localhost:1421/";
const browser = await puppeteer.launch({
  executablePath: "C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe",
  headless: "new",
  args: ["--force-device-scale-factor=1"],
  defaultViewport: { width: 1280, height: 720, deviceScaleFactor: 1 },
});
const page = await browser.newPage();
async function shot(hash, file, pre = null) {
  await page.goto("about:blank");
  await page.goto(BASE + hash, { waitUntil: "networkidle0" });
  if (pre) await page.evaluate(pre);
  await new Promise((r) => setTimeout(r, 500));
  await page.screenshot({ path: path.resolve(".captures", file) });
  const info = await page.evaluate(() => {
    const item = document.querySelector('[data-sidebar-item][data-selected="true"]');
    const other = document.querySelector('[data-sidebar-item][data-selected="false"]');
    const cs = (el) => (el ? { bg: getComputedStyle(el).backgroundColor, color: getComputedStyle(el).color } : null);
    return {
      accent: document.documentElement.dataset.accent,
      fontUi: document.documentElement.dataset.fontUi,
      fontHeading: document.documentElement.dataset.fontHeading,
      primary: getComputedStyle(document.documentElement).getPropertyValue("--primary").trim(),
      selected: cs(item),
      unselected: cs(other),
      bodyFont: getComputedStyle(document.body).fontFamily.slice(0, 60),
      h2Font: getComputedStyle(document.querySelector("h2")).fontFamily.slice(0, 60),
    };
  });
  console.log(file, JSON.stringify(info));
}
await shot("#/settings", "tmp-settings.png");
await shot("#/overview", "tmp-overview.png");
await browser.close();
