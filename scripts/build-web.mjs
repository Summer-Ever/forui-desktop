#!/usr/bin/env node
/**
 * Builds one web edition of the frontend.
 *
 *   node scripts/build-web.mjs suite    -> dist/        (Forui Desktop)
 *   node scripts/build-web.mjs impose   -> dist-impose/ (Forui Impose)
 *
 * The edition is passed to Vite as `VITE_EDITION`; `vite.config.ts` uses it to
 * swap the page-module glob and `src/lib/edition.ts` bakes it into the bundle.
 * The child's exit code is propagated unchanged so `npm run build` fails loudly.
 */
import { spawnSync } from "node:child_process";

const edition = process.argv[2];
if (edition !== "suite" && edition !== "impose") {
  console.error(`usage: node scripts/build-web.mjs <suite|impose>`);
  process.exit(2);
}

const outDir = edition === "impose" ? "dist-impose" : "dist";
const env = {
  ...process.env,
  VITE_EDITION: edition,
  VITE_OUT_DIR: outDir,
};

console.log(`[build-web] edition=${edition} outDir=${outDir}`);

const result = spawnSync(
  "npx",
  ["vite", "build", "--outDir", outDir, "--emptyOutDir"],
  {
    stdio: "inherit",
    shell: true,
    env,
  },
);

if (result.error) {
  console.error(`[build-web] failed to spawn vite: ${result.error.message}`);
  process.exit(1);
}
process.exit(result.status ?? 1);
