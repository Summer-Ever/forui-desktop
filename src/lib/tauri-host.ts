/**
 * Environment probe for the Tauri WebView2 host.
 *
 * Kept in `lib` so both the shell components and the settings data layer can
 * ask the same question: are we running inside the desktop window, or in a
 * plain browser tab served by Vite on :1420? Tauri `invoke` only exists in the
 * former, so every call site must branch on this instead of catching the
 * resulting `TypeError`.
 */
export function isTauriHost(): boolean {
  return typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;
}