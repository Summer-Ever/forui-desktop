/**
 * Reads the persisted preferences straight out of the running app, reloads the
 * page twice, and reports whether anything drifts on its own.
 *
 *   node tools\prefs-probe.mjs
 */
import puppeteer from "puppeteer-core";

const version = await (
  await fetch(process.env.CDP_ENDPOINT ?? "http://127.0.0.1:9222/json/version")
).json();
const browser = await puppeteer.connect({
  browserWSEndpoint: version.webSocketDebuggerUrl,
  defaultViewport: null,
});
const pages = await browser.pages();
const page = pages.find((p) => p.url().includes("localhost:1420")) ?? pages[0];

const read = () =>
  page.evaluate(() => {
    const keys = Object.keys(localStorage).sort();
    const prefs = Object.fromEntries(keys.map((k) => [k, localStorage.getItem(k)]));
    const label = [...document.querySelectorAll("span,div")].find((el) =>
      /^\d{2,3}%$/.test(el.textContent?.trim() ?? ""),
    );
    return {
      localStorage: prefs,
      visiblePercent: label?.textContent?.trim() ?? null,
      crisp: window.__crisp ?? null,
    };
  });

const a = await read();
await page.reload({ waitUntil: "networkidle0" });
await new Promise((r) => setTimeout(r, 800));
const b = await read();
await page.reload({ waitUntil: "networkidle0" });
await new Promise((r) => setTimeout(r, 800));
const c = await read();

console.log(JSON.stringify({ first: a, afterReload1: b, afterReload2: c }, null, 2));
browser.disconnect();
