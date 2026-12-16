---
issue: 77
type: Feature
risk: medium
files_touched:
  - web/src/SettingsDialog.jsx  # renamed to web/src/SettingsPage.jsx (git mv)
  - web/src/SettingsPage.jsx
  - web/src/App.jsx
  - web/src/jobs.css
  - web/src/styles.css
  - README.md
---

# Spec — #77: Refactor the settings page

## Goal
Settings becomes a full page in the main area, like Companies and Contacts. The modal goes away.
The page is split into labelled sections and uses the app's page styling (the title font for the
heading, card surfaces, the shared CSS variables). Every current setting and resume-link feature
keeps working.

## Scope
- **`web/src/SettingsDialog.jsx` → `web/src/SettingsPage.jsx`** (`git mv`, so history is kept).
  The default export becomes `SettingsPage`. The data logic is kept unchanged: `cleanPath`,
  `SYNC_MESSAGES`, the load effect, `applyUpload`, `handleChooseFile`, `handleDrop`,
  `handleRefresh` and the `saveSettings` payload. Only the markup and the save/close flow change,
  and dirty tracking is added.
- **`web/src/App.jsx`**:
  - remove the `settingsOpen` state and the `<SettingsDialog>` render;
  - add `'settings'` as a `view` value, opened by the rail-foot Settings button via
    `showView('settings')`;
  - render `<SettingsPage>` inside `<main>`;
  - add an unsaved-changes guard on every way out of the page.
- **`web/src/jobs.css`**: new page classes (`.settings-page`, `.settings-head`,
  `.settings-section`, `.settings-actions`, `.settings-dirty`, `.settings-empty`), including the
  ≤820px layout. `jobs.css` already holds the redesigned page styles (`.secondary h1`).
- **`web/src/styles.css`**: delete the `.settings-form { max-width: 560px; }` rule, which is only
  used by the dialog. Keep `.settings-hint`, `.settings-warn`, `.settings-ok`, `.refresh-btn`,
  `.url-row`, `.browse-btn`, `.form-grid` and `.add-job-form` unchanged, because other forms use
  them (`CompaniesPage.jsx`, `AddJobForm.jsx`).
- **`README.md`**: update the Settings wording (see design.md, "User docs").

## Non-goals
- No server, API, database or `resumeLink.js` / `api.js` changes.
- `UsersDialog` stays a modal. Its rail button stays. The page only adds a shortcut to it.
- The page gets no URL, query parameter or router. A browser refresh lands on Jobs, as it does
  for Companies and Contacts.
