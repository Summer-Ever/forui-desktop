/**
 * Build-time edition switch.
 *
 * One repository produces two independent Windows applications:
 *   suite  — Tenon 榫卯: shell + LegionAuto / TunnelDeck / AssetVault
 *   impose — Tenon Impose 拼版: shell + the four imposition pages only
 *
 * `scripts/build-web.mjs` sets `VITE_EDITION` before Vite starts, so the value
 * is baked into each bundle and the page registry can be pruned statically.
 */
export type Edition = "suite" | "impose";

export const EDITION: Edition =
  import.meta.env.VITE_EDITION === "impose" ? "impose" : "suite";

export const APP_TITLE =
  EDITION === "impose" ? "Tenon Impose 拼版" : "Tenon 榫卯";
export const APP_SUBTITLE =
  EDITION === "impose" ? "拼版与装订" : "Windows Skeleton";
