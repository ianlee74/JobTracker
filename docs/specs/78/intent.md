# Intent for #78: Add a light theme

Source: the `<!-- sdlc:intent -->` comment on ianlee74/JobTracker#78. Its open questions have no answers on the issue yet; the answers assumed here are marked **(proposed)** and are listed again in the spec as decisions for the owner to confirm.

## Summary

Add a light theme and a "match system" option alongside the current dark theme. All three (Light, Dark, System) can be chosen in Settings.

## Type and rationale

Feature. A new user-facing appearance preference. The Midnight/Indigo redesign (merged in #76, now on `main`) makes the UI dark-only: `web/src/styles.css` sets `:root { color-scheme: dark; --bg: #101d32; … }` with the variables `--primary`, `--heading`, fonts and so on. The issue asks for light mode back as a choice the user makes, plus an option to follow the OS.

## Problem or goal

- People who prefer a light UI, or want the app to follow the OS, have no option. The design is dark only.
- Goal: a theme setting with Light, Dark and System. System follows `prefers-color-scheme` and updates live when the OS setting changes. The setting is in Settings.
- The light palette covers the redesign's full variable set (including the `.shell` variables in `jobs.css`), not only the old seven variables.
- Hard-coded colours (about 61 in `styles.css`, 17 in `jobs.css`, 14 status colours in `constants.js`) become theme variables. The two leftover `@media (prefers-color-scheme: dark)` blocks (`.research-confidence`, `.ni-notice`) would ignore a manual choice, so they follow the selected theme instead.

## Affected areas

- `web/src/styles.css`, `web/src/jobs.css`, `web/src/constants.js`
- `web/src/SettingsDialog.jsx` (theme control), a new small theme module and picker component
- `web/src/main.jsx` (start the theme listener before React renders)
- `web/index.html` (set the theme before the page paints, so it never flashes the wrong one)
- `web/src/CompanyMark.jsx` / company logos (contrast check on a light background)

## Acceptance

- Settings shows a Theme choice: System, Light, Dark.
- The choice applies at once, survives a reload, and the page doesn't flash the wrong theme on load.
- System follows the OS and reacts to changes without a reload.
- In Light mode every page (jobs, companies, company, contacts, interviews, dialogs, sign-in screen) is readable; no dark-only hard-coded colours remain; status colours and notices have enough contrast.
- Dark mode looks the same as the current redesign.

## Open questions and the answers assumed

1. Save per browser (localStorage) or per person on the server? **(proposed)** Per browser in `localStorage`, like the saved filters and selected person. No server change.
2. Default: System or Dark? **(proposed)** System.
3. New light palette for the redesign, or restore `main`'s old light variables? **Settled by the code:** the old light variables no longer exist on `main` (they were already gone before #76, and the redesign added variables they never covered), so a new light palette is written for the redesign's variable set.
4. Wait until the uncommitted redesign is committed? **Settled:** it was merged as #76 and is the base of this branch.
5. (New, found while writing the spec) The Settings button is shown to admins only (`App.jsx`, `rail-foot`). **(proposed)** Keep the theme control in Settings as the issue asks; non-admin users get the default (System) until Settings is opened to them. See the spec's owner decisions.

Related: #77 turns the Settings modal into a full Settings page. The theme control is a self-contained component so it can move into whichever Settings surface lands first.
