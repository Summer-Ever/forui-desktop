import puppeteer from "puppeteer-core";

const browser = await puppeteer.connect({ browserURL: "http://127.0.0.1:9222", defaultViewport: null });
const pages = await browser.pages();
const page = pages.find((p) => p.url().includes("1420")) ?? pages[0];

// go to settings
await page.evaluate(() => {
  const items = Array.from(document.querySelectorAll("a,button"));
  const target = items.find((el) => (el.textContent ?? "").trim() === "设置");
  if (target) (target as HTMLElement).click();
});
await new Promise((r) => setTimeout(r, 700));

const before = await page.evaluate(() => {
  const btns = Array.from(document.querySelectorAll("button"));
  const t = btns.find((b) => /标准|紧凑|宽松/.test(b.textContent ?? ""));
  if (!t) return { found: false, sample: btns.map((b) => (b.textContent ?? "").trim().slice(0, 12)).slice(0, 25) };
  const cs = getComputedStyle(t);
  return { found: true, triggerText: (t.textContent ?? "").trim(), font: cs.fontSize, rect: t.getBoundingClientRect().toJSON() };
});

let opened = { ok: false };
if (before.found) {
  await page.evaluate(() => {
    const btns = Array.from(document.querySelectorAll("button"));
    const t = btns.find((b) => /标准|紧凑|宽松/.test(b.textContent ?? ""));
    (t as HTMLElement)?.click();
  });
  await new Promise((r) => setTimeout(r, 600));
  opened = await page.evaluate(() => {
    const items = Array.from(document.querySelectorAll('[role="option"]'));
    const listbox = document.querySelector('[role="listbox"]');
    const lcs = listbox ? getComputedStyle(listbox) : null;
    const first = items[0] as HTMLElement | undefined;
    const fcs = first ? getComputedStyle(first) : null;
    return {
      count: items.length,
      listboxZoom: lcs?.zoom ?? null,
      listboxParentZoom: listbox?.parentElement ? getComputedStyle(listbox.parentElement).zoom : null,
      itemZoom: fcs?.zoom ?? null,
      itemFont: fcs?.fontSize ?? null,
      itemHeight: first ? Math.round(first.getBoundingClientRect().height) : null,
      itemText: (first?.textContent ?? "").trim(),
      portalParent: listbox?.closest("body") ? "body" : "other",
      wrapperStyle: listbox?.parentElement?.getAttribute("style") ?? null,
    };
  });
  await page.screenshot({ path: "E:\\WORK\\forui_tauri\\.captures\\select-open-probe.png" });
  await page.keyboard.press("Escape");
}
console.log(JSON.stringify({ before, opened }, null, 2));
await browser.disconnect();
