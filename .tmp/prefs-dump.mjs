import puppeteer from "puppeteer-core";
const b = await puppeteer.connect({ browserURL: "http://127.0.0.1:9222", defaultViewport: null });
const p = (await b.pages()).find((x) => x.url().includes("1420"));
const out = await p.evaluate(() => {
  const dump = {};
  for (let i = 0; i < localStorage.length; i++) {
    const k = localStorage.key(i);
    if (k && k.startsWith("forui.")) dump[k] = localStorage.getItem(k);
  }
  return { dump, hash: location.hash };
});
console.log(JSON.stringify(out, null, 2));
await b.disconnect();
