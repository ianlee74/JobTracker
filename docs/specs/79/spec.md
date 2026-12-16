---
issue: 79
type: Feature
risk: low
files_touched:
  - web/src/constants.js
  - web/src/JobBrowser.jsx
  - web/src/JobTable.jsx
  - web/src/jobs.css
  - web/src/styles.css
  - scripts/test-dates.mjs
  - package.json
  - README.md
  - docs/decisions/0079-date-found-and-just-added.md
---

# Spec — #79 Show date found on the jobs list

## Goal
In the split-view jobs list (the default "Jobs" page), each row shows when the job was found.
Jobs added to the database in the last 24 hours carry a "Just added" badge in both the split
view and the table view, so new arrivals (usually from scheduled job-search runs) stand out.

## Scope
- The split-view list rows (`.job-item` in `web/src/JobBrowser.jsx`, around line 196) show a
  compact found date.
- Split-view rows and table-view rows (`web/src/JobTable.jsx`, `mainRow` around line 599) show a
  "Just added" badge when `created_at` is less than 24 hours old.
- Two pure helpers in `web/src/constants.js`, plus a small node test for them.
- Styles in `web/src/jobs.css` (split view) and `web/src/styles.css` (table view).
- One README sentence and a decision record (following #74's precedent).

## Non-goals
- No server, schema or API changes. `listJobs` already returns `created_at` and `date_found`.
- No record of *how* a job was added. The badge means "inserted in the last 24 hours", so jobs
  added by hand, through MCP or by `import-html` get it too. Marking only job-search imports would
  need a new `source` column (a separate issue).
- No "since my last visit" tracking.
- No new sort or filter. The existing "Found" sort (`date_found`) and the date filters in
  `App.jsx` are unchanged. No "Just added" filter.
- The table's Found column keeps its raw `YYYY-MM-DD` text. The badge is added next to it.
- The detail pane's "Found" fact is unchanged.

## Behaviour

### Helpers (`web/src/constants.js`)
- `formatShortDate(value)` takes a `YYYY-MM-DD` (or ISO-prefixed) string and returns `"Dec 14"`,
  or `"Dec 14, 2025"` when the year isn't the current year. It parses the date parts as a *local*
  date, the same way `formatWhen` does, so there's no off-by-one from UTC. It returns `''` for
  empty input and the input unchanged when it can't be parsed.
- `RECENT_JOB_HOURS = 24`.
- `isRecentlyAdded(job, now = Date.now())` returns true when `job.created_at` parses with
  `Date.parse` (it is UTC with a `Z` suffix, so don't use `formatWhen`'s regex, which drops the
  zone) and `now - created < 24h`. It returns false when `created_at` is missing or unparseable.
  A `created_at` in the future (clock skew) counts as recent.

### Split-view row (`JobBrowser.jsx`)
- The `.job-stage` span moves into a new right-hand wrapper `<span className="job-side">`.
  Holding:
  1. `.job-stage`, unchanged.
  2. `<time className="job-found" dateTime={job.date_found} title={'Found ' + job.date_found}>`
     with `formatShortDate(job.date_found)`. It isn't rendered when `date_found` is empty.
  3. When `isRecentlyAdded(job, now)`: `<span className="just-added" title={'Added ' + <local
     date and time of created_at>}>Just added</span>`.
- `now` is read once per render of `JobBrowser` (`const now = Date.now()`). The list re-renders on
  the 30-second auto-refresh (`App.jsx` calls `setJobs` on every refresh), so a badge disappears
  within about 30 seconds after its job turns 24 hours old. No extra timer.
- The row button keeps its `title` (`#id · title · company`). Hovering the date or badge shows that
  element's own `title`, because the innermost title wins.
- The row's accessible name gains "Dec 14" and "Just added" as text, so the badge isn't
  conveyed by colour alone.

### Table view (`JobTable.jsx`)
- In the Found cell (`td.cell-date`), the badge `<span className="just-added">Just added</span>`
  (same title as above) goes under the date when `isRecentlyAdded(job)`. The cell still sorts by
  `date_found`.
- No row-level background. The badge is the highlight in both views, so they match. Wide mode's
  two rows (`main-row` with `rowSpan` cells and `note-row`) need no change, because the badge lives
  in the `rowSpan` Found cell.

### Layout per breakpoint (`jobs.css`)
- **> 1390px:** grid `auto | 1fr | auto`. `.job-side` is the third column: a column flex,
  right-aligned, `gap: 4px`. The stage sits on top and the date and badge below in muted 14px text.
- **≤ 1390px:** `.job-side` takes over the existing `.job-stage { grid-column: 2 }` rule (row 2
  under the title), as a row flex with `flex-wrap: wrap; gap: 4px 12px`, so it reads as
  "● Applied  Dec 14  [Just added]" at 13px.
- **≤ 1000px / ≤ 820px:** the same as ≤ 1390px, at the existing 14px font sizes. Wrapping keeps it
  within the narrow list.

### Badge look
- A small pill: `font-size: 12px; font-weight: 600; padding: 1px 8px; border-radius: 999px`.
  Dark text (`#10223a`) on a new `--recent: #ffd166` (warm yellow) background.
- Distinct from the selected row (a blue `--highlight` inset bar and `--active-bg` fill), from the
  status dots (small circles, not text pills), and from the "New" status (its text says
  "Just added", not "New").
- On a selected row the pill keeps its colours.

## Edge cases
| Case | Result |
|---|---|
| `created_at` missing or unparseable (old rows) | No badge |
| `created_at` exactly 24h old or older | No badge (strictly less than 24h) |
| `created_at` in the future | Badge |
| Backdated `date_found` with a fresh `created_at` (e.g. `import-html` or an MCP add with an old date) | Badge shows. Intended: the badge is about when the job was added. |
| `date_found` today but `created_at` older (edited) | No badge |
| `date_found` empty | No date element. The badge can still show. |
| `date_found` in another year | "Dec 14, 2025" |
| Timezones | `date_found` is shown as the calendar date stored. `created_at` is compared as an absolute instant. |
| A tab left open past the 24h mark | The badge clears on the next auto-refresh render (≤ 30s) |
| A bulk import of many jobs | All are badged for 24h. Accepted. |

## Tests
There is no UI test harness, and `npm test` runs only `scripts/test-auth.mjs`.
- **New `scripts/test-dates.mjs`** (node, `node:assert`, imports `web/src/constants.js`, which has
  no imports of its own). It covers:
  - `isRecentlyAdded`: 1 minute old → true; 23h59m → true; exactly 24h → false; 3 days → false;
    1 hour in the future → true; missing, `''` or `'garbage'` → false. It uses a fixed `now`.
  - `formatShortDate`: the current year gives "Mon D"; another year adds the year; `''` → `''`;
    unparseable input comes back unchanged; `2026-03-01` gives "Mar 1" in any local timezone.
- **`package.json`:** `"test"` becomes `node scripts/test-auth.mjs && node scripts/test-dates.mjs`.
- **`npm run build`** succeeds.
- **Manual checks** (`npm start`, open http://localhost:7080):
  1. Every split-view row shows a date. Hovering it shows "Found YYYY-MM-DD".
  2. Add a job. It shows "Just added" in the split view and in the table view's Found cell.
     Hovering the badge shows the local added time.
  3. Change a job's `created_at` in the DB to 25 hours ago. Within 30s the badge is gone.
  4. Select a badged row. The blue selected bar and the yellow pill are both visible and
     distinct.
  5. At 1400, 1300, 900 and 400px widths the date and badge sit as described and don't overflow.
  6. The "Found" sort in both directions and the date filters return the same results as before.

## Risks
- **Meaning drift.** The owner asked to spot *automatically imported* jobs. The badge also marks
  jobs added by hand in the last 24h. This is documented, and a `source` column is the follow-up
  if it matters. (Low.)
- **Row density.** The date adds a line in the right column on wide screens. It must not push the
  row past its current `min-height: 95px`. Check at 1400px. (Low.)
- **Colour choice.** `--recent` is new. The owner may want another colour. It's one variable to
  change. (Low.)
- **Uncommitted owner edits.** The owner's main checkout has uncommitted edits to `JobTable.jsx`,
  `styles.css` and `constants.js`. The change is small and additive, so merge conflicts should be
  minor. (Low.)
