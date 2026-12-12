import puppeteer from "puppeteer-core";
const b = await puppeteer.launch({ executablePath: "C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe", headless: true, args: ["--no-sandbox"] });
const p = await b.newPage();
await p.setViewport({ width: 1280, height: 900 });
await p.goto("http://localhost:1420/#/catalog", { waitUntil: "domcontentloaded", timeout: 30000 });
await p.waitForFunction(() => document.body.innerText.includes("主导航"), { timeout: 20000 });
await new Promise((r) => setTimeout(r, 800));
const out = await p.evaluate(() => {
  const nav = document.querySelector("[data-sidebar-nav]");
  const items = [...document.querySelectorAll("[data-sidebar-nav] button")].map((n) => {
    const r = n.getBoundingClientRect();
    return { text: n.textContent.trim().slice(0, 8), top: Math.round(r.top), h: Math.round(r.height) };
  });
  return {
    groups: [...document.querySelectorAll("[data-nav-group]")].map((g) => g.getAttribute("data-nav-group")),
    navScrollTop: nav?.scrollTop, navScrollH: nav?.scrollHeight, navClientH: nav?.clientHeight,
    items,
    hasSettings: document.body.innerText.includes("设置"),
  };
});
console.log(JSON.stringify(out, null, 2));
await b.close();
