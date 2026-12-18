---
issue: 85
type: Feature
risk: low
files_touched:
  - web/src/constants.js
  - web/src/GenerateDialog.jsx
  - web/src/JobBrowser.jsx
  - web/src/JobTable.jsx
  - web/src/App.jsx
  - web/src/jobs.css
  - web/src/styles.css
  - scripts/test-docs.mjs
  - package.json
  - README.md
---

# Spec — #85 "Generate documents" changes

## Goal
1. The job detail's **Documents** tab shows the special-instructions field and the Generate button
   inline. Pressing Generate there starts generation straight away, with no modal.
2. Changing a job from **New** to **Interested** in the job detail switches the detail to its
   Documents tab.
3. Split-view list rows show a **Docs ready** badge when a job that hasn't been applied to yet has
   both a resume and a cover letter.

## Scope
- `Documents` in `web/src/JobBrowser.jsx` gets the inline form. The instructions wording moves out
  of `GenerateDialog.jsx` into shared exports, so the modal and the inline form say the same thing.
- `App.jsx` passes `handleGenerateOne` to `JobBrowser` as a new prop, `onGenerateNow`.
- `Detail` in `JobBrowser.jsx` wraps the `StatusPicker`'s `onUpdate` to switch tabs.
- Split-view rows (`.job-side` in `JobBrowser.jsx`) get the badge.
- Two pure helpers in `web/src/constants.js` (`DOC_KINDS` moves there too), a node test for them
  and styles in `jobs.css`/`styles.css`.
- README: the document-generation paragraph.

## Non-goals
- **The table view's ✨ button keeps the modal.** `GenerateDialog`, `generateFor` and
  `setGenerateFor` stay; `JobTable` still gets `onGenerate={setGenerateFor}`. The table has no
  Documents tab to open instead.
