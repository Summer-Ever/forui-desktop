import puppeteer from "puppeteer-core";
const b = await puppeteer.connect({ browserURL: "http://127.0.0.1:9222", defaultViewport: null });
const p = (await b.pages()).find((x) => x.url().includes("1420"));
const out = await p.evaluate(() => {
  const row = document.querySelector('[data-setting-row="界面缩放"], #setting-ui-scale');
  const txt = document.body.innerText;
  const scaleLine = txt.split("\n").filter((l) => /界面缩放|字体大小|%/.test(l)).slice(0, 6);
  const slider = document.querySelector('#setting-ui-scale input, [id*="ui-scale"] input');
  return {
    hasRow: !!row,
    lines: scaleLine,
    sliderValue: slider ? slider.value : null,
  };
});
console.log(JSON.stringify(out, null, 2));
await b.disconnect();
