// dark-level palette derivation + contrast verification
const lev = (l) => 0.16 + (l / 100) * 0.14; // background L, 0.16 .. 0.30

function oklchToRgbStr(L, C, hDeg) {
  const h = (hDeg * Math.PI) / 180;
  const a = C * Math.cos(h), b = C * Math.sin(h);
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
  const f = (v) => { const s = v / 255; return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4; };
  return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b);
};
const ratio = (p, q) => { const [x, y] = [lum(p), lum(q)].sort((a, b) => b - a); return (x + 0.05) / (y + 0.05); };
const FG = oklchToRgbStr(0.985, 0.002, 286);
const MUTED = oklchToRgbStr(0.72, 0.012, 286);

console.log("level  background            card   chrome  fg/bg  muted/bg  card/bg");
for (const level of [0, 25, 50, 75, 100]) {
  const L = lev(level);
  const bg = oklchToRgbStr(L, 0.006, 286);
  const card = oklchToRgbStr(L + 0.018, 0.006, 286);
  const chrome = oklchToRgbStr(L + 0.04, 0.006, 286);
  console.log(
    `${String(level).padStart(4)}  oklch(${L.toFixed(3)} 0.006 286)  ${(L + 0.018).toFixed(3)}  ${(L + 0.04).toFixed(3)}   ${ratio(FG, bg).toFixed(1)}   ${ratio(MUTED, bg).toFixed(1)}     ${ratio(card, bg).toFixed(3)}`,
  );
}
