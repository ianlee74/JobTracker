# Intent — #77: Refactor the settings page

Source: the `<!-- sdlc:intent -->` comment on ianlee74/JobTracker#77. No one has answered its open
questions yet. The answers below are **defaults this spec adopts**, taken from the assessment.
They are not the owner's answers, and the owner can overrule any of them in the spec PR review.

## Summary
Replace the Settings modal (`SettingsDialog`) with a full-page Settings view. It should be well
organized and match the look and feel of the rest of the app, meaning the Jobs, Companies and
Contacts pages in the left-rail layout.

## Type and rationale
Feature. This is a UI/UX improvement: the settings already work and nothing is broken. The issue
asks for a redesign and for a page in place of the modal.

## Problem or goal
Today an admin opens Settings from the rail footer. The `settingsOpen` flag in `App.jsx` shows
`SettingsDialog` over everything in a `.modal-backdrop`. The dialog reuses the `add-job-form`
styling and lists every field in one long `form-grid`:
- person name, preferred name, email
- job search instructions
- standard resume (file picker or drop, link and refresh status, warnings)
- documents folder
- API key status

The owner calls this "very ugly". The goal is a full page shown inside `<main>` like the other
views, with the settings grouped into clear sections (Profile, Job search, Resume & documents,
AI). All current behaviour must keep working: per-person scoping, resume upload or drop with the
File System Access handle, refresh from the original, path cleanup, and Save.

## Affected areas
- `web/src/SettingsDialog.jsx` (becomes a page component, `SettingsPage.jsx`)
- `web/src/App.jsx` (`settingsOpen` state, the rail Settings button, `view` handling and rendering
  in `<main>`)
- `web/src/jobs.css` / `web/src/styles.css` (page styles; `.settings-form` and the modal usage)
- `web/src/api.js`, `web/src/resumeLink.js` (reused unchanged)
- `README.md` (wording that says Settings is opened "in the header" or by "⚙")

## Acceptance hints
- Clicking Settings in the rail opens a full page in the main area, not a modal, and the rail
  shows Settings as the current item.
- The settings are grouped into labelled sections that use the same page, heading, typography and
  colour styling as the other pages.
- Every existing field, hint, warning and resume-link feature still works. Saving still persists
  per person and shows the usual saved feedback.
- Switching person while on the page loads that person's settings.
- There is a clear way to leave the page, and unsaved edits are never lost silently.
- The page works in the mobile layout.

## Open questions and the defaults adopted
1. **Should Manage users (`UsersDialog`) move into the settings page?** Default: no. It stays a
   modal and keeps its rail button. The Settings page gets a small "Users" section with a
   "Manage users…" button that opens the same modal (shown only when auth is enabled).
2. **Explicit Save, or save each field automatically?** Default: an explicit **Save settings**
   button. The resume upload and refresh flow and the per-person save are built around one
   `saveSettings` call. The page warns before unsaved edits are discarded.
3. **Should the page have its own URL?** Default: no (non-goal). A refresh returns to the Jobs
   view, as it does today for Companies and Contacts.
4. **Wait for the UI redesign and the light theme (#78)?** Default: no. The Midnight/Indigo
   redesign is already merged (#76). This page uses the shared CSS variables, so #78's theme
   switch applies to it automatically, and it leaves a place for #78's **Appearance** section.
