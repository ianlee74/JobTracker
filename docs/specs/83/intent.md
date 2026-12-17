# Intent — #83 Done button for applied status

## Summary
When a job's status changes to **Applied**, an Application details form appears (proposed salary
and application notes) with a **Done** button. Since the UI redesign this form sits further down the
job detail view, and Done is styled as a faint secondary button, so users don't notice that they
should fill in the form and press Done. Style Done as a primary button so the next step is obvious.

## Type and rationale
Feature. Done already works: it saves the fields, closes the editor and fires `onDone`. The request
is a visual change to make it easier to find, not a fix for broken behaviour.

## Problem or goal
Make the Done step visually prominent after a job is set to Applied. Done uses `.applied-done-btn`
(`web/src/styles.css:487`): `padding: 3px 10px`, muted border, card background,
`color: var(--text-muted)`. The app already has `.primary-btn` (`styles.css:258`,
`background: var(--primary)`, white text), used e.g. for "Manage interviews" in `JobBrowser.jsx`.
In the redesigned detail view (`Overview` in `JobBrowser.jsx`), Application details comes after
"Referred by" and the stale-applied nudge, so it is easy to miss.

## Affected areas
- `web/src/JobTable.jsx`: `AppliedDetails`, the Done button (line 277). Shared by the table row and
  the detail view.
- `web/src/JobBrowser.jsx`: `Overview` renders `AppliedDetails` with `prompt` set right after the
  status change (no change needed there).
- `web/src/styles.css`: `.applied-done-btn` and `.primary-btn`.

## Acceptance
- After a job is set to Applied, the open Application details editor shows Done as a primary button
  (filled with the primary colour), in both the jobs table row and the job detail view.
- Done still saves salary and notes, closes the editor and fires `onDone`, so filtered views stop
  holding the row.
- The button uses theme variables, so it looks right in the dark theme and in the planned light
  theme (#78) if it lands.
- The collapsed summary button is unchanged.

## Open questions and how the spec settles them
No answers were posted on the issue. The spec takes these defaults; the owner can override them on
the pull request.
1. *Primary only when opened from the status-change prompt, or every time the editor is open?* —
   **Every time the editor is open.** The issue asks for Done to be a primary button, Done does the
   same thing in both cases, and one style keeps the component simple.
2. *Scroll to or focus the form after the change to Applied?* — **Out of scope.** The issue asks
   only for the primary styling. Scrolling or focusing can be a follow-up issue.
