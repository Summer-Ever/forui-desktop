// WCAG contrast check for candidate accent tokens (OKLCH -> sRGB -> relative luminance)
const ok = (l, c, hDeg) => {
  const h = (hDeg * Math.PI) / 180;
  return [l, c * Math.cos(h), c * Math.sin(h)];
};
function oklchToRgbStr([L, a, b]) {
  const l_ = L + 0.3963377774 * a + 0.2158037573 * b;
  const m_ = L - 0.1055613458 * a - 0.0638541728 * b;
  const s_ = L - 0.0894841775 * a - 1.291485548 * b;
  const l = l_ ** 3, m = m_ ** 3, s = s_ ** 3;
  let r = 4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s;
  let g = -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s;
  let bb = -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s;
  const enc = (x) => {
    const v = x <= 0.0031308 ? 12.92 * x : 1.055 * Math.pow(Math.max(x, 0), 1 / 2.4) - 0.055;
    return Math.min(255, Math.max(0, Math.round(v * 255)));
  };
  return [enc(r), enc(g), enc(bb)];
}
const lum = ([r, g, b]) => {
  const f = (v) => {
    const s = v / 255;
    return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b);
};
const ratio = (a, b) => {
  const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p);
  return (x + 0.05) / (y + 0.05);
};

const WHITE = [255, 255, 255];
const DARK_BG = oklchToRgbStr(ok(0.205, 0.006, 286)); // dark --background guess
const LIGHT_BG = WHITE;

const presets = {
  "中性 Zinc": [0.55, 0.012, 286],
  "蓝 Blue": [0.55, 0.19, 255],
  "青 Teal": [0.54, 0.12, 195],
  "绿 Green": [0.54, 0.16, 152],
  "紫 Violet": [0.55, 0.21, 296],
  "玫瑰 Rose": [0.57, 0.20, 16],
  "琥珀 Amber": [0.58, 0.15, 72],
  "橙 Orange": [0.56, 0.17, 45],
};

console.log("preset            L     C   hue | light:白字/强调 | 强调/白底 | dark:白字/强调 | 强调/深底");
for (const [name, [L, C, h]] of Object.entries(presets)) {
  const solid = oklchToRgbStr(ok(L, C, h));
  const light = oklchToRgbStr(ok(L + 0.06, C * 0.95, h));
  const dark = oklchToRgbStr(ok(L + 0.02, C, h));
  const rgb = (c) => `rgb(${c.join(",")})`;
  console.log(
    `${name.padEnd(16)} ${L} ${C.toFixed(2)} ${String(h).padStart(3)} | ${ratio(WHITE, solid).toFixed(2).padStart(5)} (${rgb(solid)}) | ${ratio(solid, LIGHT_BG).toFixed(2).padStart(5)} | ${ratio(WHITE, dark).toFixed(2).padStart(5)} | ${ratio(dark, DARK_BG).toFixed(2).padStart(5)}`,
  );
}

