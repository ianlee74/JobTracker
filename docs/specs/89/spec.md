---
issue: 89
type: Feature
risk: medium
files_touched:
  - src/renderer/TitleBar.tsx
  - src/renderer/titlebar.css
  - src/renderer/main.tsx
  - src/renderer/ErrorBoundary.tsx
  - src/renderer/chrome.ts
  - src/renderer/App.tsx
  - src/renderer/SettingsPage.tsx
  - src/renderer/AppSettings.tsx
  - src/renderer/SearchSettings.tsx
  - src/renderer/SearchesPage.tsx
  - src/renderer/JobBrowser.tsx
  - src/renderer/constants.ts
  - src/renderer/Icon.tsx
  - src/renderer/jobs.css
  - src/renderer/styles.css
  - src/renderer/desktop.ts
  - src/preload/index.ts
  - src/main/index.ts
  - src/main/window-rules.ts
  - test/ui-chrome.test.ts
  - README.md
  - docs/decisions/0077-refactor-settings-page.md
  - docs/decisions/0089-title-bar-and-settings-pages.md
---

# Spec — #89 UI Changes

## Goal
1. The page-drawn title bar becomes the app's chrome. It holds a hamburger, a rail-collapse
   toggle, the person selector, a settings gear and a full-screen toggle, next to the existing
   minimize, maximize and close buttons. The rail loses its Settings button and person selector.
2. Settings becomes a full-window page with a back button, a section list on the left and one
   section per page.
3. The "Job #123" row in the job ⋯ menu stops blanking the window. More generally, no render
   error, bad navigation or renderer crash can leave the user with a blank window and no way out.
   This includes full screen.

Assumptions for the unanswered open questions are listed in `intent.md`.

## Scope
- `TitleBar.tsx`/`titlebar.css`: the new controls, a portal slot for the controls that `App`
  owns, and full-screen behaviour.
- A full-screen window op across main, preload and the renderer bridge.
- `App.tsx`: the rail states (shown, icons only, hidden, and the drawer on narrow windows).
  Settings and the person selector move out of the rail. The `.mobile-bar` is removed. A
  full-window Settings layout with a current-section state.
- `SettingsPage.tsx`, `AppSettings.tsx`, `SearchSettings.tsx`: split into section pages.
- `ErrorBoundary.tsx` around `<App />` in `main.tsx`.
- `src/main/index.ts`: a full-screen op, tighter `will-navigate` and window-open rules, recovery
  on `render-process-gone`/`did-fail-load`, and a Leave/Stay dialog on `will-prevent-unload`.
- The job ⋯ menu: "Job #123" becomes a copy button. `jobHref` gives scheme-less posting URLs
  `https://`.
- Pure helpers in a new `src/renderer/chrome.ts` (rail state, Settings sections) and a new
  `src/main/window-rules.ts` (navigation and window-open rules), with unit tests.
- New icons in `Icon.tsx`: `copy`, `fullscreen`, `fullscreen-exit`, `rail-collapse`,
  `rail-expand`. `back`, `menu` and `settings` exist already.
- The README and a decision record.

## Non-goals
- Copying the look of "Dr. Skilz" pixel for pixel. No screenshots exist, so the current dark
  title bar palette stays. A restyle can follow as CSS-only work.
- No custom app menu in the hamburger: it controls the rail only (see `intent.md`).
- No router or URL for Settings sections. Reloading lands on Jobs, as today (0077).
- No persistence of full screen across restarts.
- No change to what any setting does, how it's saved, or its hints and validation.
- No styled modal for the unsaved-changes prompt: it stays `window.confirm` (0077).
- The email preview window keeps its OS frame and is untouched.
- macOS keeps its native traffic-light buttons. No custom minimize/maximize/close there.

## Behaviour

### 1. Title bar (`TitleBar.tsx`)
Layout, left to right (labels and states are in `design.md`):
`[☰ hamburger] [⇤ collapse rail] [hound] JobTracker  ……drag……  [Update] [person ▾] [⚙] [⛶ full screen] [– □ ✕]`

