# Intent — #74: Add a more obvious link to the job description and application

Source: the `<!-- sdlc:intent -->` comment on ianlee74/JobTracker#74. Nobody has answered its open
questions, so the defaults below were chosen by the spec writer.

## Summary
Add a clearly visible link to the original job posting (job description / application page)
underneath the job details area. That way you don't have to know the job title is a link.

## Type
Feature. The posting link already exists and works (title link, small link icon, "Open posting" in
the ⋯ menu). The issue asks for a more obvious way to reach it.

## Problem
In the job detail view you can reach the original posting only through:
- the job title, which is styled as a heading,
- a small icon button next to the company name,
- a menu item behind "⋯".

None of these looks like a call to action. Jobs store only a `url` and no description text, so
"job description area" means the job's detail view.

## Acceptance
- The job detail view shows a clearly labelled, button-like link to the posting under the details
  area. You can see it without opening a menu.
- It opens `jobHref(job.url)` in a new tab with `rel="noopener noreferrer"`.
- It is hidden when the job has no URL.
- The existing title link keeps working.
- It works in both the split view and the narrow/mobile detail view.

## Open questions → defaults adopted
| Question | Default |
|---|---|
| Where does it go? | Directly under the facts grid (`dl.facts`) and above the tabs, so it shows on every tab. |
| One link or two? | One link, **"View job posting & apply ↗"**. Only one URL is stored per job. |
| JobBrowser redesign, JobTable row, or both? | The `JobBrowser` `Detail` view. The redesign has since been merged to `main` (PR #73), so it is the live detail view. The table view's title link stays as it is (non-goal). |
| Keep the small link icon and the "Open posting" menu item? | Yes, keep both. They cost nothing. |
