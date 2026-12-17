---
issue: 83
type: Feature
risk: low
files_touched:
  - web/src/JobTable.jsx
  - web/src/styles.css
  - web/src/jobs.css
---

# Spec — #83 Done button for applied status

## Goal
The **Done** button in the open Application details editor (shown when a job is set to Applied)
looks like a primary action: filled with the theme's primary colour and white text, so users see
that they should fill in the form and press Done.

## Scope
- `web/src/JobTable.jsx`, `AppliedDetails` (Done button, line 277–287): the button gets the existing
  `primary-btn` class alongside `applied-done-btn`.
- `web/src/styles.css`, `.applied-done-btn` (lines 487–499): keep only what is specific to this
  placement (right alignment and a compact size); drop the secondary look (border, card background,
  muted colour, the hover colour rule) so `.primary-btn` supplies colour, hover and cursor.
- `web/src/jobs.css`: one rule sizing Done in the job detail view to match that view's larger inputs.
- Because `AppliedDetails` is shared, the change applies to both the jobs table row
  (`JobTable.jsx:653`) and the detail view's Overview (`JobBrowser.jsx:79`).

## Non-goals
- No change to what Done does: it still calls `flush()`, `setOpen(false)` and `onDone(job.id)`.
- Done is primary every time the editor is open, whether it opened from the status-change prompt or
  the user reopened it from the summary. No `prompt`-dependent styling.
- No scrolling to, or focusing of, the form after the status change (possible follow-up issue).
- The collapsed summary button (`.applied-summary`) is unchanged.
- The rejection-reason editor and other Done-like buttons are unchanged.
- No new colours or theme variables; no server, API or data changes.
- No README change: README.md:102 already says the prompt "collapses to a one-line summary when you
  click Done", which stays true.

## Behaviour

### Markup (`JobTable.jsx`)
```jsx
<button type="button" className="primary-btn applied-done-btn" onClick={…unchanged…}>Done</button>
```
Label stays **Done**. `type="button"` stays.

### Styles (`styles.css`)
`.applied-done-btn` is declared after `.primary-btn` with the same specificity, so its properties win
where both set them. It becomes:
```css
.applied-done-btn {
  align-self: flex-end;
  padding: 5px 14px;
  border-radius: 6px;
  font-size: 12px;
}
```
and the `.applied-done-btn:hover { color: var(--text); }` rule is removed. Result:
- background `var(--primary)`, `color: white`, `border: none`, `font-weight: 600`,
  `font-family: inherit`, `cursor: pointer` and hover `opacity: 0.9` all come from `.primary-btn`;
- it stays right-aligned in the `.applied-wrap` column, and is a little larger than before
  (3px 10px / 11px → 5px 14px / 12px) but smaller than a standard primary button (8px 14px / 13px),
  so it fits the compact table cell.

### Detail view size (`jobs.css`)
The detail view raises `.reason-input` to 15px (`jobs.css:191`). Next to it add:
```css
.job-detail .applied-done-btn { font-size: 14px; padding: 7px 16px; }
```
so Done is in proportion with the 15px inputs there. (Like `.settings-page .primary-btn` at
`jobs.css:294`.)

### Theme
Only `var(--primary)` (via `.primary-btn`) and the existing `color: white` of `.primary-btn` are
used. If the light theme (#78) lands and redefines `--primary`, Done follows it like every other
primary button.

## Edge cases
| Case | Result |
|---|---|
| Status changed to Applied (prompt opens the editor) — table row | Done is primary, right-aligned under the notes |
| Status changed to Applied — detail view Overview | Done is primary, sized for the detail view |
| User reopens the editor from the summary | Done is primary (same style) |
| Editor collapsed | Summary button looks exactly as before; no Done shown |
| Job in Interviewing/Offer etc. with details, editor reopened | Done is primary |
| Hover | Opacity 0.9 (primary hover), no colour swap |
| Keyboard focus | Browser default focus ring, as for other `.primary-btn` buttons |
| Narrow/mobile widths | Button stays right-aligned in the column; no overflow |
| Pressing Done | Saves pending salary/notes, collapses to the summary, filtered views release the row — as before |

## Tests
There is no UI test harness; `npm test` runs `scripts/test-auth.mjs` and `scripts/test-dates.mjs`,
which this change doesn't touch.
- `npm test` still passes.
- `npm run build` succeeds.
- Manual checks (`npm start`, http://localhost:7080):
  1. Table view: change a job's status to Applied. The editor opens with Done filled in the primary
     blue, white text, right-aligned. Hover dims it slightly.
  2. Type a salary and notes, press Done. The editor collapses to "Asked $… 📝 …"; reload shows the
     values were saved. In a status-filtered view the row is released as before.
  3. Click the summary to reopen. Done is primary again.
  4. Split view: select a job, change status to Applied. In Overview → Application details, Done is
     primary and in proportion with the 15px inputs.
  5. The collapsed summary looks unchanged in both views.
  6. Check at ~1400px, ~900px and ~400px widths: no overflow, Done right-aligned.
  7. If #78 (light theme) is merged, repeat 1 and 4 in the light theme.

## Risks
- **Visual weight in the table.** A filled button in a dense table cell is more prominent; that's
  the point, but it may look heavy. The compact padding keeps it small. (Low.)
- **Cascade order.** The override relies on `.applied-done-btn` being declared after `.primary-btn`
  in `styles.css` (it is: 487 vs 258). Moving either rule could change the result. (Low.)
- **Open-question defaults.** The owner didn't answer the two open questions; the spec chose
  "always primary" and "no scrolling". Either is easy to change on review. (Low.)
- **Light theme (#78).** `.primary-btn` uses `color: white`; if the light theme picks a pale
  `--primary`, contrast is a #78 concern shared by all primary buttons. (Low.)