- **Ownership:** `TitleBar` stays in `main.tsx`, outside `App` and outside the error boundary.
  It renders the logo, name, Update button, full-screen toggle and window buttons itself. It
  also renders two empty slots, `<div id="tb-slot-start">` (after the window's left padding,
  before the logo) and `<div id="tb-slot-end">` (before the full-screen toggle). `App` renders
  the hamburger and collapse toggle into the start slot, and the person selector and gear into
  the end slot, with `createPortal`. `App` finds the slots with `document.getElementById` in a
  `useLayoutEffect` after mount. If `App` crashes, its portal content goes, but the window
  buttons and the full-screen toggle stay.
- **No desktop bridge** (plain browser, as in dev or tests): `TitleBar` still renders, with the
  slots, but without the window buttons or the full-screen toggle. It no longer returns null.
  The app controls always have a home this way.
- **macOS:** the 80px left padding for the traffic lights stays. The slots and the full-screen
  toggle render as on Windows. The min/max/close buttons stay hidden, as today.
- **Child app window** (`?editJob=`, `window.opener` set): `App` portals nothing into the slots.
  The title bar shows the logo, the name, the full-screen toggle and the window buttons.
- **Interactive controls** sit in `-webkit-app-region: no-drag` wrappers. Double-click to
  maximize still only fires on the bare bar (`e.target === e.currentTarget`) and the `.tb-grow`
  spacer, never on a control.
- **Hamburger** (`aria-label="Show navigation"`/`"Hide navigation"`, `aria-expanded`):
  - At window width ≤1130px it opens and closes the rail drawer (today's `menuOpen`, the shade
    and Esc to close all keep working).
  - At >1130px it toggles the rail between hidden and its last visible state (shown or icons
    only).
  - It is hidden on the Settings page, which has no rail.
- **Collapse toggle** (`aria-label="Collapse navigation"`/`"Expand navigation"`,
  `aria-pressed`): switches the rail between shown and icons only. It shows only at >1130px,
  when the rail isn't hidden and Settings isn't open.
- **Person selector:** the same `<select className="person-select">` as today, moved, with the
  initials badge, the `＋ Add person…` option and the `title`. It goes through
  `handleSelectPerson`, so the unsaved-Settings guard still runs first. It shows when
  `people.length > 0`.
- **Gear** (`aria-label="Settings"`, `title="Settings"`, `aria-pressed` while Settings is open):
  calls `navigate('settings')`. While Settings is open it does nothing (it is not a toggle). The
  back button leaves Settings.
- **Full-screen toggle** (`aria-label`/`title` "Full screen" or "Exit full screen"): calls
  `desktop.window('fullscreen')`, which returns the new state.
- **In full screen** the title bar stays visible (today it returns null). The minimize and
  maximize buttons hide, Close stays, and the toggle shows its "Exit full screen" icon.
  Double-clicking the bar does nothing in full screen.

### 2. Window ops (`src/main/index.ts`, `src/preload/index.ts`, `src/renderer/desktop.ts`)
- The op union becomes `'minimize' | 'maximize' | 'fullscreen' | 'close' | 'state'` in all three
  places. Main handles `fullscreen` with `w.setFullScreen(!w.isFullScreen())`. The existing
  `enter-full-screen`/`leave-full-screen` listeners already broadcast `window.state`.
- **F11** toggles full screen even when the page is broken, because main handles it. First check
  whether Electron's default application menu already binds F11 (`togglefullscreen`) for this
  window. If it does, keep that binding and add nothing. If it doesn't, add a
  `webContents.on('before-input-event')` handler for F11 (keyDown, no modifiers) that calls
  `setFullScreen(!isFullScreen())` and `preventDefault()`s. Either way, one key press toggles
  exactly once. Esc is **not** bound to leave full screen, because it already closes menus,
  drawers and dialogs. The visible way out is the title bar's toggle.

### 3. Rail (`App.tsx`, `jobs.css`)
- The state is `railMode: 'full' | 'icons'` plus `railHidden: boolean`. It is stored in
  `localStorage` under `jt.railMode` and `jt.railHidden`, and read with the
  `parseRailMode`/`parseRailHidden` helpers from `chrome.ts`, which fall back to
  `'full'`/`false` on missing or unknown values.
- `.rail-foot` (Settings button and person `.profile`) is removed.
- `.brand` is removed from the rail when the title bar is present (it always is now), because the
  title bar already shows the hound and the name.
- `.mobile-bar` is removed: the title bar's hamburger replaces it. The ≤1130px drawer CSS stays,
  minus the grid row the bar used.
