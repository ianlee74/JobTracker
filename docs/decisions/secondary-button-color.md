# Secondary button color

**Built:** the palette has `--secondary`, `--secondary-hover`, `--secondary-border` and `--secondary-text`, in dark and light. `--primary` is for the one main action of a page, form or dialog (`.primary-btn`), such as Save.

- Every other button uses the secondary color: `.clear-btn`, `.add-job-btn`, `.outline-btn`, the thumbs, Filter, Preview digest and the job posting link. `.add-job-btn` was primary, but it stands beside an open job's own form on the Jobs page.
- Choices that are switched on (reason and skill chips, search question answers, view switches) fill with the secondary color, so a picked reason doesn't compete with Save. Choices that are off stay outlined.
- The chosen thumb keeps the secondary fill and gets a `--highlight` ring.
- `test/theme.test.ts` checks that secondary text, and danger text on a secondary button, meet WCAG AA in both palettes.
