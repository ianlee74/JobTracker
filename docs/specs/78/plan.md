# Plan for #78: Add a light theme

Build in this order. Each step leaves the app working in Dark.

1. **Theme module.** Add `web/src/theme.js` exporting `THEME_STORAGE_KEY = 'jobtracker.theme'`, `THEME_PREFERENCES = ['system', 'light', 'dark']`, `DEFAULT_THEME = 'system'`, `readPreference(storage)`, `resolveTheme(pref, systemPrefersDark)`, `applyTheme(pref)`, `setThemePreference(pref)` and `initTheme()` (applies, installs the `matchMedia` change listener and the `storage` listener once). Keep `readPreference` and `resolveTheme` pure so Node can import them.
   Check: `node -e "import('./web/src/theme.js').then(m => console.log(m.resolveTheme('system', true)))"` prints `dark`.

2. **Theme test, part 1.** Add `scripts/test-theme.mjs` with tests 1–2 from the spec, and change `package.json` `test` to `node scripts/test-auth.mjs && node scripts/test-theme.mjs`.
   Check: `npm test` passes.

3. **Pre-paint script.** In `web/index.html` add a classic inline `<script>` at the top of `<head>` that reads `localStorage['jobtracker.theme']`, resolves it and sets `document.documentElement.dataset.theme` (storage error → `system`; no `matchMedia` → `dark`; same rule as `theme.js`). Call `initTheme()` in `web/src/main.jsx` before `createRoot`. Add test 3.
   Check: `npm test`; in `npm run dev`, set `localStorage['jobtracker.theme']='light'` in DevTools, reload, and `<html data-theme="light">` is present before the bundle runs (no visual change yet).

4. **Dark palette as variables (no visual change).** In `web/src/styles.css` and `web/src/jobs.css`, introduce every variable listed in the spec on `:root` with today's exact values, move `--active-bg`, `--control-border`, `--selected`, `--highlight` from `.shell` to `:root`, and replace each hard-coded colour with its variable. Replace both `@media (prefers-color-scheme: dark)` blocks with the variables (dark values = the old OS-dark pair). Remove the `var(--x, #fallback)` fallbacks. Add tests 4 and 8.
   Check: `npm test`; `npm run build`; in `npm run dev` compare Jobs, Company, Contacts, Interviews and dialogs with `main` — identical.

5. **Status colours.** Add `--status-*` variables (today's values) to `:root`; change `STATUS_COLORS` in `web/src/constants.js` to `var(--status-…)` strings and the fallback in `web/src/JobTable.jsx` to `var(--status-unknown)`. Add tests 5 (status part) and 6.
   Check: `npm test`; status dots, pills, the status select and company jobs table look unchanged.

6. **Light palette.** Add `:root[data-theme="light"]` with `color-scheme: light` and light values for every variable (starting values in the spec), plus the light-only `.company-mark.has-image` border. Add test 5 (same variable set) and test 7 (contrast); tune values until it passes.
   Check: `npm test`; set the storage key to `light`, reload, and walk every screen in the spec's manual list.

7. **Theme picker in Settings.** Add `web/src/ThemePicker.jsx` (radio group per `design.md`) using `readPreference`/`setThemePreference`, and render it as the first section of `web/src/SettingsDialog.jsx`. Add its small styles to `styles.css` using variables only.
   Check: open Settings, switch between all three options; the page changes at once, Cancel keeps the choice, reload keeps it with no flash; with Match system, flip the Windows theme and the app follows; a second tab follows.

8. **Docs.** Add the Theme paragraph from `design.md` to `README.md`.
   Check: read it on the rendered README.

9. **Final pass.** `npm test`, `npm run build`, and the full manual list from the spec in both themes; note results in the PR.
