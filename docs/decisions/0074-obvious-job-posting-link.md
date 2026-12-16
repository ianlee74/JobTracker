# 0074 — A more obvious link to the job posting (#74)

**Built:** in the job detail view (`Detail` in `web/src/JobBrowser.jsx`), an outlined button
"View job posting & apply ↗" sits between the salary/level/category/found facts and the tabs, so
it shows on every tab. It reuses the existing `posting` href (`jobHref(job.url)`), so uploaded or
local `file:` postings go through `/api/local-file`. It opens in a new tab with
`rel="noopener noreferrer"` and is not rendered when the job has no URL. `.posting-cta` in
`web/src/jobs.css` fills with the primary colour on hover/focus, shows a focus ring, and goes
full-width at ≤820px. README "Running the web UI" gains one sentence about it.

**Decisions and alternatives turned down:**
- Placement under the facts and above the tabs, not inside the Overview tab, so it is visible
  whichever tab is open. Jobs store no description text, so "under the job description area"
  was read as "under the job details".
- One link, not separate "description" and "apply" links: a job stores only one `url`.
- Outlined rather than filled, so it doesn't compete with the status picker.
- Hidden (no disabled placeholder) when there is no URL.
- Kept the title link, the small link icon and ⋯ → "Open posting"; removing them was not asked
  for. Four routes to one URL is accepted redundancy.
- Only the JobBrowser detail view changed; the table view, company page and Interviews page keep
  their current links. No data, server or API changes.

**Verification:** none yet. Dependencies couldn't be installed in the build environment, so
`npm run build`, `npm test` and the manual checks from the spec still need to be run. No UI tests
were added because the repo has no UI test harness.
