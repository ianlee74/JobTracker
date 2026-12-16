# Plan — #77: Settings page

1. **Rename the component.** `git mv web/src/SettingsDialog.jsx web/src/SettingsPage.jsx` and
   rename the default export to `SettingsPage`. Update the import in `web/src/App.jsx`.
   *Check:* `npm run build` passes. `rg SettingsDialog web/src` finds nothing.

2. **Page props and save flow** (`web/src/SettingsPage.jsx`). Replace `onClose` with the props
   `authEnabled`, `onManageUsers`, `onDirtyChange` and `onSaved`, plus `onBack`. Add a `baseline`
   state that is filled in the load effect, and derive `dirty`. Make `applyUpload` also update
   `baseline.resumePath`. Change `handleSave`: instead of calling `onClose()`, call `onSaved()`,
   re-fetch `fetchSettings(personId)`, then refill the fields and the baseline. Add
   `handleDiscard`. Report `dirty` through `onDirtyChange` in an effect, with a `false` cleanup on
   unmount. Add a `beforeunload` listener while dirty.
   *Check:* build. Logic review against spec "Saving" and "Dirty tracking".

3. **Page markup** (`web/src/SettingsPage.jsx`). Remove `.modal-backdrop` and
   `add-job-form`/`form-grid`. Render `div.settings-page` > back link, `.settings-head` (h1 +
   subtitle + intro), then `<form>` with the `section.settings-section` blocks Profile, Job
   search, Resume & documents, AI and Users (only with `authEnabled`), then
   `.settings-actions`. Add the no-person, loading and load-error states. Use the labels from
   design.md exactly, and leave a comment marking where #78's Appearance section goes.
   *Check:* build. Each field, hint and status line from the old dialog is still present (diff
   the strings).

4. **Styles** (`web/src/jobs.css`, `web/src/styles.css`). Add `.settings-page`, `.settings-head`,
   `.settings-section` (with its two-column label/field grid), `.settings-actions` (sticky),
   `.settings-dirty` and `.settings-empty`, plus the ≤820px rules from design.md. Delete
   `.settings-form` from `styles.css`. Leave the shared classes alone.
   *Check:* `npm run dev`. The page matches design.md at wide, 1000px and 400px widths, and the
   Add company dialog looks unchanged.

5. **Wire into App** (`web/src/App.jsx`):
   - remove `settingsOpen` and the `<SettingsDialog>` block;
   - add `settingsDirty` state and the `confirmLeaveSettings()` and `navigate(next)` helpers;
   - point the nav buttons at `navigate`;
   - guard the All jobs and stage buttons (before the filter changes), `handleSelectPerson`
     (real people only) and Sign out;
   - change the rail Settings button to `navigate('settings')` and give it
     `aria-current={view === 'settings' ? 'page' : undefined}`;
   - render `<SettingsPage key={personId ?? 'none'} …>` in `<main>` after Contacts, guarded by
     `view === 'settings' && !activeCompany && isAdmin`, with
     `onBack={() => navigate('jobs')}` and `onManageUsers={() => setUsersOpen(true)}`;
   - update the `view` comment (`jobs | companies | contacts | settings`).

   Make sure the `aria-current` style also applies to `.rail-foot > button`; add the selector in
   `jobs.css` if it is only on `nav button`.
   *Check:* build, then the navigation and guard checks in spec "Tests" (items 3–5).

6. **README** (`README.md`). Apply the wording changes in design.md "User docs".
   *Check:* `rg "Settings ⚙|Settings \(⚙|in the header" README.md` finds no stale Settings
   wording.

7. **Full verification.** `npm run build` and `npm test` pass, and you run the whole manual
   checklist in spec.md "Tests that prove it", including keyboard and non-admin.