- No autosave. Saving stays explicit.
- No theme or Appearance controls (that is #78). This spec only leaves the place for them.
- No change to `AddPersonForm`, the person select, or who can see Settings (admin only).
- No new settings fields and no changes to the hint text, beyond what design.md lists.

## Behaviour

### Opening and navigation
- The rail-foot **Settings** button (admin only, as today) calls `showView('settings')`, which
  also clears any company, add-job, interviews or edit-job page and closes the mobile menu. It
  gets `aria-current="page"` while `view === 'settings'`, styled like the main nav items' current
  state.
- `<main>` gets class `secondary` automatically, because `jobsView` is false when
  `view !== 'jobs'`.
- `App` renders, after the Contacts block:
  ```jsx
  {view === 'settings' && !activeCompany && isAdmin && (
    <SettingsPage key={personId ?? 'none'} personId={personId} personName={personName}
      authEnabled={user.auth_enabled} onManageUsers={() => setUsersOpen(true)}
      onBack={() => navigate('jobs')}
      onDirtyChange={setSettingsDirty} onSaved={() => { flashSaved(); refresh(); }} />
  )}
  ```
  `key={personId}` remounts the page when the person changes. That resets `link`, `syncMsg`,
  `error` and every field, and a fetch that finishes late for the old person can't write into the
  new person's form.
- Leaving: any rail item (Jobs, Companies, Contacts, All jobs, a stage) or the page's own
  **← Back to jobs** link. The back link calls `navigate('jobs')`, which is guarded (see below).

### Sections (top to bottom; the labels are in design.md)
1. **Profile**: Person name, Preferred name, Email address.
2. **Job search**: Job search instructions.
3. **Resume & documents**: Standard resume (input, Choose file…, drop target, every status line,
   ⟳ Refresh from original now), Documents folder.
4. **AI**: the Anthropic API credentials status line (read-only).
5. **Users**: shown only when `authEnabled`. One line of text and a **Manage users…** button
   that calls `onManageUsers`, which opens the existing `UsersDialog` modal on top of the page.

#78's Appearance section goes between AI and Users. Each section is its own
`<section className="settings-section" aria-labelledby=…>` with an `<h2>`, so adding one is a
single block.

### Saving
- The page is one `<form onSubmit={handleSave}>`. The action bar is at the bottom of the page and
  sticky to the bottom of `<main>` on desktop. It holds **Save settings** (primary) and
  **Discard changes**.
- The save payload is the same as today: `name`, `preferred_name` (trimmed), `email` (trimmed),
  `search_instructions`, `resume_path` (`cleanPath`) and `documents_dir` (`cleanPath`). The
  "clear the link when a manual path replaces the managed snapshot" rule is unchanged.
- After a successful save the page **stays open**, unlike the dialog, which called `onClose()`.
  It calls `onSaved()` (the global "✓ Saved" flash and `refresh()`), then re-fetches
  `fetchSettings(personId)`, re-fills the fields from it and resets the dirty baseline. Warnings
  that depend on the saved state (`resume_exists`, managed/snapshot flags, documents default)
  update at once.
- On failure, `error` shows in an `.error-banner` at the top of the page, the edits stay and the
  page stays dirty.
- **Save settings** is disabled while loading, while saving (label "Saving…"), and when nothing
  is dirty.

### Dirty tracking and the unsaved-changes guard
- `baseline` holds the six editable values as they were last loaded or saved. `dirty` is true
  when any current value differs from `baseline`, comparing strings exactly. The page shows
  "Unsaved changes" in the action bar while dirty and reports changes through
  `onDirtyChange(dirty)`. It also calls `onDirtyChange(false)` on unmount.
- A resume **upload** (Choose file… or drop) is saved on the server at once:
  `POST /api/settings/resume-file` calls `updatePerson(..., { resume_path })`. `applyUpload`
  therefore also sets `baseline.resumePath = result.path`, so an upload alone does not make the
  page dirty. This matches the dialog, where the upload stuck even after Cancel.
- **Discard changes** resets every field to `baseline` and clears `error` and `syncMsg`. It needs
  no confirmation, because the user asked for it.
- `App` keeps `settingsDirty` (from `onDirtyChange`) and a helper
  `confirmLeaveSettings()`. The helper returns `true` when `view !== 'settings'` or the page is
  clean. Otherwise it returns
  `window.confirm('You have unsaved changes in Settings. Leave without saving?')`.
  `showView` itself stays unguarded. Each user-triggered exit checks the helper exactly once, as
  its first statement, and returns when it is false. That way no path asks twice. The exits are:
  - the Jobs / Companies / Contacts nav buttons and the page's back link, through a small
    `navigate(next)` that checks the helper and then calls `showView(next)`;
  - the **All jobs** and stage buttons, *before* `clearFilters` / `toggleStatus`, so a cancelled
    leave doesn't change the job filters;
  - `handleSelectPerson` for a real person. Choosing "＋ Add person…" only opens a modal, so no
    guard there. On cancel, the `<select>` stays on the current person because it is controlled
    by `personId`;
  - **Sign out**.
- A `beforeunload` listener is registered while the page is dirty. It calls
  `e.preventDefault()` and sets `returnValue`, so a tab close or reload gets the browser's own
  prompt.
- The 30-second background `refresh()` does not touch the form. The load effect depends only on
  `personId`, and `personName` is only the title fallback.

### States
- **No person** (`personId == null`, e.g. an empty database): the page shows the heading and a
  `.settings-empty` message, "Add a person first — settings belong to a person." There is no
  form.
- **Loading**: the heading, then "Loading…" (`picker-empty`) in place of the sections. Save is
  disabled.
- **Load error**: the `.error-banner` with the message. The sections are not rendered and Save is
  disabled. Switching person or re-opening the page retries.
- **Non-admin**: the rail button is hidden and the render is guarded by `isAdmin`, so the view is
  unreachable. If `view` were somehow `'settings'` for a non-admin, nothing renders, and the user
  can leave through the rail.
- **Busy** (upload/refresh in flight): as today, Choose file… shows "Working…", Refresh shows
  "Refreshing…", and both are disabled.

### Mobile (≤1130px rail collapses; ≤820px narrow)
- The page fills `<main>` with the `.secondary` padding (`var(--gutter)`). The sections stack in
  one column.
- At ≤820px each field's hint sits under its input. The action bar is not sticky but sits at the
  end of the form, with full-width buttons. The resume `url-row` wraps so Choose file… goes below
  the input.
- When the rail drawer is open, `<main>` is `inert` (unchanged). The drawer's Settings button
  shows the current state.

## Edge cases
- **Switching person while dirty**: the guard asks first. If the user confirms, the page
  remounts for the new person (`key`) and the edits are dropped. If they cancel, nothing changes.
- **Switching person while clean**: the page reloads that person's settings straight away.
- **Rename the current person, then save**: `refresh()` reloads `people`, and the rail profile
  and the page subtitle show the new name. The page doesn't remount, because `personId` is
  unchanged.
- **The person was deleted elsewhere**: `refresh()` falls back to the first person, `personId`
  changes, and the page remounts. Dirty edits are lost without a prompt, because this is not a
  user navigation. This is acceptable and rare.
- **Upload, then Discard**: the uploaded resume stays (it is already saved), and only other
  edits revert. This is the same as the old dialog's Cancel.
- **Typed resume path, then upload**: the upload overwrites the typed value and the baseline.
- **Pasted `file:///C:/…` path**: `cleanPath` strips it on save, and after the re-fetch the field
  shows the clean path.
- **Opening Manage users while dirty**: allowed, because the page stays mounted under the modal
  and the edits survive.
- **A company link**: the page has none, so `activeCompany` can't open over Settings. The
  `!activeCompany` guard only mirrors the other views.
- **`?editJob=` URL**: unchanged. It opens the edit page, and `showView('settings')` clears it as
  it does for the other views.
- **Two quick saves**: the button is disabled while `saving`.

## Tests that prove it
The repo has no UI test harness (`npm test` runs only `scripts/test-auth.mjs`). The checks are a
build plus manual verification.
1. `npm run build` succeeds with no new warnings. `rg SettingsDialog web/src` finds nothing.
2. `npm test` still passes (regression only; there are no server changes).
3. Manual, wide window, admin:
   - Click **Settings** in the rail. The page appears in the main area with no backdrop, and the
     Settings rail item is highlighted (`aria-current="page"` in devtools).
   - The heading reads "Settings" with "for <person name>". The Profile, Job search,
     Resume & documents and AI sections appear in that order, plus Users when auth is on.
   - Edit Preferred name. "Unsaved changes" appears and Save is enabled. Click **Save settings**:
     "✓ Saved" flashes, the page stays, and the indicator clears. Reload the browser, reopen
     Settings, and the value is kept.
   - Edit a field, then click **Discard changes**. The value reverts and the indicator clears.
   - Edit a field, then click **Companies**. The confirm appears. **Cancel** keeps you on the
     page with the edit. Click again and choose **OK**: you land on Companies.
   - Edit a field, then click a stage button and cancel. The job filters are unchanged.
   - Edit a field, then change the person select and cancel. The select still shows the old
     person and the edit remains. Repeat with OK: the other person's values load.
   - Edit a field and close or reload the tab. The browser's leave prompt appears.
   - Resume: **Choose file…** picks a .docx. The ✓ linked line appears, and the page is not
     dirty. **⟳ Refresh from original now** shows a sync message. Dropping a file on the resume
     row also works. Type a path that doesn't exist and save: the ⚠ "doesn't exist" warning
     appears after the save.
   - Paste `file:///C:/Temp/x.pdf` into Documents folder and save. The field shows `C:/Temp/x.pdf`.
   - Clear the server's `ANTHROPIC_API_KEY` and restart. The AI section shows the ⚠ line.
   - With auth enabled, **Manage users…** opens the Users modal over the page, and closing it
     returns to the page with edits intact.
   - Wait more than 30 seconds with an unsaved edit. The edit is not reset by the background
     refresh.
4. Manual, ≤820px and ≤1130px: open the drawer, tap Settings, and the drawer closes. The sections
   stack, the buttons are full-width, nothing overflows horizontally, and the resume row wraps.
5. Manual, non-admin account (auth on): there is no Settings item in the rail.
6. Keyboard: Tab order follows the sections top to bottom and ends at Save, then Discard. Enter in
   a text input submits (Save). Focus rings are visible.

## Risks
- **Medium overall.** There is no data change, but the save/close flow changes (the page stays
  open after Save) and a navigation guard touches several `App` handlers. A missed exit path
  would drop edits silently. The guard checklist in Tests covers each path.
- **The guard order around stage buttons**: putting it after `toggleStatus` would change filters
  even on cancel. The spec requires the guard first.
- **`window.confirm` is plain**: this is acceptable and consistent with a local tool. A styled
  confirm modal is out of scope.
- **Shared CSS**: `.settings-hint`/`.settings-warn` are also used by `CompaniesPage`. New styles
  use new class names, so the add-company form doesn't change.
- **Defaults adopted for the owner's open questions** (intent.md): if the owner wants Users as a
  tab, autosave or a URL, the page structure allows it, but it would be follow-up work.
- **#78** builds its Appearance section on this page, so it should merge after this one.
