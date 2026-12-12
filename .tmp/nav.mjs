import puppeteer from "puppeteer-core";
const b = await puppeteer.launch({ executablePath: "C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe", headless: true, args: ["--no-sandbox"] });
const p = await b.newPage();
const errs = [];
p.on("pageerror", (e) => errs.push(String(e)));
await p.goto("http://localhost:1420/", { waitUntil: "networkidle2", timeout: 30000 });
await new Promise((r) => setTimeout(r, 1500));
const nav = await p.evaluate(() => {
  const groups = [...document.querySelectorAll("[data-nav-group]")].map((g) => ({
    group: g.getAttribute("data-nav-group"),
    items: [...g.querySelectorAll("button,a")].map((n) => n.textContent.trim()).filter(Boolean),
  }));
  return { groups, hash: location.hash, title: document.title };
});
console.log(JSON.stringify({ nav, errs, bodyLen: await p.evaluate(() => document.body.innerText.length) }, null, 2));
await b.close();
