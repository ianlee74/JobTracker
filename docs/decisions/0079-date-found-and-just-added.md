# 0079 — Date found and a "Just added" badge on the jobs list (#79)

**Built:** each row of the split-view jobs list (`JobBrowser` in `web/src/JobBrowser.jsx`) now has
a right-hand `.job-side` column holding the stage (unchanged), the found date as a compact
`<time class="job-found">` ("Dec 14", or "Dec 14, 2025" outside the current year, tooltip
"Found YYYY-MM-DD"), and a yellow **Just added** pill when the job's `created_at` is less than
24 hours old (tooltip "Added Dec 16, 9:05 AM", local time). At ≤1390px the column wraps onto a
row under the title. The table view (`web/src/JobTable.jsx`) shows the same pill under the date in
the Found cell. New helpers in `web/src/constants.js`: `formatShortDate`, `RECENT_JOB_HOURS`,
`isRecentlyAdded` and `addedTitle`. `--recent: #ffd166` and the shared `.just-added` pill style
live once in `web/src/styles.css` (`:root`), since both views use them; split-view layout is in
`web/src/jobs.css`. README "Running the web UI" gains one sentence.

**Decisions and alternatives turned down:**
- The badge is driven by `created_at`, not `date_found`: "added in the last 24 hours" needs a time
  of day, and `date_found` can be edited or backdated.
- It marks every job inserted in the last 24 hours, not only job-search imports. No field records
  how a job was added; a `source` column would be a separate issue.
- A rolling 24-hour window, as the issue says, not "since my last visit". `now` is read once per
  render, and the 30-second auto-refresh re-renders, so a badge clears within about 30s of
  expiring. No extra timer.
- The row date is absolute and compact, not relative ("2d ago"), with the full date as a tooltip.
- The badge text is "Just added", not "New", which is already a status. It's a text pill, so it
  isn't conveyed by colour alone and can't be mistaken for a status dot or the blue selected-row
  bar; it keeps its yellow on a selected row.
- No row background in the table view: the badge is the highlight in both views, so they match.
- No new sort or filter. The table's Found column keeps its raw `YYYY-MM-DD` text and sort.
- `--recent` is defined on `:root` in `styles.css` rather than on `.shell` in `jobs.css`, so the
  variable and pill are defined in exactly one place for both views.

**Verification:** `scripts/test-dates.mjs` (added to `npm test`) covers `isRecentlyAdded`
(1 minute, 23h59m, exactly 24h, 3 days, 1 hour in the future, missing/empty/unparseable) and
`formatShortDate` (current year, another year, empty, unparseable, no UTC off-by-one in several
timezones). `npm ci`, `npm run build` and `npm test` were run in the build environment: the build
succeeds and all tests pass (test-auth 150/150, test-dates all passed). The spec's manual checks
1–6 need a browser and have not been run; check row height at 1400px first (`.job-side` uses
`line-height: 1.2` to keep a badged row near the 95px minimum). No UI tests were added because the
repo has no UI test harness.
