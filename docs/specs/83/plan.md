# Plan — #83 Done button for applied status

1. **Add the primary class to Done.**
   File: `web/src/JobTable.jsx` (`AppliedDetails`, the Done button around line 279).
   Change `className="applied-done-btn"` to `className="primary-btn applied-done-btn"`. Leave the
   `onClick` (`flush(); setOpen(false); onDone(job.id);`), `type` and label as they are.
   Check: `git diff` shows only the className change.

2. **Trim `.applied-done-btn` to placement and size.**
   File: `web/src/styles.css` (lines 487–499).
   Replace the rule with `align-self: flex-end; padding: 5px 14px; border-radius: 6px;
   font-size: 12px;` and delete `.applied-done-btn:hover { color: var(--text); }`.
   Keep the rule where it is (after `.primary-btn` at line 258) so it wins the cascade.
   Check: in the table view, set a job to Applied — Done is filled primary blue with white text,
   right-aligned, hover dims to 0.9 opacity.

3. **Size Done for the detail view.**
   File: `web/src/jobs.css`, next to `.job-detail .reason-input` (line 191).
   Add `.job-detail .applied-done-btn { font-size: 14px; padding: 7px 16px; }`.
   Check: in the split view, set a job to Applied — in Overview → Application details, Done is
   primary and in proportion with the 15px inputs.

4. **Verify.**
   Run `npm test` and `npm run build`; both pass.
   Do the manual checks in spec.md → Tests (save/collapse/reopen, filtered view releases the row,
   summary unchanged, widths 1400/900/400px, light theme if #78 is merged).
