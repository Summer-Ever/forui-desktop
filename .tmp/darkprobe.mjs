import puppeteer from "puppeteer-core";
const BASE = "http://localhost:1421/";
const browser = await puppeteer.launch({
  executablePath: "C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe",
  headless: "new",
  defaultViewport: { width: 1280, height: 720, deviceScaleFactor: 1 },
});

function oklchToY(str) {
  const m = /oklch\(([\d.]+)\s+([\d.]+)\s+([\d.]+)/.exec(str);
  if (!m) return null;
  const [L, C, h] = [Number(m[1]), Number(m[2]), Number(m[3])];
  const rad = (h * Math.PI) / 180;
  const a = C * Math.cos(rad);
  const b = C * Math.sin(rad);
  const l_ = L + 0.3963377774 * a + 0.2158037573 * b;
  const m_ = L - 0.1055613458 * a - 0.0638541728 * b;
  const s_ = L - 0.0894841775 * a - 1.291485548 * b;
  const l = l_ ** 3, mm = m_ ** 3, s = s_ ** 3;
  const r = 4.0767416621 * l - 3.3077115913 * mm + 0.2309699292 * s;
  const g = -1.2684380046 * l + 2.6097574011 * mm - 0.3413193965 * s;
  const bl = -0.0041960863 * l - 0.7034186147 * mm + 1.707614701 * s;
  const cl = (v) => Math.min(1, Math.max(0, v));
  return 0.2126 * cl(r) + 0.7152 * cl(g) + 0.0722 * cl(bl);
}
const contrast = (a, b) => (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);

const page = await browser.newPage();
async function probe(seed) {
  await page.goto("about:blank");
  await page.evaluateOnNewDocument((s) => {
    localStorage.clear();
    for (const [k, v] of Object.entries(s)) localStorage.setItem(k, String(v));
  }, seed);
  await page.goto(BASE + "#/settings", { waitUntil: "networkidle0" });
  await new Promise((r) => setTimeout(r, 350));
  return page.evaluate(() => {
    const cs = getComputedStyle(document.documentElement);
    return {
      dark: document.documentElement.classList.contains("dark"),
      bg: cs.getPropertyValue("--background").trim(),
      fg: cs.getPropertyValue("--foreground").trim(),
      muted: cs.getPropertyValue("--muted-foreground").trim(),
      accent: cs.getPropertyValue("--accent").trim(),
      chrome: cs.getPropertyValue("--chrome").trim(),
      inlineBg: document.documentElement.style.getPropertyValue("--background"),
      inlineCount: document.documentElement.style.length,
      sliderDisabled: document.querySelector('[data-dark-level-row]')?.getAttribute("data-dark-level-enabled"),
      accentAttr: document.documentElement.dataset.accent,
    };
  });
}

for (const level of [0, 50, 100]) {
  const r = await probe({ "forui.themeMode": "dark", "forui.darkLevel": level, "forui.accent": "neutral" });
  console.log(level, r.bg, "L=" + (oklchToY(r.bg) === null ? "?" : (Math.cbrt(oklchToY(r.bg))).toFixed(3)),
    "contrast=" + contrast(oklchToY(r.fg), oklchToY(r.bg)).toFixed(2),
    "muted=" + contrast(oklchToY(r.muted), oklchToY(r.bg)).toFixed(2),
    "inline=" + r.inlineCount, "enabled=" + r.sliderDisabled);
}
const light = await probe({ "forui.themeMode": "light", "forui.darkLevel": 100 });
console.log("light", light.dark, light.bg, "inline=" + light.inlineCount, "enabled=" + light.sliderDisabled);
const blue = await probe({ "forui.themeMode": "dark", "forui.darkLevel": 50, "forui.accent": "blue" });
console.log("blue-accent", blue.accent, blue.accentAttr);
await browser.close();