- **Icons only (`.rail.icons`, >1130px only):** the rail is 60px wide.
  - Each nav and stage button shows only its icon, centered. Its `title` is the label, plus the
    count for stages: "Applied (12)", "All jobs (48)".
  - Counts and the "Stages" heading are visually hidden. The `aria-label` keeps label and count,
    so screen readers still get both.
  - "More stages" shows only its `more` icon (title "More stages"). Opened, it lists the extra
    stages as icons.
  - `aria-current`/`aria-pressed` highlighting is unchanged.
- **Hidden (`railHidden`, >1130px):** the rail isn't rendered and the grid's first column
  collapses. `main` fills the width.
- At ≤1130px `railMode` and `railHidden` are ignored. The rail is the drawer and always shows
  full labels.

### 4. Settings as a full-window page
- When `view === 'settings'`, `App` renders the rail-less `.settings-shell` in place of
  `.app.shell`'s rail and `main`. The title bar remains, with the person selector and gear.
- **Left panel** (`nav.settings-nav`, `aria-label="Settings sections"`, 240px wide):
  - At the top, "← Back" (`aria-label="Back"`), which calls `onBack` → `navigate('jobs')`
    (guarded, as today).
  - The heading "Settings", then "for <person>" when a person is selected.
  - Two groups of section buttons, each with `aria-current="page"` on the current one:
    - **Person** (only when a person is selected): **Profile**, **Job search**,
      **Resume & documents**.
    - **App**: **AI**, **MCP connections**, **Skills**, **Data**, **App**.
  - The names match the existing headings and the README's "Settings → …" references.
- **Right panel:** the current section alone, with its existing `<h2>` as the page heading, then
  "These settings apply only to the selected person; every person has their own." on person
  sections.
- **Section ids and order** come from `SETTINGS_SECTIONS` in `chrome.ts`: `profile`,
  `job-search`, `resume`, `ai`, `mcp`, `skills`, `data`, `app`, each with a `label` and a
  `group: 'person' | 'app'`. `defaultSettingsSection(hasPerson)` returns `'profile'` when there
  is a person, otherwise `'ai'`.
- **Opening:** `navigate('settings', section?)`. `App` keeps `settingsSection` state. The gear
  opens the default section. `SearchesPage`'s "Settings → Job search" link opens `'job-search'`
  through a new `onOpenSettings(section)` argument.
- **Edits across sections:** the three person sections share the one form, baseline and Save
  that `SettingsPage` has today. The form state stays in `SettingsPage` and survives switching
  sections. Switching sections never prompts. The Save/Discard bar ("Unsaved changes",
  **Save settings**, **Discard changes**) shows on person sections only. It saves all three
  person sections together, as today. A person section with unsaved edits shows a dot after its
  name in the left panel (`aria-label` "<name>, unsaved changes"). If the user switches to an
  app section while edits are unsaved, the edits stay. The guard on leaving Settings
  (`confirmLeaveSettings`) still catches them.
- **One section mounted at a time.** Only the current section is rendered, so the other
  sections unmount. The person form's values live in `SettingsPage` and survive that.
  Component-local state does not, and losing it is accepted:
  - a half-typed API key in `ProviderRow` (`keyText`, which saves with its own button);
  - `SearchSettings`' "Fill fields from text…" dialog and its Run now message.
- **Save and validation:** `handleSave` has no client checks today beyond the browser's
  `type="email"` check, and that check can't see an unmounted field. So the `<form>` gets
  `noValidate`, and `handleSave` first runs `isValidEmail(email)` from `chrome.ts` (empty is
  valid, otherwise the `x@y.z` shape). If the check fails, Save switches to **Profile**, shows
  the error banner "Enter a valid email address, or leave it blank." and focuses the Email
  field. Nothing is saved.
- **Run now hint:** `SearchSettings`' "No AI provider is ready. Set one up under AI below."
  becomes "No AI provider is ready. Set one up in Settings → AI." The words "Settings → AI" are
  a link button that opens the `ai` section (a new `onOpenSection` prop).
- **App sections** (`McpSection`, `AiSection`, `DataSection`, `SkillsSection`, `AppSection`) are
  exported individually from `AppSettings.tsx` and save themselves, as today. The default
  `AppSettings` export and its "App settings" title go away.