- No badge in the table view. Its row already lists the documents.
- No tab switch when the status is changed in the table view (there's no detail pane there).
- No server, API, schema or MCP changes. `generate_documents` and `POST /api/jobs/:id/generate`
  are unchanged, and so is `handleGenerateOne`/`handleGenerate`.
- No change to which kinds count as "all documents": it is every kind in `DOC_KINDS`
  (`resume`, `cover_letter`).
- No autofocus on the inline textarea (it would pop the keyboard on mobile and steal focus when
  the tab opens itself after New → Interested).
- The instructions text isn't kept when the user leaves the tab or the job.

## Behaviour

### Shared wording (`web/src/GenerateDialog.jsx`)
Export from `GenerateDialog.jsx`, and use in both the modal and the inline form:
- `GENERATE_LABEL = 'Special instructions for this application (optional)'`
- `GENERATE_PLACEHOLDER`: the current placeholder text, unchanged.
- `GENERATE_HINT`: the current hint text under the textarea, unchanged.
- `generateWhat(missing)`: `'a tailored resume and cover letter'` when both are missing, else
  `'the missing resume'` / `'the missing cover letter'` (the current logic).
The modal's look and behaviour don't change.

### Helpers (`web/src/constants.js`)
- `DOC_KINDS = ['resume', 'cover_letter']` moves here from `JobTable.jsx`. `JobTable.jsx` imports it
  and re-exports it (`export { DOC_KINDS }`) so existing imports keep working.
- `docKindsOf(job)` returns `(job?.doc_kinds || '').split(',').map(s => s.trim()).filter(Boolean)`.
- `docsReady(job)` returns true when every kind in `DOC_KINDS` is in `docKindsOf(job)`.
- `READY_BADGE_STATUSES = ['new', 'Interested']`.

### Documents tab (`Documents` in `JobBrowser.jsx`)
Layout, top to bottom, inside the existing `.detail-section`:
1. **Application documents** heading, the `DocLinks` list and the help line: unchanged.
2. When at least one document kind is missing, a `<form className="generate-inline"
   id={'generate-' + job.id}>` holding **only** the sub-heading, textarea and hint:
   - A sub-heading: **Generate {generateWhat(missing)}**, e.g. "Generate a tailored resume and
     cover letter".
   - A labelled textarea (label `GENERATE_LABEL`, placeholder `GENERATE_PLACEHOLDER`, 5 rows), then
     `GENERATE_HINT` in a `<span className="settings-hint">`.
   - Local state `instructions` (`useState('')`) and `submitting` (`useState(false)`).
   - `busy = submitting || actions.generatingIds.has(job.id)`. The textarea and the primary
     button are disabled while `busy`. The text stays visible while generating, so the user sees
     what they sent.
3. `.document-actions` row, **outside** the form (buttons in this codebase mostly have no `type`,
   so anything inside the form would submit it):
   - The primary button has `type="submit"` and `form={'generate-' + job.id}`. Its labels stay
     exactly as today: **Generating…** while busy; **Documents ready** (disabled) when nothing is
     missing; otherwise **Generate documents**, **Generate resume** or **Generate cover letter**.
   - Submitting (`onSubmit` with `preventDefault`) does nothing if `busy`; otherwise it sets
     `submitting`, calls `actions.onGenerateNow(job, instructions.trim())` and clears `submitting`
     when that promise settles (`finally`). This closes the gap before `generatingIds` is set:
     `handleGenerateOne` first awaits `refreshResume()`, which can wait on a browser file-permission
     prompt, and a second click there would start a second paid generation. Blank instructions
     generate with the standard instructions, as the modal does today.
   - **Upload document** button: unchanged, and outside the form.
4. When nothing is missing, the form (sub-heading, textarea, hint) isn't shown; only the disabled
   **Documents ready** button and **Upload document** remain, as today.
5. Pressing Enter in the textarea adds a new line; it doesn't submit.

After a successful generation the job reloads with both documents, so the form disappears. If it
fails, `App` shows the error banner as today and the instructions stay in the textarea for a retry.

`actions.onGenerate` is no longer used by `Documents`. `JobBrowser` still passes `onGenerate` to
`JobTable` through `{...props}`.

### App wiring (`App.jsx`)
- Add `onGenerateNow={handleGenerateOne}` to the `JobBrowser` props.
- Update the comment above `handleGenerateOne`: the table's ✨ asks through `GenerateDialog`; the
  Documents tab asks inline.
- `onGenerate={setGenerateFor}` and the `GenerateDialog` render stay for the table view.

### New → Interested (`Detail` in `JobBrowser.jsx`)
- Pass the `StatusPicker` a wrapped `onUpdate`:
  ```js
  const onStatusUpdate = (id, fields) => {
    const toDocuments = job.status === 'new' && fields.status === 'Interested';
    const saved = onUpdate(id, fields);
    if (toDocuments) saved.then(result => { if (result) setTab('Documents'); });
    return saved;
  };
  ```
  It returns the same promise, so `StatusPicker`'s pending-status logic is unchanged.
- The switch happens after the save succeeds. If the save fails (`handleUpdate` returns `null`), the
  tab stays where it was.
- Every other status change (including Interested → New, New → Applied, Interested → Interested)
  leaves the tab alone. The existing effect that forces Overview for Applied/Not Moving Forward
  prompts is unchanged; Interested never pins, so the two never fight.
- `Detail` is the same component on wide and narrow screens, so this applies on mobile too whenever
  the detail pane is open.
- Other places that edit `onUpdate` in `Detail` (Level, notes, Overview) aren't wrapped.

### Docs ready badge (split-view list row)
- In the `.job-side` span, after the "Just added" pill, render
  `<span className="docs-ready" title="Resume and cover letter ready — time to apply">✓ Docs ready</span>`
  when all of these hold:
  - `docsReady(job)`,
  - `READY_BADGE_STATUSES.includes(job.status)`,
  - `!props.generatingIds.has(job.id)`.
- Style: a pill like `.just-added` (same size, radius and weight) in green, `--ready: #4ade80`
  with dark text `#10223a`. Define `--ready` next to `--recent` in `styles.css` and `.docs-ready` in
  `jobs.css`. It keeps its colours on the selected row (like `.just-added`).
- At ≤1390px `.job-side` already wraps into a row, so the badge sits inline after the date and the
  "Just added" pill.

## Edge cases
- **Job has one document:** form heading says "Generate the missing cover letter" (or resume); the
  button says "Generate cover letter". No badge.
- **Generation running:** form disabled, button "Generating…", tab label "Documents …" (unchanged),
  no badge even if a stale `doc_kinds` lists both.
- **Generation started from the table, then the user switches to split view:** same as above;
  `generatingIds` is shared.
- **Status changed while the job is filtered by status New:** `holdJob` keeps the row while the
  picker has focus; the tab switches to Documents; when the picker loses focus the job may leave
  the list and the detail moves to another job. That's existing behaviour, not made worse.
- **Arrow keys / quick re-pick in the status picker:** from `new`, Down saves `Interested` first,
  and the switch fires when that save returns, even if the user has already moved on to another
  status. Accepted (low impact; the user can click Overview) rather than adding a guard.
- **Double-click Generate, or a click while the resume-permission prompt is open:** the
  `submitting` flag makes the second click a no-op; one request is sent.
- **Changing jobs:** `Detail` is keyed by job id, so tab and `Documents` state reset per job, as
  today.
- **Job with docs and status Applied (or closed):** no badge.
- **`doc_kinds` with spaces or a trailing comma:** `docKindsOf` trims and drops empties.
- **Non-admin users:** they can generate today from the Documents tab; nothing changes.

## Tests
Automated (`scripts/test-docs.mjs`, added to the `npm test` script):
- `docKindsOf`: `undefined`/`null` job, empty string, `'resume'`, `'resume,cover_letter'`,
  `' resume , cover_letter ,'`.
- `docsReady`: false for none, resume only, cover letter only; true for both in either order; true
  with an extra unknown kind.
- `DOC_KINDS` deep-equals `['resume', 'cover_letter']`; `READY_BADGE_STATUSES` deep-equals
  `['new', 'Interested']`.

Build: `npm run build` succeeds.

Manual (browser), the repo has no UI test harness:
1. Job with no documents → Documents tab shows the heading, textarea, hint and
   "Generate documents". No modal opens on click; the button turns to "Generating…", the form
   disables, and after it finishes the form is gone and the button reads "Documents ready".
2. Same with blank instructions → generates, exactly as a blank modal submit does today (the
   request sends `instructions: ''`).
3. Job with only a resume → heading "Generate the missing cover letter", button
   "Generate cover letter". Double-click the button → the network tab shows one
   `POST /api/jobs/:id/generate`. Use **Upload document** → it uploads and does not start a
   generation.
4. Force an error (e.g. no standard resume configured) → error banner; text still in the textarea.
5. Table view ✨ → the modal still opens and works; Escape and Cancel close it.
6. Job in New on Overview → pick Interested → Documents tab opens. Pick New → Applied → tab
   unchanged (Applied prompt goes to Overview as today). Interested → Not Interested → unchanged.
7. Same as 6 at 400px wide with the detail open.
8. List rows: Interested job with both docs shows "✓ Docs ready"; with one doc, none; Applied job
   with both, none; while generating, none, then it appears when done. Check selected and
   unselected rows at 1400, 900 and 400px.

## Risks
- **Two generate paths now differ in UI** (inline in the tab, modal in the table). Shared wording
  exports keep the text in step; the table path is untouched, so it can't regress.
- **Badge status rule is a spec default, not the owner's** (only `new`/`Interested`; it narrows
  the acceptance hint). If the owner wants it on every
  job with both documents, drop the status check; it's one condition.
- **Tab switch on arrow-key browsing** of the status picker can land on Documents unexpectedly.
  Low impact.
- **Moving `DOC_KINDS`** to `constants.js`: the re-export from `JobTable.jsx` keeps
  `import { DOC_KINDS } from './JobTable.jsx'` working; a missed re-export breaks the build loudly,
  not silently.
