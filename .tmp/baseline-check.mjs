import puppeteer from "puppeteer-core";
const b = await puppeteer.connect({ browserURL: "http://127.0.0.1:9222", defaultViewport: null });
const p = (await b.pages()).find((x) => x.url().includes("1420"));
const out = await p.evaluate(() => {
  const cs = getComputedStyle(document.documentElement);
  return {
    uiScaleVar: cs.getPropertyValue("--ui-scale").trim(),
    deviceFactor: cs.getPropertyValue("--device-factor").trim(),
    fsSm: cs.getPropertyValue("--fs-sm").trim(),
    fsBody: cs.getPropertyValue("--fs-md").trim(),
    storedUiScale: localStorage.getItem("forui.uiScale"),
    baselineMarker: localStorage.getItem("forui.uiScaleBaseline"),
    crisp: (window).__crisp ?? null,
    aboutText: document.body.innerText.match(/界面缩放[^\n]*/)?.[0] ?? null,
  };
});
console.log(JSON.stringify(out, null, 2));
await b.disconnect();
