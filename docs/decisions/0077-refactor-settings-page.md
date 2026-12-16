# 0077 — Settings as a full page instead of a modal (#77)

**Built:** `SettingsDialog.jsx` is replaced by `web/src/SettingsPage.jsx`, rendered in `<main>` as a
`'settings'` view from the rail Settings button (admin only, `aria-current` while open, `key={personId}`).
Card sections: Profile, Job search, Resume & documents, AI and, with sign-in on, Users ("Manage users…"
opens the existing modal); a comment marks where #78's Appearance goes. Back link, "for <person>"
subtitle, no-person/loading/load-error states, sticky Save/Discard bar with an "Unsaved changes" marker
(stacked, non-sticky at ≤820px). Save payload, `cleanPath`, resume upload/drop/refresh and all hints unchanged.
`.settings-form` removed from `styles.css`; new classes in `jobs.css`; README wording updated.

**Decisions and alternatives turned down:**
- Explicit Save, not autosave: the resume flow is built around one `saveSettings` call. Save keeps the page
  open and re-reads settings, so status warnings update at once.
- Dirty tracking against the last loaded/saved values. A resume upload is saved server-side immediately,
  so it moves the baseline and doesn't count as unsaved (same as the old dialog's Cancel).
- One `confirmLeaveSettings()` check, run first and once on every exit (rail items, back link, All jobs and
  stage buttons before filters change, person switch, Sign out), plus `beforeunload`. `showView` stays
  unguarded so no path prompts twice. Plain `window.confirm`; a styled modal was out of scope.
- Sign out leaves the page before reloading so the browser doesn't prompt a second time.
- Users stays a modal with its rail button; no URL/router for the page (refresh lands on Jobs); no
  Appearance controls (#78, which should merge after this).
- Known gaps left: "＋ Add person…" drops unsaved edits without asking (spec puts no guard there); the
  "Settings ⚙" text in `server/email.js` and the Add person hint was kept (server and that form out of
  scope); git records the rename as delete + add, and history wasn't rewritten to fix it.

**Verification:** `npm run build` clean, `npm test` 150/150. No UI tests (no harness). The spec's
manual browser checks (navigation prompts, mobile widths, keyboard order, non-admin) are not yet run.
