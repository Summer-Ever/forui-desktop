import puppeteer from "puppeteer-core";
const b = await puppeteer.connect({ browserURL: "http://127.0.0.1:9222", defaultViewport: null });
const p = (await b.pages()).find((x) => x.url().includes("1420"));
const out = await p.evaluate(() => {
  const t = document.body.innerText.split("\n");
  const i = t.findIndex((l) => l.trim() === "界面缩放");
  return { around: t.slice(i, i + 4) };
});
console.log(JSON.stringify(out, null, 2));
await b.disconnect();
