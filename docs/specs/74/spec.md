---
issue: 74
type: Feature
risk: low
files_touched:
  - web/src/JobBrowser.jsx
  - web/src/jobs.css
  - README.md
---

# Spec — #74: Add a more obvious link to the job description and application

## Goal
In the job detail view, a reader should see at a glance how to open the full job description and
apply. To do that, add a prominent, labelled, button-styled link to the job's posting below the
job's facts.

## Scope
- `web/src/JobBrowser.jsx`, `Detail` component: render one new link between `</dl>` (the `facts`
  grid) and `<div className="detail-tabs">`.
- `web/src/jobs.css`: styling for the new link (class `posting-cta`), including the ≤820px layout.
- `README.md`: one sentence in "Running the web UI" saying where the posting link is.

## Non-goals
- No new data. A job has a single `url` and no separate application URL or description text.
- No change to the table view (`web/src/JobTable.jsx`), the company page, or the Interviews page.
  Their title links stay as they are.
- The existing posting links stay: the job-title `h2` link, the small link icon next to the
  company name, and "Open posting" in the ⋯ menu.
- No server or API changes.

## Behaviour
- When `job.url` is non-empty, `Detail` renders, right after `dl.facts`:
  ```jsx
  {posting && <a className="posting-cta" href={posting} target="_blank" rel="noopener noreferrer"
    title="Open the original job posting to read the full description or apply">
    <Icon name="link" />View job posting &amp; apply ↗</a>}
  ```
  `posting` is the existing `job.url && jobHref(job.url)` (line 102). It is reused unchanged, so
  local `file:` postings go through `/api/local-file` just like the title link.
- The link sits outside the tab panels, so it is visible on Overview, Documents and Interviews.
- When `job.url` is empty or missing, nothing is rendered. There is no disabled placeholder.
- Look: an outlined button. It has a primary-coloured border and text, 8px radius, padding about
  10px 16px, font-weight 600, inline-flex with an 8px gap between icon and label, a margin of
  0 0 20px, and no underline. On hover/focus-visible it gets a filled `var(--primary)` background
  with white text, and a visible focus outline. It is outlined rather than filled so it doesn't
  compete with the status picker. At ≤820px it is full-width (`display: flex;
  justify-content: center`) so it is an easy tap target.
- Keyboard: it's a normal `<a>`, so Tab reaches it after the Level select (admin) or the facts,
  and before the tabs. Enter opens it.

## Edge cases
- **No URL**: the link is hidden. The title renders as plain text (unchanged).
- **`file:` URL** (uploaded or local posting): `jobHref` rewrites it to
  `/api/local-file?url=…`, and it opens in a new tab like the title link.
- **Very long label on narrow screens**: the label is short and fixed. At ≤820px the button is
  full-width, so it never overflows.
- **Switching jobs**: `posting` is derived per render from `job`, so the link always points at
  the selected job.
- **Not Interested notice / admin vs. non-admin**: no interaction. The link shows for every user
  who can see the job.

## Tests that prove it
The repo has no UI test harness (`npm test` runs only `scripts/test-auth.mjs`), so checks are a
build plus manual verification:
1. `npm run build` succeeds.
2. `npm test` still passes (regression only).
3. Manual, `npm run dev` or `npm start`, wide window (split view):
   - Select a job with an http(s) URL. "View job posting & apply ↗" appears under
     Salary/Level/Category/Found and above the tabs. Clicking it opens the posting in a new tab.
     The opener is not exposed: inspect `rel="noopener noreferrer"` and `target="_blank"`.
   - Switch to the Documents and Interviews tabs. The link stays visible.
   - Select a job whose posting is an uploaded/local file. The link opens it through
     `/api/local-file`.
   - Select (or temporarily create) a job with an empty URL. No link renders, and the layout
     has no gap.
   - The title link, link icon and ⋯ → "Open posting" still work.
4. Manual, window ≤820px: open a job from the list. The button is full-width under the facts,
   and "Back to jobs" and the tabs are unaffected.
5. Keyboard: Tab reaches the button, it shows a focus ring, and Enter opens the posting.

## Risks
- **Low overall.** It is one additive element with no data or API change.
- **Visual weight**: a strong button could clash with the status picker or crowd the facts.
  Mitigated by the outlined style. The owner may want a different label or a filled style after
  seeing it.
- **Redundancy**: there are now four routes to the same URL. This is accepted per the intent,
  and the extra links can be removed later if the owner wants a cleaner header.
