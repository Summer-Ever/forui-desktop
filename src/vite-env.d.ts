/// <reference types="vite/client" />

/** ISO timestamp injected at build time by `vite.config.ts` (see `define`). */
declare const __BUILD_TIME__: string;

/** `package.json` `version` (bare, e.g. `1.1.1`) injected by `vite.config.ts`. */
declare const __APP_VERSION__: string;
