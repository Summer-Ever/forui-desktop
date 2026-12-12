import { readFileSync } from "node:fs";
const s = JSON.parse(readFileSync("./node_modules/@tauri-apps/cli/config.schema.json", "utf8"));
const defs = s.definitions || s.$defs || {};
const n = defs.NsisConfig;
if (!n) { console.log("candidates:", Object.keys(defs).filter(k => /Nsis|Windows/i.test(k))); process.exit(0); }
console.log("NSIS keys:", Object.keys(n.properties).join(", "));
for (const k of ["installMode", "installerHooks", "template", "allowDowngrades", "compression"]) {
  console.log(k, "=", JSON.stringify(n.properties[k]?.enum || n.properties[k]?.type || n.properties[k]));
}
const w = defs.WindowsConfig || defs.BundleWindowsConfig;
console.log("Windows keys:", Object.keys((w && w.properties) || {}).join(", "));
