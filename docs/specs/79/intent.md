# Intent — #79 Show date found on the jobs list

Source: the `<!-- sdlc:intent -->` comment on ianlee74/JobTracker#79. Nobody has answered its open
questions in the issue yet. They are settled below by the checkout or by defaults that the owner
can overrule.

## Summary
Show each job's "date found" in the main jobs list. Also highlight jobs added in the last 24 hours,
so jobs imported automatically by scheduled job-search runs stand out.

## Type
Feature. It adds information and a visual cue. Nothing is broken.

## Problem
The owner wants to see when each job was found without opening it, and to spot new arrivals at a
glance.

- The split-view list (`web/src/JobBrowser.jsx`, the default "Jobs" view) shows title, company,
  salary and stage in each `.job-item` row, but no date. The found date appears only in the detail
  pane ("Found", via `formatWhen`).
- The table view (`web/src/JobTable.jsx`) already has a sortable "Found" column.
- Neither view marks recently added jobs.

Data: `jobs.date_found` is a date only (YYYY-MM-DD). It defaults to today and can be edited or
backdated. `jobs.created_at` is a UTC ISO timestamp set on insert. `listJobs` returns `jobs.*`, so
the client already receives both.

## Acceptance
- Every row in the split-view jobs list shows its found date in a compact form, with the full date
  as a tooltip.
- Jobs whose `created_at` falls within the last 24 hours get a clear highlight. It doesn't depend
  on status, and it can't be confused with the "New" status label or the selected-row style.
- The highlight works the same in table view and split view.
- Sorting and filtering by date keep working.
- Fine on narrow and mobile layouts.

## Open questions, as settled for this spec
| Question | Answer used | How it was settled |
|---|---|---|
| Is the split-view redesign uncommitted? | No. `JobBrowser.jsx` and `jobs.css` are tracked on `main` (#74, #76). This builds on them. | Settled by the checkout |
| Which field drives the 24h highlight: `created_at` or `date_found`? | `created_at`. "Added in the last 24 hours" needs a time of day, and `date_found` can be backdated. | Default, owner can overrule |
| Mark only jobs imported by job search? | No. No field records how a job was added. This is a non-goal. A "source" column would be a separate issue. | Default, owner can overrule |
| A rolling 24h window or "since my last visit"? | A rolling 24 hours, as the issue says. | Default, owner can overrule |
| A relative ("2d ago") or absolute date in the row? | Absolute and compact ("Dec 14", plus the year when it isn't this year), with the full date as a tooltip. | Default, owner can overrule |
