# Plan — #79

1. **Helpers.** In `web/src/constants.js`, add `RECENT_JOB_HOURS`, `isRecentlyAdded(job, now)` and
   `formatShortDate(value)` as described in the spec. Don't change `formatWhen`.
   *Check:* step 2's test passes.

2. **Helper test.** Create `scripts/test-dates.mjs` with the cases listed under "Tests" in
   `spec.md`, and set the `package.json` `test` script to
   `node scripts/test-auth.mjs && node scripts/test-dates.mjs`.
   *Check:* `npm test` passes, and so does `node scripts/test-dates.mjs` on its own.

3. **Split-view row.** In `web/src/JobBrowser.jsx`:
   - Import the helpers.
   - Read `const now = Date.now()` in `JobBrowser`.
   - Wrap `.job-stage` in `<span className="job-side">`, then add the `<time className="job-found">`
     and the conditional `.just-added` pill.
   - Add a small helper or inline call that formats the badge title as
     `'Added ' + new Date(job.created_at).toLocaleString('en-US', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })`.
   *Check:* `npm run build`, then manual check 1 in the spec.

4. **Split-view styles.** In `web/src/jobs.css`:
   - Add `--recent: #ffd166` to `.shell`.
   - Add `.job-side` (a right-aligned column flex), `.job-found` (muted, 14px, `white-space: nowrap`)
     and `.just-added` (the pill).
   - In the `≤1390px` block, move `grid-column: 2` from `.job-stage` to `.job-side`, and make it a
     wrapping row flex.
   - Add `.job-found` to the `≤1000px` font-size rule.
   - Make sure `.job-item[aria-current=true]` doesn't recolour the pill.
   *Check:* manual checks 4 and 5 at 1400, 1300, 900 and 400px.

5. **Table view.** In `web/src/JobTable.jsx`, import `isRecentlyAdded` and render the pill under
   `{job.date_found}` in `td.cell-date`. In `web/src/styles.css`, give `.cell-date .just-added`
   `display: inline-block; margin-top: 4px` and the shared pill styles. Define `--recent` in
   `:root`, or duplicate the pill rule, because the table view is also inside `.shell`. Pick one
   place and don't define it twice.
   *Check:* manual check 2 in the table view, in normal and wide modes. The Found column still
   sorts.

6. **Docs.** In `README.md`'s "Running the web UI" section, add the sentence from `design.md`.
   Write `docs/decisions/0079-date-found-and-just-added.md` in the #74 format (Built / Decisions
   and alternatives turned down / Verification), recording the defaults from `intent.md`.
   *Check:* both files read correctly.

7. **Final verification.** Run `npm test` and `npm run build`, then go through the spec's manual
   checks 1 to 6. Record in the decision record which ones were run.
