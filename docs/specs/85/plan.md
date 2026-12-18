# Plan — #85

1. **Helpers.** In `web/src/constants.js`, add `DOC_KINDS`, `docKindsOf(job)`, `docsReady(job)` and
   `READY_BADGE_STATUSES` as in the spec. In `web/src/JobTable.jsx`, delete the local
   `export const DOC_KINDS`, import `DOC_KINDS` from `./constants.js` and add
   `export { DOC_KINDS };` so `JobBrowser.jsx`'s import still works. Optionally use `docKindsOf` in
   `JobRow` instead of its inline split.
   *Check:* `npm run build` succeeds.

2. **Helper test.** Create `scripts/test-docs.mjs` (same loading style as `scripts/test-dates.mjs`)
   with the cases under "Tests" in `spec.md`. Append `&& node scripts/test-docs.mjs` to the
   `package.json` `test` script.
   *Check:* `node scripts/test-docs.mjs` and `npm test` pass.

3. **Shared wording.** In `web/src/GenerateDialog.jsx`, export `GENERATE_LABEL`,
   `GENERATE_PLACEHOLDER`, `GENERATE_HINT` and `generateWhat(missing)`, and use them in the modal
   (no visible change). Use `DOC_KINDS` from `constants.js` instead of the inline array.
   *Check:* build; table view ✨ modal looks and works as before (spec manual check 5).

4. **App wiring.** In `web/src/App.jsx`, pass `onGenerateNow={handleGenerateOne}` to `JobBrowser`
   and update the comment above `handleGenerateOne`. Leave `onGenerate={setGenerateFor}` and the
   `GenerateDialog` render.
   *Check:* build.

5. **Inline form.** In `Documents` (`web/src/JobBrowser.jsx`), add the `instructions` and
   `submitting` state and the `generate-inline` form (id `'generate-' + job.id`; sub-heading,
   labelled textarea, `.settings-hint` hint only) shown only when something is missing. Keep
   `.document-actions` outside the form; give the primary button `type="submit"` and
   `form={'generate-' + job.id}`, with today's labels. On submit: ignore if busy, set `submitting`,
   `await actions.onGenerateNow(job, instructions.trim())`, clear `submitting` in `finally`.
   `busy = submitting || generatingIds.has(job.id)`.
   *Check:* spec manual checks 1–4, including the double-click and Upload checks.

6. **New → Interested.** In `Detail` (`web/src/JobBrowser.jsx`), add `onStatusUpdate` as in the spec
   and pass it to `StatusPicker` instead of `onUpdate`.
   *Check:* spec manual checks 6 and 7.

7. **Badge.** In the split-view row (`.job-side` in `web/src/JobBrowser.jsx`), render the
   `.docs-ready` pill under the spec's three conditions. Add `--ready: #4ade80` beside `--recent` in
   `web/src/styles.css`; add `.docs-ready` (pill, green, dark text) and keep it unchanged on
   `.job-item[aria-current=true]` in `web/src/jobs.css`. Style the inline form there too (the
   modal's label/textarea rules are scoped to `.add-job-form`, so don't rely on them):
   `.generate-inline` with a 20px top margin; `.generate-inline h4` as the sub-heading;
   `.generate-inline label` as a block with a small gap before the textarea; the textarea full
   width, `min-height: 110px`, with the same card background, font, padding and radius as
   `.detail-section .note-input`; the hint reuses the global `.settings-hint` class with a 6px top
   margin.
   *Check:* spec manual check 8 at 1400, 900 and 400px; inline form readable at the same widths.

8. **README.** In `README.md`'s document-generation paragraph (the "Generate from the ✨ button…"
   one), say that the job's **Documents** tab has the special-instructions box and Generate button
   inline, the table's ✨ opens a dialog for them, changing a job from New to Interested opens its
   Documents tab, and the jobs list marks jobs not yet applied to with **Docs ready** once both
   documents exist.
   *Check:* read it through.

9. **Final check.** `npm test` and `npm run build`; run all manual checks in the spec once more.
