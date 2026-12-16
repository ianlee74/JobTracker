---
issue: 78
type: Feature
risk: medium
files_touched:
  - web/index.html
  - web/src/main.jsx
  - web/src/theme.js
  - web/src/ThemePicker.jsx
  - web/src/SettingsDialog.jsx
  - web/src/styles.css
  - web/src/jobs.css
  - web/src/constants.js
  - web/src/JobTable.jsx
  - scripts/test-theme.mjs
  - package.json
  - README.md
---

# Spec for #78: Add a light theme

## Goal

Let people choose how JobTracker looks: **Match system**, **Light** or **Dark**. The choice is made in Settings, applies immediately, is remembered in the browser, never flashes the wrong theme on load, and (for Match system) follows the OS live. Dark stays exactly as the current Midnight/Indigo redesign.

## Decisions this spec assumes (owner to confirm)

The issue's open questions have no answers yet. The build follows these unless the owner says otherwise:

| # | Question | Assumed answer | Alternative |
|---|----------|----------------|-------------|
| D1 | Where is the choice saved? | Per browser, `localStorage` key `jobtracker.theme` (like `jobtracker.viewFilters` and `jobtracker.person`). No server change. | Per person on the server (`people` table column + `/api/settings` field). Follows a person across browsers, but the pre-paint script can't know it before the API answers, so a flash on first load is unavoidable. |
| D2 | Default when nothing is saved | `system` | `dark` (keeps today's look for everyone until they opt in). |
| D3 | Who can change it | Settings stays admin-only (`isAdmin` gate in `App.jsx`), so only admins see the picker; everyone else gets the default. | Also show a small theme control to every signed-in user (e.g. in the rail footer), since the choice is per browser and harmless. |

Settled from the code: the old light variables were already gone from `main` before #76, so the light palette is new and covers the redesign's full variable set. The redesign is merged (#76), so there is nothing to wait for.

## Scope

- A theme module (`web/src/theme.js`): read/save the preference, resolve `system` to `light`/`dark`, apply it to `<html>`, and follow OS changes.
- A pre-paint inline script in `web/index.html` that sets the theme before CSS and React load.
- A self-contained `ThemePicker.jsx` placed at the top of `SettingsDialog.jsx`, easy to move into the Settings page from #77.
- Two complete palettes in `styles.css`, keyed off `html[data-theme]`, plus `color-scheme` per theme so native controls, scrollbars and date pickers match.
- Every hard-coded colour in `styles.css` and `jobs.css` becomes a palette variable, and both `@media (prefers-color-scheme: dark)` blocks are removed.
- `STATUS_COLORS` in `constants.js` becomes CSS variable references so status dots, pills, selects and table text change with the theme.
- A Node test script for the theme logic, the "no stray colours" rule and light-theme contrast.
- README: one short paragraph on the theme setting.

## Non-goals

- No server, database or API change (under D1).
- No redesign of the dark theme; dark values stay identical to today's.
- No change to fonts, spacing or layout.
- No Settings page refactor (that is #77).
- No per-page or high-contrast themes.
- Generated documents, emails and company logo images are not themed.

## Behaviour

### Preference and resolution

- Stored value: `'system' | 'light' | 'dark'` under `localStorage['jobtracker.theme']`. Anything else, a missing key or unavailable storage counts as the default (`system`).
- Resolved theme: `light` or `dark`. For `system` it is `dark` when `matchMedia('(prefers-color-scheme: dark)').matches`, else `light`.
- Applied as `document.documentElement.dataset.theme = 'light' | 'dark'` (`<html data-theme="…">`). The stored preference is also mirrored as `data-theme-pref` for debugging; CSS uses only `data-theme`.

### On load (no flash)

- `web/index.html` gets a small classic `<script>` in `<head>`, before the module script and any stylesheet, which does the same read-and-resolve and sets `data-theme`. It follows the same fallback rule as `theme.js`: if reading storage throws, the preference is `system`; `system` resolves to `dark` only when `matchMedia` is missing. An unexpected error elsewhere leaves `data-theme` unset (renders Dark).
- The CSS treats a missing `data-theme` as dark (`:root` holds the dark palette; `:root[data-theme="light"]` overrides it), so even with scripts blocked the page renders as today.
- `theme.js` exports the storage key and values; a comment in both places says the inline script must stay in step with it (the inline script can't import modules).

### Changing the theme

- `ThemePicker` is a radio group: legend **Theme**, options **Match system**, **Light**, **Dark**, with the hint "Applies right away and is remembered in this browser."
- Picking an option saves it and applies it at once. It is not tied to the dialog's **Save settings** / **Cancel** buttons (those save the person's server-side settings); Cancel doesn't undo a theme change.
- While the preference is `system`, a `matchMedia` `change` listener re-applies the theme when the OS switches, with no reload. The listener is installed once at start-up (from `main.jsx` via `initTheme()`), not by the picker, so it works while Settings is closed.
- A `storage` event listener applies a change made in another tab of the same browser.

### Palettes

`styles.css` `:root` (dark, today's values) and `:root[data-theme="light"]` define the same variable set:

- Existing: `--bg`, `--card`, `--border`, `--text`, `--text-muted`, `--accent`, `--thead-bg`, `--primary`, `--heading`, plus `color-scheme`.
- Moved from `.shell` in `jobs.css` to the palettes: `--active-bg`, `--control-border`, `--selected`, `--highlight`.
- New workspace surfaces from `jobs.css`: `--rail-bg` (#0e1a2d), `--list-bg` (#112039), `--hover-bg` (#112443), `--nav-active-bg` (#174081), `--scrollbar` (#394b69), `--flash-text` (#9ae4ff), `--on-primary` (#f2f6ff), `--danger-soft` (#ff9ca6), `--favorite-rail` (#fbc055, jobs.css), `--favorite` (#f59e0b, styles.css).
- Shadows and overlays, one variable per distinct value: `--shadow-soft` (`rgba(0,0,0,0.12)`, menus/popovers in styles.css), `--shadow-menu` (`#0006`), `--shadow-panel` (`#0009` box-shadow), `--backdrop` (`rgba(0,0,0,0.45)`, modal backdrop), `--nav-shade` (`#0009`, mobile nav shade).
- New semantic colours from `styles.css`: `--success` (#16a34a), `--danger` (#dc2626), `--warn` (#d97706), `--caution-text` (#a16207, `styles.css:1408`), `--error-text`/`--error-bg`/`--error-border` (error banner: #991b1b / #fee2e2 / #fca5a5), `--badge-text`/`--badge-bg` (`.flag-badge`: #92400e on #fef3c7 in both dark and today's design, so Dark is unchanged), `--notice-text`/`--notice-bg` (`.research-confidence` and `.ni-notice`: dark = today's OS-dark pair #fbbf24 on #3a2f10, light = #92400e on #fef3c7), `--tint-faint`/`--tint-weak`/`--tint`/`--tint-strong`/`--tint-border` (the blue hover/selection washes now written as `rgba(37, 99, 235, 0.04 / 0.06 / 0.08 / 0.16 / 0.3)`), `--danger-tint` (`rgba(220, 38, 38, 0.08)`), `--code-bg`.
- Status colours: `--status-new`, `--status-interested`, … one per entry in `STATUS_COLORS`, plus `--status-unknown` (today's `#6b7280` fallback).

Dark values are copied exactly from the current hard-coded values, so Dark renders the same pixels as today. The one deliberate exception: `.research-confidence` and `.ni-notice`, whose colour today depends on the OS (the two `prefers-color-scheme` blocks), always use the OS-dark pair in Dark. That is what a dark-OS user sees now; a light-OS user on Dark sees them change from #92400e-on-#fef3c7 to #fbbf24-on-#3a2f10. `.markdown code`/`pre` (`rgba(127,127,127,0.15/0.12)`) become `--code-bg`/`--pre-bg` with the same value in both themes.

Starting light values (tuned during the build; the contrast test is the gate):

| Variable | Light |
|---|---|
| `--bg` | `#f4f7fb` |
| `--card` | `#ffffff` |
| `--border` | `#d5deea` |
| `--text` | `#1f2a3d` |
| `--text-muted` | `#52627a` |
| `--accent` | `#1f63c7` |
| `--thead-bg` | `#eef3f9` |
| `--primary` | `#2469d7` |
| `--heading` | `#0f1c33` |
| `--rail-bg` / `--list-bg` | `#eaf0f7` / `#f8fafd` |
| `--hover-bg` / `--active-bg` / `--nav-active-bg` / `--selected` | `#e7eef8` / `#dce8fb` / `#d2e2fa` / `#c9dcfb` |
| `--control-border` / `--highlight` | `#b8c6d9` / `#1f7ae0` |
| status colours | darker versions of the dark ones (e.g. Applied `#1d63d8`, Interviewing `#0e7490`, Offer `#047857`, Rejected `#be185d`, No Response `#b45309`) |

### Status colours in JavaScript

`STATUS_COLORS` values become strings like `'var(--status-applied)'`. Every current use passes them straight into inline `style` (`background`, `color`, `borderColor`) in `App.jsx`, `JobBrowser.jsx`, `JobTable.jsx`, `CompanyPage.jsx` and `InterviewsPage.jsx`, where `var()` works, so those files don't change. `JobTable.jsx`'s fallback `'#6b7280'` becomes `'var(--status-unknown)'`. No code concatenates or parses these colours (checked); the test guards this.

### Things that stay hard-coded on purpose

- `.company-mark.has-image { background: #fff; }`: logos are drawn on white in both themes. In Light, add a `1px solid var(--border)` edge so a white logo tile doesn't vanish on the white card.
- `ContactsPage.jsx` `ctx.fillStyle = '#fff'`: the canvas background of a cropped contact photo, not UI chrome.
- `var(--x, #fallback)` fallbacks in the sign-in/users styles: remove the fallbacks, since the variables always exist now.

These are an explicit allow-list in the test.

## Edge cases

- `localStorage` blocked or throwing (privacy mode): no crash; the theme falls back to `system` and the picker still switches for the session.
- Garbage stored value (`"blue"`): treated as `system`; the picker shows Match system.
- `matchMedia` missing (very old browser): `system` resolves to `dark`.
- OS changes while the preference is `light` or `dark`: nothing happens.
- Sign-in screen (`AuthGate`) before login: themed by the pre-paint script, since it reads only `localStorage`.
- Open modals, menus and the mobile nav shade when the theme flips: they use variables, so they repaint in place.
- Native `<select>` dropdowns, date inputs and scrollbars follow `color-scheme`.
- Printing: not changed.

## Tests that prove it

Automated (`scripts/test-theme.mjs`, run by `npm test` after `test-auth.mjs`; plain Node, no new dependencies):

1. `resolveTheme`: `system` + dark OS → `dark`; `system` + light OS → `light`; `light`/`dark` ignore the OS; invalid or missing values → the `system` result.
2. `readPreference` with a fake storage: returns the stored value when valid, `system` when missing, invalid, or when the storage throws.
3. The inline script in `web/index.html` uses the same storage key and the same value set as `theme.js` (read both files and compare).
4. No stray colours: after removing the two palette blocks, `styles.css` and `jobs.css` contain no hex, `rgb()`/`rgba()` or named colours (`white`, `black`, `red`, …) outside the allow-list, and no `prefers-color-scheme`. The keywords `transparent`, `currentColor`, `inherit`, `initial`, `unset` and `none` are allowed.
5. Both palettes define exactly the same set of variables, and every `var(--status-…)` used in `constants.js` is defined in both.
6. Every `STATUS_COLORS` value is a `var(--…)` string.
7. Light contrast (WCAG formula in the script): `--text` and `--text-muted` on `--bg` and `--card` ≥ 4.5:1; `--heading` on `--bg` ≥ 4.5:1; each status colour on `--card` ≥ 4.5:1 (they're used as text in the company and interviews tables); `--notice-text` on `--notice-bg`, `--badge-text` on `--badge-bg`, `--caution-text`, `--danger`, `--success` and `--warn` on `--card`, `--error-text` on `--error-bg`, and `--on-primary` on `--primary` ≥ 4.5:1.
8. Dark unchanged: the dark palette's values equal a recorded copy of today's colours (the list in this spec), so a refactor can't drift them silently.

Manual (on `npm run dev`, recorded in the PR):

- Pick each option in Settings; the page changes at once; reload keeps it with no flash (also with DevTools throttling to Slow 3G).
- With Match system, switch Windows between light and dark mode; the open app follows within a second.
- Change the theme in one tab; a second tab follows.
- In Light, walk through Jobs (list, detail, menus, status select, filters), Companies, a Company page (research confidence, notices, jobs table), Contacts (photo picker), Interviews, Add job, Generate, Settings, Users and the sign-in screen; nothing unreadable or dark-only.
- In Dark, compare the same screens with `main` side by side; no visible difference.
- Company logos and initials marks are visible on the light card.

## Risks

- **Visual regressions (medium).** About 90 colours move into variables across the whole app; a missed one shows as a dark patch in Light or a changed shade in Dark. Mitigated by tests 4, 5 and 8 and the manual walk-through.
- **Light palette quality.** The starting values are expected to pass contrast (test 7 is the gate, values get tuned until it passes); the overall look is reviewed by the owner on the PR, not up front.
- **Overlap with #77.** Both touch `SettingsDialog.jsx`. The picker is a separate component placed with one line, so whichever lands second has a trivial merge.
- **Inline script drift.** The pre-paint script duplicates a few lines of `theme.js`; test 3 catches a key or value mismatch.
- **Admin-only Settings (D3).** Non-admins can't change the theme under the assumed answer.
