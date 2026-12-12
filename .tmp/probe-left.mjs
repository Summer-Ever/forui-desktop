import puppeteer from "puppeteer-core";
const b = await puppeteer.connect({ browserURL: "http://127.0.0.1:9222", defaultViewport: null });
const p = (await b.pages()).find((x) => x.url().includes("1420"));
const out = await p.evaluate(() => {
  const probe = (x, y) => {
    const el = document.elementFromPoint(x, y);
    if (!el) return { x, y, el: null };
    const r = el.getBoundingClientRect();
    return {
      x, y,
      tag: el.tagName, cls: String(el.className).slice(0, 60),
      text: (el.textContent || "").trim().slice(0, 30),
      rect: { l: Math.round(r.left), t: Math.round(r.top), w: Math.round(r.width), h: Math.round(r.height) },
      parentCls: String(el.parentElement?.className || "").slice(0, 60),
    };
  };
  return [probe(2, 300), probe(2, 500), probe(2, 700), probe(20, 400), probe(60, 400)];
});
console.log(JSON.stringify(out, null, 2));
await b.disconnect();
