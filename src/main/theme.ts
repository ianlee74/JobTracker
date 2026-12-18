import { BrowserWindow, nativeTheme } from "electron";
import { normalizeTheme, readConfig, type ThemePreference } from "../core/config.js";

// The renderer's palette follows `prefers-color-scheme`, and Electron reports that from
// nativeTheme.themeSource: setting it to 'light' or 'dark' overrides Windows for every page,
// and 'system' follows Windows live. So the theme is applied here, before a window draws.

/** The window's own background, shown before the page paints: --bg of each palette. */
const BACKGROUND = { dark: "#101d32", light: "#f3f6fb" } as const;

export function windowBackground(): string {
  return nativeTheme.shouldUseDarkColors ? BACKGROUND.dark : BACKGROUND.light;
}

function paintWindows() {
  const bg = windowBackground();
  for (const w of BrowserWindow.getAllWindows()) if (!w.isDestroyed()) w.setBackgroundColor(bg);
}

export function applyTheme(pref: ThemePreference) {
  nativeTheme.themeSource = pref;
  paintWindows();
}

/** At startup: apply the saved theme, and keep window backgrounds in step when Windows changes. */
export function initTheme() {
  applyTheme(normalizeTheme(readConfig().theme));
  nativeTheme.on("updated", paintWindows);
}
