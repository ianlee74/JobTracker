# Plan for #78: Add a light theme

Build in this order. Each step leaves the app working in Dark.

1. **Theme module.** Add `web/src/theme.js`. It exports:
   - `THEME_STORAGE_KEY = 'jobtracker.theme'`, `THEME_PREFERENCES = ['system', 'light', 'dark']` and `DEFAULT_THEME = 'system'`
   - the pure functions `readPreference(storage)` and `resolveTheme(pref, systemPrefersDark)`
   - `getThemePreference()`, `setThemePreference(pref)`, `applyTheme()`, `subscribe(listener)`, and `initTheme()`, which applies the theme and installs the `matchMedia` `change` listener and the `storage` listener once.

   Keep the pure functions free of `window`, so Node can import them.
   Check: `node -e "import('./web/src/theme.js').then(m => console.log(m.resolveTheme('system', true)))"` prints `dark`.

2. **Theme test, part 1.** Add `scripts/test-theme.mjs` with tests 1 and 2 from the spec. Append it to the `test` script in `package.json`: `node scripts/test-auth.mjs && node scripts/test-dates.mjs && node scripts/test-theme.mjs`.
   Check: `npm test` passes, and the auth and dates tests still run.

3. **Pre-paint script and init.**
   - `web/index.html`: add the classic inline `<script>` at the top of `<head>`. It reads `localStorage['jobtracker.theme']`, resolves it and sets `document.documentElement.dataset.theme`, with the same rules as `theme.js`.
   - `web/src/main.jsx`: call `initTheme()` before `createRoot`.
   - Add test 3.

   Check: `npm test` passes. In `npm run dev`, set `localStorage['jobtracker.theme'] = 'light'` and reload: `<html data-theme="light">` is present before the bundle runs. There's no visual change yet.

4. **Dark palette as variables (no visual change).**
   - In `web/src/styles.css` and `web/src/jobs.css`, add every palette variable from the spec to `:root` with today's exact values. Move `--active-bg`, `--control-border`, `--selected` and `--highlight` from `.shell` to `:root`.
   - Replace each hard-coded colour with its variable. This includes `white` becoming `--on-primary` and `#10223a` becoming `--on-recent` in both files.
   - Replace both `@media (prefers-color-scheme: dark)` blocks (`.research-confidence`, `.ni-notice`) with the notice variables.
   - Remove the `var(--x, #fallback)` fallbacks.
   - Add tests 4 and 8.

   Check: `npm test` and `npm run build` pass. In `npm run dev`, Jobs, Company, Contacts, Interviews, Settings and the dialogs look identical to `main`.

5. **Status colours.**
   - Add the `--status-*` variables (today's values) and `--status-unknown` to `:root`.
   - Change `STATUS_COLORS` in `web/src/constants.js` to `var(--status-…)` strings, and the fallback in `web/src/JobTable.jsx` to `var(--status-unknown)`.
   - Add test 6 and the status part of test 5.

   Check: `npm test` passes. Status dots, pills, the status select and the company jobs table look unchanged.

6. **Light palette.**
   - Add `:root[data-theme="light"]` with `color-scheme: light` and a light value for every variable (starting values in the spec).
   - Add the light-only inset border on `.company-mark.has-image`.
   - Add test 5 (same variable set) and test 7 (contrast). Tune values until it passes.

   Check: `npm test` passes. Set the storage key to `light`, reload, and walk every screen in the spec's manual list.

7. **Appearance section on the Settings page.**
   - Add `web/src/ThemePicker.jsx`, the radio group in `design.md`. It reads `getThemePreference()`, calls `setThemePreference()` on change and stays in step through `subscribe`.
   - In `web/src/SettingsPage.jsx`, replace the `{/* #78 adds its "Appearance" section here… */}` comment with `<ThemePicker />`. Also render it in the no-person branch and in the loading/error state.
   - Do not touch `valuesFrom`, `current`, `baseline`, `dirty`, `handleSave` or `handleDiscard`.
   - Add the picker's styles to `web/src/jobs.css` next to the `.settings-*` rules, using variables only, with an explicit reset of the `.settings-field input` look on the radios.

   Check: on Settings, switch between all three options. The page changes at once, **Unsaved changes** doesn't appear and Save stays disabled. Edit a field, change the theme, then click Discard: the field reverts and the theme doesn't. Reload keeps the choice with no flash. With Match system, flip the Windows theme and the app follows. A second tab follows. With no person selected, the section still shows.

8. **Docs.** Add the Theme paragraph from `design.md` to `README.md`, after the Settings mention in the job-search-instructions paragraph.
   Check: read the rendered README.

9. **Final pass.** Run `npm test` and `npm run build`, then the full manual list from the spec in both themes. Record the results in the PR.
