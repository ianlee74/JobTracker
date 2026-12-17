# 0083 — Done button for applied status (#83)

**Built:** the **Done** button in the Application details editor (`AppliedDetails`, `web/src/JobTable.jsx`), which opens when a job is set to Applied, now has `className="primary-btn applied-done-btn"`, so it is filled with `var(--primary)` and has white text. Its click behaviour (`flush()`, `setOpen(false)`, `onDone(job.id)`) is unchanged. `AppliedDetails` is shared, so the jobs table row and the detail view's Overview both change. In `web/src/styles.css`, `.applied-done-btn` keeps only right alignment and a compact size (5px 14px, 12px text, 6px radius). Its border, card background, muted colour and hover colour rule are gone. `web/src/jobs.css` adds `.job-detail .applied-done-btn { font-size: 14px; padding: 7px 16px; }` to match the detail view's 15px inputs.

**Decisions and alternatives turned down:**
- Reuse the existing `.primary-btn` rather than give `.applied-done-btn` its own primary colours. Colour, hover (0.9 opacity) and cursor then follow the theme like every other primary button, including the planned light theme (#78). No new colours or variables.
- The size override works because `.applied-done-btn` is declared after `.primary-btn` with the same specificity. Moving either rule would break it.
- Compact size in the table (smaller than a standard primary button) so the filled button fits the dense cell. A larger size only in the detail view.
- Done is primary every time the editor is open, not only when the status-change prompt opens it. Done does the same thing either way, and one style keeps the component simple. This was the spec's default for an open question the owner didn't answer.
- No scrolling to or focusing of the form after the change to Applied. The issue asked only for styling; this could be a follow-up. It was also an unanswered open question, so the spec's default applies.
- The collapsed summary button, the rejection-reason editor and the README are unchanged.

**Verification:** none run. `node_modules` was missing and installing it wasn't allowed, so `npm test` failed (ERR_MODULE_NOT_FOUND for `@anthropic-ai/sdk`) and `npm run build` failed (`vite` not found). Neither failure comes from this change. The spec's manual browser checks were not done: save/collapse/reopen, the filtered view releasing the row, the summary unchanged, widths of 1400/900/400px, and the light theme if #78 is merged. No UI tests were added because the repo has no UI test harness.
