---
issue: 78
type: Feature
risk: medium
files_touched:
  - web/index.html
  - web/src/main.jsx
  - web/src/theme.js
  - web/src/ThemePicker.jsx
  - web/src/SettingsPage.jsx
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

Let people choose how JobTracker looks: **Match system**, **Light** or **Dark**. The choice is made in a new **Appearance** section of the Settings page. It applies at once and is remembered in the browser. The page never flashes the wrong theme on load, and Match system follows the OS live. Dark stays exactly as the current Midnight/Indigo redesign.

## Assumptions (owner's proposed defaults, not yet confirmed)

The 2026-12-16 questions on the issue have no answer. The issue went back to `stage:intent-ready`, so the build uses the proposed defaults:

| # | Question | Assumed | Alternative (not built) |
|---|----------|---------|-------------|
| 1a | Where is the choice saved? | Per browser, `localStorage['jobtracker.theme']`, next to `jobtracker.viewFilters` and `jobtracker.person` in `App.jsx`. No server change. | Per person on the server (new column plus an `/api/settings` field). It follows the person across browsers, but the first load can flash, and it would join the page's Save payload. |
| 2a | Default when nothing is saved | `system` | `dark` |
| 3a | Who can change it | Only from the Settings page, which is admin only (`isAdmin` gate on the rail button and on the `settings` view in `App.jsx`). Non-admin users always get the default, Match system. | A small theme control in the rail for every signed-in user. |

If the owner picks 2b or 3b later, that is a one-line change (`DEFAULT_THEME`) or a separate small change that reuses `ThemePicker`.

## Scope

