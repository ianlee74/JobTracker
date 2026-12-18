# Design — #85

## Screens and states

### Job detail, Documents tab: no documents yet
```
Overview   Documents   Interviews
─────────────────────────────────
Application documents
No resume or cover letter attached.

Generate a tailored resume and cover letter
Special instructions for this application (optional)
┌───────────────────────────────────────────────────────┐
│ e.g. Lead with the platform-migration work; play down │
│ the management years; …                               │
│                                                       │
└───────────────────────────────────────────────────────┘
Anything you want steering these documents: what to emphasize or leave
out, tone, a project to foreground, what a recruiter told you. It shapes
how the documents are written and is never pasted into them. Leave blank
to use the standard instructions alone.

[Generate documents]   [Upload document]
```
- The textarea uses the tab's note style (card background, 17px body font, 8px radius), full width.
- The hint is muted, smaller text.
- No Cancel button: there's nothing to close.

### Documents tab: states
| State | Sub-heading | Textarea | Primary button |
|---|---|---|---|
| Nothing attached | **Generate a tailored resume and cover letter** | enabled | **Generate documents** |
| Resume only | **Generate the missing cover letter** | enabled | **Generate cover letter** |
| Cover letter only | **Generate the missing resume** | enabled | **Generate resume** |
| Starting (resume re-sync, maybe a browser permission prompt) | as before | disabled, keeps the text | **Generating…** (disabled) |
| Generating | as before it started | disabled, keeps the text | **Generating…** (disabled) |
| Both attached | hidden | hidden | **Documents ready** (disabled) |
| Generation failed | as before | enabled, keeps the text | as before; error banner at top of the page |

The tab label stays **Documents •** when any document exists and **Documents …** while generating.

### Job detail: status New → Interested
Picking **Interested** in the status drop-down of a **New** job switches the tabs to
**Documents** once the change saves. Nothing else on the page changes. On a phone (detail pane
open) it behaves the same.

### Jobs page, split view: list row
Wide (> 1390px):
```
[logo]  Senior Platform Engineer              ● Interested
        Acme · $180k–$210k                         Dec 14
                                           [✓ Docs ready]
```
Narrower (≤ 1390px):
```
[logo]  Senior Platform Engineer
        Acme · $180k–$210k
        ● Interested   Dec 14   [Just added]   [✓ Docs ready]
```
- **✓ Docs ready** pill: green (`#4ade80`), dark text, same size and shape as **Just added**.
  Hovering shows **Resume and cover letter ready — time to apply**.
- Shown only for **New** and **Interested** jobs with both a resume and a cover letter, and not
  while documents are generating. Same colours on the selected row.

### Jobs page, table view
Unchanged: the ✨ button still opens the **Generate …** dialog; no Docs ready pill.

## User docs
`README.md`, document-generation section ("Generate from the ✨ button on any job row…"):
- Generation can start from the job's **Documents** tab, which has the special-instructions box and
  the Generate button inline; the table view's ✨ button opens a dialog for them.
- Changing a job from New to Interested opens its Documents tab.
- The jobs list marks a New or Interested job **Docs ready** once it has both a resume and a cover
  letter.
