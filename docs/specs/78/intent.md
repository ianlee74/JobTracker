# Intent for #78: Add a light theme

Source: the `<!-- sdlc:intent -->` comment on ianlee74/JobTracker#78 (2026-12-16), plus the follow-up comment the same day that asked the owner three questions. The owner has not answered them, and the issue was set back to `stage:intent-ready`. So this rewrite builds on the proposed answers (1a, 2a, 3a). They are marked **(assumed)** here and in the spec.

Rewritten on 2026-12-18 because two things changed on `main` after the first spec:
- #76 (Midnight/Indigo redesign) is merged. `web/src/styles.css` `:root` is dark-only (`color-scheme: dark`, `--bg: #101d32`, `--primary: #2469d7`, …).
- #77 replaced the Settings modal (`SettingsDialog.jsx`) with a full page, `web/src/SettingsPage.jsx` (`docs/decisions/0077-refactor-settings-page.md`). The page has an explicit Save/Discard bar and tracks unsaved changes. It already has a placeholder comment where #78's Appearance section goes, between AI and Users.

## Summary

Add a light theme and a "match system" option next to the current dark theme. People choose between them (Match system, Light, Dark) on the Settings page.

## Type and rationale

Feature: a new user-facing appearance preference. The redesign made the UI dark-only, and the issue asks for light mode back as a choice, plus an option to follow the OS.

## Problem or goal

- People who prefer a light UI, or who want the app to follow the OS, have no option today.
- Goal: a Theme setting with Match system, Light and Dark. Match system follows `prefers-color-scheme` and updates live when the OS changes.
- The light palette covers the redesign's full variable set, including the `.shell` variables in `jobs.css` and the new `--recent` ("Just added" badge, #79).
- Hard-coded colours in `styles.css`, `jobs.css` and the status colours in `constants.js` become theme variables. The two leftover `@media (prefers-color-scheme: dark)` blocks (`.research-confidence`, `.ni-notice`) ignore a manual choice, so they follow the selected theme instead.

## Affected areas

- `web/src/styles.css`, `web/src/jobs.css`, `web/src/constants.js`, `web/src/JobTable.jsx` (status-colour fallback)
- `web/src/SettingsPage.jsx`: a new Appearance section, between AI and Users
- A new theme module and picker component
- `web/src/main.jsx`: start the theme listeners before React renders
- `web/index.html`: set the theme before the first paint, so the page never flashes the wrong theme
- Company marks and logos (`.company-mark`): check contrast on a light background
- `README.md`: a short paragraph on the setting

## Acceptance

- Settings shows a Theme choice: Match system, Light, Dark.
- The choice applies at once, survives a reload, and the page doesn't flash the wrong theme on load.
- Match system follows the OS and reacts to changes without a reload.
- In Light, every page is readable: jobs, companies, company, contacts, interviews, settings, dialogs and the sign-in screen. No dark-only hard-coded colours remain, and status colours and notices have enough contrast.
- Dark looks the same as the current redesign.

## Open questions and the answers assumed

1. Save per browser (localStorage) or per person on the server? **(assumed 1a)** Per browser in `localStorage`, like the saved filters and selected person in `App.jsx`. No server change. The choice applies at once and is not part of the Settings page's Save.
2. Default: System or Dark? **(assumed 2a)** Match system.
3. Settings only, or also a control in the rail for everyone? **(assumed 3a)** Settings only, as the issue says. The Settings page is admin only, so non-admin users always get the default (Match system).
4. A new light palette, or restore `main`'s old light variables? **Settled by the code:** the old light variables are gone, and they never covered the redesign's variables, so the light palette is new.
5. Wait for the redesign? **Settled:** it is merged (#76), so there is nothing to wait for.
