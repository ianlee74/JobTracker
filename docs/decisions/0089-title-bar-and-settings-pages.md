# 0089 — Title bar controls, collapsible rail, Settings pages, no blank window (#89)

**Built:**
- **Title bar** (`TitleBar.tsx`): two portal slots (`#tb-slot-start`, `#tb-slot-end`) that App
  fills with ☰ (rail drawer ≤1130px, hide/show the rail wider), ⇤/⇥ (rail icons only), the
  person `<select>` (same `handleSelectPerson` guard) and ⚙ (`navigate('settings')`, pressed
  while open, not a toggle). The bar adds a full-screen toggle and stays visible in full screen
  (min/max hidden, Close kept, double-click does nothing). Without the desktop bridge it renders
  minus the window buttons and the toggle. Child windows (`window.opener`) get no App controls.
  Every control sits in a `no-drag` box.
- **Window op `fullscreen`** in main, preload and `desktop.ts`. **F11** is handled in main by
  `before-input-event` with `preventDefault()`, which also stops the default menu's own F11
  accelerator, so one press toggles once whether or not that accelerator is active.
- **Rail**: `.brand`, `.rail-foot` and `.mobile-bar` removed. `railMode` (`full`/`icons`) and
  `railHidden` persist in `localStorage` (`jt.railMode`, `jt.railHidden`) through
  `parseRailMode`/`parseRailHidden` (`chrome.ts`). Icons only is a 60px rail, wide windows only;
  labels and counts are visually hidden and become the `title`/`aria-label` ("Applied (12)").
- **Settings**: a rail-less `.settings-shell` with `nav.settings-nav` (Back, "Settings / for
  <person>", PERSON and APP groups from `SETTINGS_SECTIONS`) and one section mounted at a time.
  The person form state stays in `SettingsPage`, so edits survive switching sections; per-section
  unsaved dots; the Save bar only on person sections, saving all three. The form is `noValidate`
  and Save checks `isValidEmail` first (jumps to Profile, shows the error, focuses Email).
  `AppSettings.tsx` exports each section; its default export and "App settings" title are gone.
  The Run now hint links to Settings → AI; the Searches page link opens Job search.
- **Bug 3**: "Job #123" is a copy button ("Copied #123" / "Couldn't copy" for 1.5s, muted).
  `ErrorBoundary` wraps `<App />` with the title bar outside it. Main: `will-navigate` allows
  only `/` and `/index.html` on the app origins (`window-rules.ts`); the window-open handler
  allows only `?editJob=` pages and the digest preview as app windows; `render-process-gone`
  (not `clean-exit`) and main-frame `did-fail-load` (not -3) reload the window's own URL, at most
  3 times a minute, then `showErrorBox`; `will-prevent-unload` asks Leave/Stay. `jobHref` adds
  `https://` to host-like, scheme-less posting URLs.

**Cause of bug 3: not confirmed.** The build ran unattended without access to the GUI, so plan
step 1 (reproduce on `main`) was not done. All of H1–H5 from the spec ship. One finding (pinned
by a unit test): Node's `URL` gives `jobtracker://app` the origin `"null"`, so the old
`will-navigate` check (`u.origin === ORIGIN`) never matched in the packaged app. Window rules now
compare protocol + host.

**Departures from the spec:**
- A window that starts on `?editJob=` also counts as a child window, besides `window.opener`.
  The Interviews page opens its ✎ link with `rel="noopener"`, so `window.opener` is null there.
- The rail drawer and its shade start below the title bar, so ☰, the person selector and the
  window buttons stay usable while the drawer is open.
- In full screen the whole title bar is `no-drag`, and F11 ignores key auto-repeat.

**Decisions and assumptions** (the issue's open questions are unanswered; see the spec's
`intent.md`):
- "Dr. Skilz" look unknown: the existing dark bar palette stays; restyling is CSS-only.
- The window was already frameless; the work extends `TitleBar.tsx`.
- ☰ controls the rail only (no app menu). Rail state persists; full screen doesn't.
- "Job #123" copies the number. The gear is always shown (`isAdmin` is always true).
- The Settings page's error banner and "✓ Saved" flash still come from App.

**Known gaps:**
- Unmounting a section loses component-local state (a half-typed API key, the "Fill fields from
  text…" dialog, the Run now message), as the spec accepts.
- "＋ Add person…" from the title bar can still drop unsaved Settings edits unasked (0077's gap).
- No UI test harness: layout is covered by the manual checklist only.

**Verification:** `npm test` (new `test/ui-chrome.test.ts`), `npm run typecheck` and
`npm run build` pass. The manual checklist in the spec (checks 1–11) is **not yet run**: this
build couldn't launch the app.
