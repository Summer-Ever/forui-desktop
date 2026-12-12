import puppeteer from "puppeteer-core";
const v = await (await fetch("http://127.0.0.1:9222/json/version")).json();
const b = await puppeteer.connect({ browserWSEndpoint: v.webSocketDebuggerUrl, defaultViewport: null });
const p = (await b.pages()).find((x) => x.url().includes("1420"));
if (p) {
  await p.evaluate(() => {
    localStorage.setItem("forui.themeMode", "system");
    localStorage.setItem("forui.fontScale", "1.28");
    location.hash = "#/overview";
  });
  await new Promise((r) => setTimeout(r, 400));
  await p.reload({ waitUntil: "domcontentloaded" });
  const state = await p.evaluate(() => ({
    tm: localStorage.getItem("forui.themeMode"),
    fs: localStorage.getItem("forui.fontScale"),
    hash: location.hash,
    html: document.documentElement.className,
  }));
  console.log(JSON.stringify(state));
}
await b.disconnect();