- **No person:** only the App group is listed, plus the hint "Add a person first — person
  settings belong to a person." above it.
- **Leaving Settings:** the back button, the person switch, `＋ Add person…` and any other way
  out call `confirmLeaveSettings()` once first, as today. Entering Settings from the gear
  doesn't prompt.
- **Narrow windows (≤820px):** the section list stacks above the section as a horizontal,
  scrollable row of buttons. The Save bar is non-sticky, as today.

### 5. Job ⋯ menu and blank-window bug (`JobBrowser.tsx`, `constants.ts`, `main/index.ts`)
The cause is not confirmed. The build starts by reproducing it (plan step 1). Whatever the
cause, all of the following ship, because each closes a way to end up stranded:

| Hypothesis | How it blanks the window | Fix in this spec |
|---|---|---|
| H1: a render error in `Detail` or `App` | No error boundary, so React unmounts the whole tree, title bar included | Error boundary around `<App />`, with the title bar outside it (§6) |
| H2: a same-origin navigation of the main window (`will-navigate` allows any non-`/api/` path) | The SPA fallback serves `index.html` at a deep path, so relative assets can fail and the page stays empty | The main window only allows navigation to `/` or `/index.html` (with any query). Anything else goes to `openLink`. `did-fail-load` reloads `index.html` (§7) |
| H3: a scheme-less posting URL (`www.acme.com/job/1`) in an `<a target="_blank">` | It resolves to `jobtracker://app/www.acme.com/job/1`, the window-open handler treats it as an app page, and a blank app window opens | `jobHref` adds `https://` when a URL has no scheme and starts with a host. The window-open handler allows only `/?editJob=`, `/index.html?editJob=` and `/api/interested-email/preview`. Other same-origin URLs are denied |
| H4: the renderer process crashes or hangs | The window shows nothing | `render-process-gone` (any reason except `clean-exit`) reloads `index.html` (§7) |
| H5: Settings has unsaved edits and the user clicks Close | `beforeunload` sets `returnValue`, and Electron then silently cancels the close: no dialog, the window won't close | Main handles `will-prevent-unload` with a native "Leave / Stay" dialog. Leave calls `event.preventDefault()`, which lets the unload go ahead (§7) |

The menu row itself:
- "Job #123" becomes `<button type="button" className="job-menu-id">` with the text
  `Job #123`, title "Copy job number" and a `copy` icon.
- Clicking it runs `navigator.clipboard.writeText('123')`. For 1.5s the row reads
  "Copied #123", then reverts. If the clipboard call rejects, the row reads "Couldn't copy" for
  1.5s.
- The menu stays open while that text shows, then closes when the user clicks elsewhere, as
  today. The row is now focusable, so the `<details>` `onBlur` check
  (`contains(relatedTarget)`) keeps the menu open on click instead of closing it under the
  pointer.
- The row isn't red: `.job-menu button` styles it as delete, so it gets its own
  `.job-menu .job-menu-id` rule with the muted colour.

If the reproduction in step 1 finds a cause outside H1–H5, fix it at its source too, and record
it in the decision record.

### 6. Error boundary (`ErrorBoundary.tsx`, `main.tsx`)
- `main.tsx` renders
  `<div className="window-root"><TitleBar /><div className="window-body"><ErrorBoundary><App /></ErrorBoundary></div></div>`.
- `ErrorBoundary` is a class component (`getDerivedStateFromError`, `componentDidCatch` logs to
  `console.error`).
- The fallback, centred in `.window-body`, shows:
  - the heading **Something went wrong**;
  - the text "JobTracker hit an error and stopped drawing this page. Your data is saved.";
  - the error message in a `<pre>`, truncated to 2,000 characters;
  - the buttons **Reload** (`location.reload()`) and **Copy details** (message plus stack to
    the clipboard).
- The title bar stays visible above the fallback, with its window buttons and full-screen
  toggle, so the window can always be closed, restored or taken out of full screen.

### 7. Main-process safety nets (`src/main/index.ts`, in `wireContents`/`createWindow`)
- **Scope:** `wireContents` runs for the main window and for child app windows (`?editJob=` and
  the email preview). Every rule below applies to all of them unless a rule says otherwise.
  "Reload" means `loadURL` of the URL that window was opened with: `index.html` for the main
  window, its own `?editJob=` or preview URL for a child.
