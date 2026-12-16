# Plan — #74

1. **Add the link in `Detail`** (`web/src/JobBrowser.jsx`)
   - Right after the closing `</dl>` of `dl.facts` and before `<div className="detail-tabs">`,
     add the `posting-cta` anchor from spec.md (Icon `link` + "View job posting & apply ↗",
     `target="_blank"`, `rel="noopener noreferrer"`). Render it only when `posting` is truthy.
   - Reuse the existing `posting` const. Don't change the other three posting links.
   - Check: `npm run build` succeeds. In the split view the link appears under the facts for a job
     with a URL and is absent for a job without one.

2. **Style it** (`web/src/jobs.css`)
   - Add `.posting-cta` (outlined primary button, inline-flex, gap 8px, padding ~10px 16px,
     radius 8px, weight 600, margin 0 0 20px, no underline). Add `:hover` and `:focus-visible`
     (filled primary, white text, visible outline).
   - Inside the existing `@media (max-width: 820px)` block, add
     `.posting-cta { display: flex; justify-content: center; }`.
   - Check: wide and ≤820px windows look right. Tab focus shows a ring. It doesn't collide with
     `.facts` bottom margin or `.detail-tabs`. Adjust `.facts` margin only if the spacing doubles.

3. **Document it** (`README.md`)
   - In "Running the web UI", add one sentence: selecting a job opens its details, and
     **View job posting & apply ↗** under the salary/level/category facts opens the original
     posting in a new tab.
   - Check: the README reads correctly.

4. **Verify end to end**
   - `npm run build` and `npm test`.
   - Run the manual checks in spec.md "Tests that prove it" (http URL, file URL, empty URL, all
     three tabs, ≤820px, keyboard, existing title/icon/menu links).
