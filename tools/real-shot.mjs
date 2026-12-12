/**
 * Capture the REAL running app window through WebView2's CDP endpoint.
 *
 * The app must have been started with
 *   WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS=--remote-debugging-port=9222
 *
 *   node tools\real-shot.mjs [name]
 *
 * Writes `.captures\real-<name>.png` at the webview's true device resolution
 * (Page.captureScreenshot, not a screen grab) and prints the live metrics that
 * the crisp-text invariant is about, so the numbers come from the actual
 * window instead of a headless simulation.
 */
import puppeteer from "puppeteer-core";
import { mkdirSync } from "node:fs";
import path from "node:path";

const ENDPOINT = process.env.CDP_ENDPOINT ?? "http://127.0.0.1:9222";
const name = process.argv[2] ?? "window";
const fontScale = process.argv[3];
const hash = process.argv[4];
const themeMode = process.argv[5];
const OUT = path.resolve(".captures");
mkdirSync(OUT, { recursive: true });

const version = await (await fetch(`${ENDPOINT}/json/version`)).json();
const browser = await puppeteer.connect({
  browserWSEndpoint: version.webSocketDebuggerUrl,
  defaultViewport: null,
});

const pages = await browser.pages();
const page = pages.find((p) => p.url().includes("localhost:1420")) ?? pages[0];
if (!page) {
  console.error("no page target found");
  process.exit(2);
}

// Deterministic baseline: pin the text scale (and optionally the route) before
// measuring, so a slider drag between two readings cannot move the numbers.
if (fontScale || hash || themeMode) {
  await page.evaluate(
    ({ fs, h, tm }) => {
      if (fs) localStorage.setItem("forui.fontScale", String(fs));
      if (tm) localStorage.setItem("forui.themeMode", tm);
      if (h) location.hash = `#/${h}`;
    },
    { fs: fontScale, h: hash, tm: themeMode },
  );
  await page.reload({ waitUntil: "networkidle0" });
  await new Promise((r) => setTimeout(r, 900));
}

const metrics = await page.evaluate(() => {
  const cs = getComputedStyle(document.documentElement);
  const brand = document.querySelector("[data-brand-name]");
  const navButtons = [...document.querySelectorAll("nav button")];
  return {
    url: location.href,
    inner: [window.innerWidth, window.innerHeight],
    dpr: window.devicePixelRatio,
    zoom: getComputedStyle(
      document.querySelector(".ui-scale-root") ?? document.documentElement,
    ).zoom,
    deviceFactor: cs.getPropertyValue("--device-factor").trim(),
    hairline: cs.getPropertyValue("--hairline").trim(),
    rootFont: getComputedStyle(document.documentElement).fontSize,
    fs: {
      "2xs": cs.getPropertyValue("--fs-2xs").trim(),
      xs: cs.getPropertyValue("--fs-xs").trim(),
      sm: cs.getPropertyValue("--fs-sm").trim(),
      md: cs.getPropertyValue("--fs-md").trim(),
      lg: cs.getPropertyValue("--fs-lg").trim(),
      "2xl": cs.getPropertyValue("--fs-2xl").trim(),
    },
    accent: cs.getPropertyValue("--accent").trim(),
    theme: document.documentElement.className,
    brand: brand && {
      text: brand.textContent,
      truncated: brand.scrollWidth > brand.clientWidth + 1,
      box: [brand.clientWidth, brand.scrollWidth],
    },
    navLabels: navButtons.map((b) => b.innerText.trim()),
    crisp: window.__crisp ?? null,
    errors: window.__errors ?? null,
  };
});

const file = path.join(OUT, `real-${name}.png`);
await page.screenshot({ path: file, captureBeyondViewport: false });
console.log(JSON.stringify({ file, ...metrics }, null, 2));
browser.disconnect();