- **`will-navigate`:** allow same-app URLs only when the pathname is `/` or `/index.html`.
  Everything else goes through `e.preventDefault()` and `openLink`, as other URLs do today. In
  dev the Vite origin follows the same path rule. Child windows only ever reload in place, so
  the rule doesn't limit them.
- **`setWindowOpenHandler`:** `appPage` becomes true only for the app pages listed in H3. Other
  same-origin, non-document URLs are denied.
- **`render-process-gone`:** unless `details.reason === 'clean-exit'`, log it and reload that
  window's URL (see Scope above). Stop after 3 reloads within 60s and
  show `dialog.showErrorBox("JobTracker stopped responding", …)` instead, so it can't loop.
- **`did-fail-load`:** for the main frame only, and ignoring `errorCode === -3` (aborted), reload
  the app URL under the same limit.
- **`will-prevent-unload`:** call
  `dialog.showMessageBoxSync(w, { type: 'question', buttons: ['Leave', 'Stay'], defaultId: 1, cancelId: 1, message: 'You have unsaved changes in Settings. Leave without saving?' })`.
  On Leave, call `event.preventDefault()`, which in Electron lets the unload go ahead.

## Edge cases
- Switching person on the Settings page with unsaved edits asks first. Cancelling keeps the old
  person in the selector (the controlled select, as today). Confirming remounts `SettingsPage`
  (`key={personId}`) on the same section, or on the default section if that section is a person
  section and there's no person.
- `＋ Add person…` from the title bar on the Settings page follows today's person-select path,
  including the known gap from 0077: it can drop unsaved edits unasked. That gap is unchanged
  and stays documented.
- A window resize across 1130px while the drawer is open closes the drawer (the existing
  `matchMedia` listener). A wide window keeps its stored `railMode`/`railHidden`.
- Bad `localStorage` values (`jt.railMode = "x"`) fall back to `full`/not hidden.
- Full screen entered with the OS shortcut (macOS green button or ⌃⌘F) updates the toggle
  through the existing `window.state` broadcast.
- The Update button with a long label ("Update after search…") must not push the person
  selector off a 900px window: the person select gets `max-width: 180px` with ellipsis.
- With 0 people, the person selector doesn't render. The gear still does, and Settings opens on
  `ai`.
- The error boundary catches nothing outside rendering (event handlers, async code). Those paths
  keep their existing error banners. A crash inside the portal content counts as a crash in
  `App`, so the boundary catches it.
- A render error inside `SettingsPage` loses unsaved edits. That is acceptable: the boundary is
  a last resort.
- `navigator.clipboard` should be available because `jobtracker://` is registered as `secure`.
  If it rejects anyway, the row reads "Couldn't copy".
- `render-process-gone` during a quit (`quitting`) doesn't reload.

## Tests
Vitest runs in `node` only (`test/**/*.test.ts`, no DOM). Unit tests cover the pure logic. The
UI and Electron behaviour get a manual checklist.

**`test/ui-chrome.test.ts` (new)**
(`isValidEmail` also lives in `chrome.ts`.)
- `parseRailMode`: `'full'` and `'icons'` pass through. `null`, `''` and `'x'` give `'full'`.
- `parseRailHidden`: `'1'`/`'true'` give `true`. Anything else gives `false`.
- `SETTINGS_SECTIONS`: the ids in order
  `['profile','job-search','resume','ai','mcp','skills','data','app']`, with the labels and
  groups as listed in §4.
- `defaultSettingsSection(true)` is `'profile'`, `defaultSettingsSection(false)` is `'ai'`.
- `settingsSectionsFor(hasPerson)`: without a person, no `person` group.
- `resolveSettingsSection(requested, hasPerson)`: an unknown id gives the default. A person
  section without a person gives `'ai'`.
- `isValidEmail`: `''` and `'a@b.co'` give `true`. `'a@b'`, `'a b@c.d'` and `'@c.d'` give
  `false`.
