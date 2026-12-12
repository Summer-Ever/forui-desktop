import path from "node:path";
import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";

// `scripts/build-web.mjs` sets this before spawning Vite. The alias below swaps
// the page-module glob so the impose bundle never imports suite pages (and
// vice versa), instead of only hiding them in the sidebar.
const EDITION = process.env.VITE_EDITION === "impose" ? "impose" : "suite";
const PAGE_MODULES_ALIAS =
  EDITION === "impose"
    ? [
        {
          find: "@/lib/page-modules",
          replacement: path.resolve(
            __dirname,
            "./src/lib/page-modules.impose.ts",
          ),
        },
      ]
    : [];

// https://vite.dev/config/
export default defineConfig({
  plugins: [react(), tailwindcss()],
  // Surfaced on the 关于 page as "构建时间"; a fresh `npm run build` shifts it.
  define: {
    __BUILD_TIME__: JSON.stringify(
      (() => {
        const now = new Date();
        const pad = (value: number) => String(value).padStart(2, "0");
        return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())} ${pad(now.getHours())}:${pad(now.getMinutes())}`;
      })(),
    ),
  },
  resolve: {
    alias: [
      ...PAGE_MODULES_ALIAS,
      { find: "@", replacement: path.resolve(__dirname, "./src") },
    ],
  },
  // Tauri expects a fixed port and does not want Vite clearing the console.
  clearScreen: false,
  server: {
    port: 1420,
    strictPort: true,
    watch: { ignored: ["**/src-tauri/**"] },
  },
});
