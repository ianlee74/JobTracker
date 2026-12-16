# 0079 — Date found and a "Just added" badge on the jobs list (#79)

**Built:** split-view rows (`web/src/JobBrowser.jsx`) gain a right-hand `.job-side` column: the stage, the found date as a compact `<time class="job-found">` ("Dec 14", or "Dec 14, 2025" for another year; tooltip "Found YYYY-MM-DD") and a yellow **Just added** pill when `created_at` is under 24 hours old (tooltip "Added Dec 16, 9:05 AM", local). At ≤1390px the column wraps onto a row under the title. The table view (`web/src/JobTable.jsx`) shows the same pill under the date in the Found cell. Helpers `formatShortDate`, `RECENT_JOB_HOURS`, `isRecentlyAdded` and `addedTitle` live in `web/src/constants.js`. README gains one sentence.

**Decisions and alternatives turned down:**
- Badge driven by `created_at`, not `date_found`: "last 24 hours" needs a time of day, and `date_found` can be edited or backdated.
- It marks every job inserted in the last 24h, not only automatic imports. Nothing records how a job was added; a `source` column would be a separate issue.
- A rolling 24-hour window, as asked, not "since my last visit". `now` is read once per render and the 30s auto-refresh re-renders, so no extra timer is needed.
- Absolute compact date, not relative ("2d ago"), with the full date in a tooltip.
- Badge text "Just added", not "New" (already a status). A text pill doesn't rely on colour alone and can't be confused with status dots or the blue selected bar; it keeps its yellow on a selected row.
- No row background in the table: the pill is the highlight in both views, so they match.
- No new sort or filter; the table's Found column keeps its raw `YYYY-MM-DD` text and sort. No server, schema or API changes.
- `--recent: #ffd166` and the `.just-added` style are defined once on `:root` in `styles.css`, not on `.shell` in `jobs.css`, because both views use them.
- `.job-side` uses `line-height: 1.2` to keep badged wide rows near the 95px minimum height.

**Verification:** new `scripts/test-dates.mjs`, wired into `npm test`, covers `isRecentlyAdded` (1 minute, 23h59m, exactly 24h, 3 days, future, missing/empty/unparseable/null) and `formatShortDate` (current year, ISO-prefixed, other year, empty, null, unparseable, no UTC off-by-one across timezones). `npm ci`, `npm run build` and `npm test` pass (test-auth 150/150, test-dates all passed). The spec's six manual browser checks have not been run; check badged-row height at 1400px first. No UI tests: the repo has no UI test harness.