- `jobHref` (`constants.ts`). "No scheme" means the URL doesn't match
  `/^[a-z][a-z0-9+.-]*:(?!\d)/i` (a colon followed by a digit is a port, not a scheme) and
  does match the host-like test
  `/^(localhost|[\w-]+(\.[\w-]+)+)(:\d+)?(\/|$)/i`. Note: Windows drive paths such as `C:\x`
  match the scheme test, so they pass through unchanged.
  - `'www.acme.com/jobs/1'` → `'https://www.acme.com/jobs/1'`
  - `'acme.com/x'` → `'https://acme.com/x'`
  - `'localhost:3000/x'` → `'https://localhost:3000/x'`
  - `'C:\\jobs\\x.html'` is unchanged (it has a "scheme", so it isn't host-like)
  - `'jobs'` (no dot) is unchanged
  - `'https://a.b/c'`, `'http://a.b'` and `'mailto:x@y.z'` are unchanged
  - `'file:///C:/x.html'` → the `/api/local-file?url=` form (unchanged)
  - `''`/`null`/`undefined` → `''`
  - `'/relative'` is unchanged (not host-like)
- `isAppWindowUrl(url, appOrigins)`, from the new `src/main/window-rules.ts`. It is pure and
  imports nothing from Electron, so node can load it:
  - `/?editJob=5`, `/index.html?editJob=5` and `/api/interested-email/preview?person=1` → true
  - `/www.acme.com/job`, `/api/document?…` and other origins → false
- `isAllowedMainNavigation(url, appOrigins)`: `/` and `/index.html?x=1` → true. `/foo`,
  `/api/x` and other origins → false.
- `npm test` passes in full (no regressions), and `npm run typecheck`/build is clean.

**Manual checklist (Electron build, Windows, plus macOS if available).** The owner runs this
after the build, as for 0077. An unattended builder runs every check it can, then lists the
rest as not yet run in the decision record and the PR.
1. Reproduce bug 3 on `main` before the change and record the cause (console, URL,
   `did-fail-load`, `render-process-gone`). After the change: ⋯ → "Job #123" copies the id,
   shows "Copied #123" and the window stays intact.
2. Title bar: every control shows with the right labels and tooltips. Drag on empty space
   moves the window. Double-click maximizes. Double-clicking a control doesn't.
3. Hamburger and collapse at 1400px and at 1000px. The rail state survives a restart.
4. The icons-only rail shows a tooltip and count on every button. "More stages" works.
5. Full screen via the button and via F11 (one toggle per press). The title bar stays visible.
   "Exit full screen" works. Min/max hide in full screen.
6. Settings: the gear opens Profile. Every section page works. Edit Profile, switch to Job
   search and AI and back: the edits are kept and there's no prompt. Back with edits prompts
   once. Person switch with edits prompts once. Save from the Job search page saves all three
   person sections. The Searches page "Settings → Job search" link lands on Job search.
7. With unsaved Settings edits, the title bar's Close shows Leave/Stay. Stay keeps the window.
   Leave closes it (or hides it to the tray if that's on).
8. Force a render error (temporary `throw` in `Detail`, dev only): the fallback shows, the title
   bar works, and Reload recovers.
9. Kill the renderer (`process.crash()` from devtools, or Task Manager): the window reloads.
10. A job whose URL is `www.example.com/x`: "Open posting" opens the browser, not a blank app
    window.
11. The `?editJob=` child window shows only the logo, name, full screen and window buttons.

## Risks
- **The bug's cause is unconfirmed.** The fixes cover every plausible path (H1–H5), but if step
  1 finds something else, the build must fix that too. Medium.
- **Portal timing:** `App` must find the title-bar slots after `TitleBar` mounts. Both mount in
  the same commit, so `useLayoutEffect` in `App` sees them. Use a state-held element, not a
  module-level lookup, and render nothing until it's found.
- **Drag regions:** a control left without `no-drag` swallows clicks on Windows. Every
  interactive element in the title bar sits in a `no-drag` wrapper (manual check 2).
- **Navigation tightening (H2/H3)** could block a legitimate same-origin navigation not yet
  known. The app uses `replaceState` only (no `pushState` or `location` changes besides
  `reload`), and the only `window.open`s are the two listed. Grep for `location.href =`,
  `location.assign` and `window.open` during the build.
- **Removing `AppSettings`'s default export** touches every importer (only `SettingsPage`
  today).
- **F11 double toggle** if both the default menu and a `before-input-event` handler act (§2).
- **README and screenshots drift:** the README's rail and Settings wording must be updated in
  the same change.
- No UI test harness: layout regressions are caught only by the manual checklist.
