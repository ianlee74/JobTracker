# Intent — #85 "Generate documents" changes

## Summary
Three changes to the document-generation flow:
1. Move the "Generate documents" special-instructions prompt out of its modal and into the job's
   Documents tab.
2. When a job's status changes from New to Interested, switch the job detail to the Documents tab
   so the user can start generating right away.
3. Show a badge on the jobs list when all of a job's documents are ready, so the user knows it's
   time to apply.

## Type and rationale
Feature. These improve existing UI that works; nothing is broken.

## Problem or goal
- Today the Documents tab's button (`Documents` in `web/src/JobBrowser.jsx`) calls
  `onGenerate(job)`, which is `setGenerateFor` in `App.jsx`. That opens `GenerateDialog`, a
  `modal-backdrop` form with an optional "Special instructions" textarea, ✨ Generate and Cancel.
  The owner says the tab now has room to show this inline.
- `Detail` keeps the active tab (`Overview`/`Documents`/`Interviews`) in local state. Changing the
  status through `StatusPicker` doesn't affect the tab. The goal is to switch to Documents when the
  status changes from `new` (stored lowercase) to `Interested`.
- The split-view list rows (`job-item` → `job-side`) show status, date found and "Just added", but
  nothing about documents. Readiness can be worked out from `job.doc_kinds` against `DOC_KINDS`
  (`resume`, `cover_letter`). The detail tab only adds a dot when any document exists.

## Affected areas
- `web/src/JobBrowser.jsx`: `Documents`, `Detail` tab state, list rows
- `web/src/GenerateDialog.jsx`: the modal's wording and instructions field
- `web/src/App.jsx`: `generateFor`/`setGenerateFor`, `handleGenerateOne`, `handleUpdate`, how GenerateDialog is
  rendered
- `web/src/JobTable.jsx`: the table view's ✨ button also opens the modal; `DOC_KINDS`
- `web/src/*.css`: styles for the inline form and the badge

## Acceptance hints
- On the Documents tab, the special-instructions field and Generate button appear inline with no
  modal. Blank instructions still generate with the standard instructions. The button still says
  "Generating…" or "Documents ready" as it does now.
- Changing a job from New to Interested in the detail view opens its Documents tab. Other status
  changes leave the tab alone.
- A list row shows a clear "documents ready" badge only when both resume and cover letter exist.
  It doesn't show while documents are generating or when one is missing.

## Open questions (no answers posted; the spec picks these defaults)
- Table view's ✨ button: **keeps the modal.** The table has no Documents tab to open, and the
  modal still works there.
- New → Interested on narrow screens or from the table view: **applies wherever the detail pane
  is showing, including mobile.** The table view has no detail pane, so nothing changes there.
- Badge in the table view: **no, split-view list only.** The table already shows the documents
  themselves in its row.
- "All documents": **resume plus cover letter**, i.e. every kind in `DOC_KINDS`. If more kinds are
  added later, the badge follows `DOC_KINDS`.
- Not asked in the intent, but needed (a spec default, not an owner answer; it narrows the
  badge acceptance hint): which statuses show the badge. **Only jobs not yet applied to or closed
  (`new` and `Interested`).** The badge means "time to apply", so on Applied, Interviewing or
  closed jobs it would be noise on nearly every row.
