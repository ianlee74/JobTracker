# Plan — #89 UI Changes

Build in this order.

Every step from 2 on has the same automated check: `npm test`, `npm run typecheck` and
`npm run build` stay green. The manual checks named in each step come from the spec's
checklist. The owner runs those (see spec → Tests). An unattended builder runs what it can and
lists the rest as not yet run.

1. **Reproduce bug 3 before changing anything.**
   - Files: none.
   - Do: run `npm run app` on `main`, open a job, ⋯ → "Job #…". Record what happens: the
     devtools console (Ctrl+Shift+I), the URL afterwards, and whether a second window opened.
     Temporarily log `did-fail-load` and `render-process-gone` in main to check those too.
     Also try a job whose URL has no scheme (`www.example.com/x`) and the neighbouring "Open
     posting" row.
   - Check: the cause is written down for the decision record (H1–H5 in the spec, or a new
     one). If it is new, add its fix to step 6 or 7.
   - This step doesn't block the build. If you can't run the GUI or can't reproduce the bug,
     ship all of H1–H5 anyway and record "cause not confirmed" in 0089.

2. **Pure helpers and their tests.**
   - Files: `src/renderer/chrome.ts` (new), `src/main/window-rules.ts` (new),
     `src/renderer/constants.ts` (`jobHref`), `test/ui-chrome.test.ts` (new).
   - Do: `parseRailMode`, `parseRailHidden`, `SETTINGS_SECTIONS`, `settingsSectionsFor`,
     `defaultSettingsSection` and `resolveSettingsSection` go in `chrome.ts`.
     `isAppWindowUrl` and `isAllowedMainNavigation` go in `window-rules.ts`, with no Electron
     import. `jobHref` adds `https://` to host-like, scheme-less URLs.
   - Check: `npm test` (the new cases from the spec's Tests section pass, nothing else
     breaks).

3. **Window op `fullscreen` and F11.**
   - Files: `src/main/index.ts`, `src/preload/index.ts`, `src/renderer/desktop.ts`.
   - Do: extend the op union in all three files and handle `fullscreen` in the `jt:window`
     handler. Check whether the default menu already gives F11. Add the `before-input-event`
     handler only if it doesn't.
   - Check: `npm run typecheck`. In the app, F11 toggles once per press, and from devtools
     `jobTracker.window('fullscreen')` toggles too.

4. **Main-process safety nets.**
   - Files: `src/main/index.ts`.
   - Do:
     - `will-navigate` uses `isAllowedMainNavigation`, and the window-open handler uses
       `isAppWindowUrl`.
     - Add `render-process-gone` and `did-fail-load` reloads, with the 3-in-60s limit and the
       skip while `quitting`.
     - Add `will-prevent-unload` with the Leave/Stay dialog.
     - Grep `src/renderer` for `window.open`, `location.href =` and `location.assign` to
       confirm nothing legitimate is now blocked.
   - Check: manual checks 7, 9 and 10. The `?editJob=` window and the email preview still
     open.

5. **Title bar with slots and full screen.**
   - Files: `src/renderer/TitleBar.tsx`, `src/renderer/titlebar.css`, `src/renderer/Icon.tsx`.
   - Do:
     - Add the start and end slots and the full-screen toggle.
     - Keep the bar in full screen, with min/max hidden there.
     - Render without the bridge, minus the window buttons.
     - Put `no-drag` wrappers on every control.
     - Add the new icons.
   - Check: the app runs. Full screen shows the bar and the Exit button works (manual
     check 5). Drag and double-click behave (manual check 2).

6. **Error boundary and the job menu row.**
   - Files: `src/renderer/ErrorBoundary.tsx` (new), `src/renderer/main.tsx`,
     `src/renderer/JobBrowser.tsx`, `src/renderer/jobs.css`.
   - Do: wrap `<App />` in `ErrorBoundary`, keeping the title bar outside it. "Job #…" becomes
     the copy button with the "Copied #…"/"Couldn't copy" states and the muted style.
   - Check: manual checks 1 and 8.

7. **App controls into the title bar and the rail states.**
   - Files: `src/renderer/App.tsx`, `src/renderer/jobs.css`, `src/renderer/styles.css`.
   - Do:
     - Portal the hamburger and collapse toggle into the start slot, and the person selector
       and gear into the end slot (nothing when `window.opener`).
     - Remove `.rail-foot`, `.brand` and `.mobile-bar`, and their CSS.
     - Add `railMode`/`railHidden` with `localStorage`, the `.rail.icons` styles, the
       hidden-rail grid, and the stage and nav `title`/`aria-label` text with counts.
   - Check: manual checks 2, 3, 4 and 11. The drawer at ≤1130px still closes on shade click,
     Esc and resize.

8. **Settings as a full-window page with section pages.**
   - Files: `src/renderer/SettingsPage.tsx`, `src/renderer/AppSettings.tsx`,
     `src/renderer/SearchSettings.tsx`, `src/renderer/SearchesPage.tsx`,
     `src/renderer/App.tsx`, `src/renderer/jobs.css`.
   - Do:
     - `App` keeps `settingsSection` and `navigate(next, section?)`, and renders the rail-less
       `.settings-shell` for Settings.
     - `SettingsPage` renders the left panel (Back, title, the grouped section buttons, the
       unsaved dot) and the current section only. The form state stays in `SettingsPage`, and
       the Save bar shows on person sections only.
     - Export each section from `AppSettings.tsx` and drop the default export.
     - `SearchSettings` loses any wrapper heading the page now supplies, if it duplicates.
     - `SearchesPage` passes `'job-search'`.
     - Give the form `noValidate`, have `handleSave` check `isValidEmail` first (on failure,
       jump to Profile with the error), and turn the Run now hint into a link to
       Settings → AI.
     - Add the ≤820px stacked layout.
   - Check: manual check 6. The 0077 guard paths (back, person switch, rail/stage buttons via
     the hamburger drawer) each prompt exactly once.

9. **Docs.**
   - Files: `README.md`, `docs/decisions/0089-title-bar-and-settings-pages.md` (new),
     `docs/decisions/0077-refactor-settings-page.md`.
   - Do:
     - In the README, describe the title bar controls, the collapsible rail and full screen
       (F11). The "Settings → <section>" references now name pages, so they keep their wording.
       Any "rail → Settings" wording becomes "the ⚙ in the title bar".
     - Write the 0089 record: what was built, the bug's confirmed cause from step 1, the
       assumptions in place of the open questions, and the known gaps.
     - In 0077, add one line: "Layout superseded by 0089 (full-window page, one section per
       page); the dirty-tracking and guard decisions still hold."
   - Check: `npm test`, `npm run typecheck` and `npm run build` are clean. Then run the whole
     manual checklist once on the built app (`npm run app`).
