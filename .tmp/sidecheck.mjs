import puppeteer from "puppeteer-core";
const b = await puppeteer.connect({ browserURL: "http://127.0.0.1:9222", defaultViewport: null });
const p = (await b.pages()).find((x) => x.url().includes("1420"));
const out = await p.evaluate(() => {
  const nav = document.querySelector("[data-sidebar-nav]");
  return {
    hasSearchField: !!document.querySelector('[data-sidebar-nav] input'),
    hasCtrlK: document.body.innerText.includes("Ctrl K"),
    navText: (nav?.innerText || "").replace(/\n+/g, " / ").slice(0, 200),
    chevrons: [...document.querySelectorAll("[data-sidebar-nav] button svg.lucide-chevron-down")].length,
    separators: document.querySelectorAll('[role="separator"]').length,
  };
});
console.log(JSON.stringify(out, null, 2));
await b.disconnect();