- A theme module, `web/src/theme.js`. It reads and saves the preference, resolves `system` to `light` or `dark`, applies the result to `<html>`, follows OS changes and changes made in other tabs, and lets the picker subscribe.
- A pre-paint inline script in `web/index.html` that sets the theme before CSS and React load.
- `web/src/ThemePicker.jsx`, rendered as an **Appearance** section in `SettingsPage.jsx` where the `#78` placeholder comment is now (between AI and Users). It replaces the comment.
- Two complete palettes keyed off `html[data-theme]`: `:root` (dark, today's values) and `:root[data-theme="light"]`. Each sets its own `color-scheme`, so native controls, scrollbars and date pickers match.
- Every hard-coded colour in `styles.css` and `jobs.css` becomes a palette variable, apart from a short allow-list. Both `@media (prefers-color-scheme: dark)` blocks are removed.
- `STATUS_COLORS` in `constants.js` becomes CSS variable references, so status dots, pills, selects and table text change with the theme.
- A Node test script covering the theme logic, the "no stray colours" rule, matching palettes, unchanged Dark values and light-theme contrast.
- README: a short paragraph on the setting.

## Non-goals

- No server, database or API change (1a).
- No change to the Settings page's Save payload, `valuesFrom`, dirty tracking, `beforeunload` or `confirmLeaveSettings()`.
- No redesign of Dark. Its values stay identical to today's.
- No change to fonts, spacing or layout.
- No rail theme control (3a). The Settings page stays admin only.
- No high-contrast or per-page themes. Generated documents, emails and logo images are not themed.

## Behaviour

### Preference and resolution

- The stored value is `'system' | 'light' | 'dark'` under `localStorage['jobtracker.theme']`. Anything else counts as the default (`system`): a missing key, an unknown value, or storage that throws.
- The resolved theme is `light` or `dark`. For `system` it is `dark` when `matchMedia('(prefers-color-scheme: dark)').matches`, otherwise `light`. If `matchMedia` is missing, it is `dark`.
- It is applied as `document.documentElement.dataset.theme = 'light' | 'dark'`. CSS reads only `data-theme`.

### On load (no flash)

- `web/index.html` gets a small classic `<script>` at the top of `<head>`, before the module script. It does the same read-and-resolve and sets `data-theme`, wrapped in `try`. A storage error means `system`; any other error leaves `data-theme` unset.
- CSS treats a missing `data-theme` as dark: `:root` holds the dark palette and `:root[data-theme="light"]` overrides it. With scripts blocked, the page renders as today.
- The inline script can't import modules. `theme.js` exports the key and values, and a comment in both places says they must stay in step. Test 3 checks this.
- `main.jsx` calls `initTheme()` before `createRoot`. It applies the theme again and installs the OS `change` listener and the `storage` listener once, so they work on every view, not only while Settings is open.

### Choosing the theme on the Settings page

- `ThemePicker` is a radio group in its own `settings-section`, with heading **Appearance**, legend **Theme** and options **Match system**, **Light**, **Dark**. The hint says the choice is per browser. See `design.md` for the labels and states.
- Picking an option saves it and applies it at once, with no Save needed.
- **Kept out of the page's form state.** The picker keeps its own state through `theme.js` and is not in `current`, `baseline`, `valuesFrom`, the `saveSettings` payload or the `dirty` check. So:
  - Changing the theme never shows **Unsaved changes**, never enables **Save settings** / **Discard changes**, and never triggers the leave-page or `beforeunload` prompt.
  - **Discard changes** doesn't undo a theme change, and **Save settings** doesn't send it.
- The section sits inside `<form className="settings-form-page">` so it appears in place between AI and Users. Its inputs are `type="radio"` with no `name` collision with other fields, and it contains no submit buttons. Pressing Enter on a radio may submit the form implicitly, but `handleSave` returns early when not dirty, so nothing happens.
- The page remounts on `key={personId}` and shows "These settings apply only to the selected person". The picker reads the current preference from `theme.js` on mount, so switching person doesn't change or reset the theme. The hint makes clear the theme is not per person.
- The rest of the form only renders after the person's settings load. The Appearance section doesn't depend on the API, so it also renders in the page's other states:
  - **No person** ("Add a person first…"): shown below that message.
  - **Loading** / **load error**: shown below the "Loading…" text or the error banner.
  - **Loaded**: shown between AI and Users, as the placeholder says.

  Implement this by rendering the same `<ThemePicker />` element in each branch. Don't move it out of the form when loaded.
- **Styling.** The picker uses the existing `.settings-section` card, `h2`, `.settings-row`, `.settings-label` and `.settings-hint` classes from `jobs.css`. Its own styles go in `jobs.css` next to the settings rules, using variables only. `.settings-field input { width: 100%; padding; border; background }` would hit the radios, so the picker's options are not wrapped in `.settings-field`. Its rules (`.theme-picker input[type=radio]`) also reset width, padding, border and background explicitly.
- While the preference is `system`, the OS listener applies changes at once, with no reload. A change in another tab of the same browser (`storage` event) is applied too, and the picker updates through its subscription.

### Palettes

Both blocks define the same variable set.

- **Existing on `:root`:** `--bg`, `--card`, `--border`, `--text`, `--text-muted`, `--accent`, `--thead-bg`, `--primary`, `--heading`, `--recent`, plus `color-scheme`. Fonts and `--body-weight` stay on `:root` only and are not themed.
- **Moved from `.shell` (jobs.css) to the palettes:** `--active-bg` (#1a3968), `--control-border` (#425975), `--selected` (#062761) and `--highlight` (#53c4ff). `--line` and `--gutter` stay on `.shell`.
- **Workspace surfaces from `jobs.css`:** `--rail-bg` (#0e1a2d), `--list-bg` (#112039), `--hover-bg` (#112443), `--nav-active-bg` (#174081), `--scrollbar` (#394b69), `--flash-text` (#9ae4ff), `--heading-btn-text` (#f2f6ff, `.jobs-heading button`), `--danger-soft` (#ff9ca6, `.job-menu button`), `--favorite-rail` (#fbc055).
- **Text on filled colours:** `--on-primary` (`white`) for `.primary-btn`/`.add-job-btn`, `.view-switch button.active` and `.posting-cta:hover`. `--on-recent` (#10223a) for `.just-added`, in both styles.css and jobs.css. `#f2f6ff` and `white` stay separate variables, so Dark doesn't change.
- **Shadows and overlays:** `--shadow-soft` (`rgba(0,0,0,0.12)`, menus and popovers in styles.css), `--shadow-menu` (`#0006`), `--shadow-panel` (`#0009` box-shadow), `--backdrop` (`rgba(0,0,0,0.45)`) and `--nav-shade` (`#0009`).
- **Semantic colours from `styles.css`:**
  - Status text: `--success` (#16a34a), `--danger` (#dc2626), `--warn` (#d97706, `.settings-warn`), `--caution-text` (#a16207), `--favorite` (#f59e0b).
  - Error banner: `--error-text` / `--error-bg` / `--error-border` (#991b1b / #fee2e2 / #fca5a5).
  - `.flag-badge`: `--badge-text` / `--badge-bg` (#92400e on #fef3c7, the same in both themes).
  - `.research-confidence` and `.ni-notice`: `--notice-text` / `--notice-bg`. Dark is #fbbf24 on #3a2f10; Light is #92400e on #fef3c7.
  - Blue washes: `--tint-faint`, `--tint-weak`, `--tint`, `--tint-strong` and `--tint-border` (`rgba(37, 99, 235, 0.04 / 0.06 / 0.08 / 0.16 / 0.3)`). `--danger-tint` is `rgba(220, 38, 38, 0.08)`.
  - Code: `--code-bg` / `--pre-bg` (`rgba(127,127,127,0.15 / 0.12)`, the same in both themes).
- **Status colours:** one `--status-…` per `STATUS_COLORS` entry (for example `--status-new`, `--status-not-interested`, `--status-no-longer-available`), plus `--status-unknown` (#6b7280, today's fallback in `JobTable.jsx`).

Dark values are copied exactly from today's hard-coded values, so Dark renders the same pixels. There is one deliberate exception. `.research-confidence` and `.ni-notice` currently take their colours from the OS (the `prefers-color-scheme` blocks). In Dark they always use the OS-dark pair, which is what a dark-OS user sees today.

Starting light values (tuned during the build; test 7 is the gate):

| Variable | Light |
|---|---|
| `--bg` / `--card` | `#f4f7fb` / `#ffffff` |
| `--border` / `--thead-bg` | `#d5deea` / `#eef3f9` |
| `--text` / `--text-muted` / `--heading` | `#1f2a3d` / `#52627a` / `#0f1c33` |
| `--accent` / `--primary` | `#1f63c7` / `#2469d7` |
| `--rail-bg` / `--list-bg` | `#eaf0f7` / `#f8fafd` |
| `--hover-bg` / `--active-bg` / `--nav-active-bg` / `--selected` | `#e7eef8` / `#dce8fb` / `#d2e2fa` / `#c9dcfb` |
| `--control-border` / `--highlight` / `--scrollbar` | `#b8c6d9` / `#1f7ae0` / `#b8c6d9` |
| `--recent` / `--on-recent` | `#ffd166` / `#10223a` (unchanged; already readable on light) |
| `--flash-text` / `--heading-btn-text` / `--danger-soft` / `--favorite-rail` | `#0b6aa8` / `#0f1c33` / `#b4232f` / `#b7791f` |
| `--notice-text` / `--notice-bg` | `#92400e` / `#fef3c7` |
| shadows / overlays | lighter alpha (e.g. `rgba(15,28,51,0.12)`), backdrop `rgba(15,28,51,0.35)` |
| status colours | darker versions of the dark ones, e.g. Applied `#1d63d8`, Interviewing `#0e7490`, Offer `#047857`, Rejected `#be185d`, No Response `#b45309` |

### Status colours in JavaScript

`STATUS_COLORS` values become strings like `'var(--status-applied)'`. Every current use passes them straight into an inline `style` (`background`, `color`, `borderColor`), where `var()` works:
- `App.jsx`: multi-select dots
- `JobBrowser.jsx`: the stage dot
- `JobTable.jsx`: the status select
- `CompanyPage.jsx`: the jobs table text, with an `|| 'inherit'` fallback
- `InterviewsPage.jsx`: the status pill

So those files don't change, except `JobTable.jsx`, whose `'#6b7280'` fallback becomes `'var(--status-unknown)'`. No code concatenates, parses or alpha-blends these values; test 6 guards this.

### Kept hard-coded on purpose (the test's allow-list)

- `.company-mark { color: white; background: linear-gradient(hsl(…), hsl(…)) }`: initials on a saturated, generated gradient. It reads on both themes, so it stays.
- `.company-mark.has-image { background: #fff }`: logos are drawn on white in both themes. In Light, the rule `:root[data-theme="light"] .company-mark.has-image` adds `box-shadow: inset 0 0 0 1px var(--border)`, so a white tile doesn't disappear on a white card. Using an inset shadow keeps the size from changing.
- `var(--x, #fallback)` fallbacks in the sign-in and users styles: remove the fallbacks, since the variables always exist now. They are not allow-listed.
- `ContactsPage.jsx` `ctx.fillStyle = '#fff'` (a canvas background, not CSS) is out of the test's scope.

## Edge cases

- `localStorage` blocked or throwing: no crash. The theme falls back to `system`, and the picker still switches for the visit.
- An invalid stored value (`"blue"`) counts as `system`, and the picker shows Match system.
- `matchMedia` is missing: `system` resolves to `dark`.
- The OS changes while the preference is `light` or `dark`: nothing happens.
- Non-admin users: never see the picker and always get Match system (3a). If an admin set a theme in a shared browser before, a non-admin in that browser gets it too (it's per browser).
- Settings has unsaved edits and the theme changes: the edits and **Unsaved changes** stay as they were, and the theme still applies.
- Switching person on the Settings page (remount): the theme is unchanged.
- Sign-in screen (`AuthGate`) before login: themed by the pre-paint script, which reads only `localStorage`.
- Open modals, menus and the mobile nav shade when the theme flips: they use variables, so they repaint in place.
- Native `<select>` dropdowns, `.shell option`, date inputs and scrollbars follow `color-scheme`.
- Printing: no change.

## Tests that prove it

Automated: `scripts/test-theme.mjs`, plain Node with no new dependencies. Append it to `npm test`: `node scripts/test-auth.mjs && node scripts/test-dates.mjs && node scripts/test-theme.mjs`.

1. `resolveTheme`: `system` with a dark OS gives `dark`; `system` with a light OS gives `light`; `light` and `dark` ignore the OS; invalid or missing values give the `system` result; no `matchMedia` gives `dark`.
2. `readPreference` with a fake storage returns the stored value when it is valid. It returns `system` when the value is missing or invalid, or when the storage throws.
3. The inline script in `web/index.html` uses the same storage key and the same three values as `theme.js` (read both files and compare).
4. No stray colours. After removing the two palette blocks, `styles.css` and `jobs.css` contain no hex, `rgb()`/`rgba()`/`hsl()` or named colours outside the allow-list, no `var(--…, fallback)` with a colour fallback, and no `prefers-color-scheme`. `transparent`, `currentColor`, `inherit`, `initial`, `unset` and `none` are allowed.
5. Both palettes define exactly the same variables, and every `var(--status-…)` used in `constants.js` is defined in both. No `.shell` rule redefines a palette variable.
6. Every `STATUS_COLORS` value is a `var(--…)` string, and the `JobTable.jsx` fallback is `var(--status-unknown)`.
7. Light contrast, using the WCAG formula in the script. Each pair must reach at least 4.5:1:
   - `--text` and `--text-muted` on `--bg`, `--card` and `--list-bg`
   - `--heading` on `--bg`
   - every status colour on `--card`
   - `--notice-text` on `--notice-bg`, `--badge-text` on `--badge-bg`, `--error-text` on `--error-bg`
   - `--caution-text`, `--danger`, `--success`, `--warn` and `--danger-soft` on `--card`
   - `--on-primary` on `--primary`, `--on-recent` on `--recent`
   - `--heading-btn-text` on `--bg`, `--flash-text` on `--bg`
8. Dark is unchanged. The dark palette's values equal a copy of today's colours recorded in the test (the values listed above), so a refactor can't silently change them.

Manual checks (on `npm run dev`, results recorded in the PR):

- On Settings → Appearance, pick each option. The page changes at once, **Unsaved changes** doesn't appear, and **Save settings** stays disabled. A reload keeps the choice with no flash, also with DevTools throttled to Slow 3G.
- Edit a profile field, then change the theme. **Unsaved changes** stays. **Discard changes** reverts the field but not the theme.
- The Appearance section appears with no person, while loading and after a load error.
- With Match system, switch Windows between light and dark. The open app follows within a second, including on the Jobs view.
- Change the theme in one tab, and a second tab follows.
- In Light, walk through every page and check that nothing is unreadable or dark-only:
  - Jobs: list, detail, menus, the status select, filters, the "Just added" badge
  - Companies, and a Company page: research confidence, notices, the jobs table
  - Contacts, including the photo picker
  - Interviews
  - Add job, Generate, Settings, Users
  - the sign-in screen
- In Dark, compare the same screens with `main` side by side. There should be no visible difference.
- Company logos and initials marks are visible on light cards.

## Risks

- **Visual regressions (medium).** About 90 colours move into variables across the app. A missed one shows up as a dark patch in Light or a changed shade in Dark. Tests 4, 5 and 8 and the manual walk-through guard against this.
- **The default changes for everyone on deploy (2a and 3a).** With Match system as the default, every user whose OS is light switches to Light the first time they load the new build. That includes non-admin users, who have no way to change it. If that's unwanted, the owner can pick 2b (default Dark), a one-line change.
- **The light palette's look.** Contrast is enforced by test 7. The overall look is reviewed by the owner on the PR, not up front.
- **The inline script can drift.** It duplicates a few lines of `theme.js`; test 3 catches a key or value mismatch.
- **Settings form coupling.** The picker sits inside the Save form but must stay out of its state. The manual checks above, and a code review of `SettingsPage.jsx` that `current`/`baseline` are untouched, cover this.
