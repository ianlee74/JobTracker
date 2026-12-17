# Design — #83

## Screens and states

### Jobs table: status cell, after setting a job to Applied
```
● Applied ▾
[ Proposed salary (if asked)                      ]
[ Application notes — anything worth remembering  ]
[ in an interview                                 ]
                                          [ Done ]   ← filled primary blue, white text
```
- Before: Done was a small outlined button with muted grey text on the card background.
- After: Done is filled with the theme's primary colour (`--primary`), white bold text, a compact
  5px × 14px, 12px text, still right-aligned under the notes.

### Job detail view (split view): Overview → Application details
```
👤 Referred by
   …
📝 Application details
   [ Proposed salary (if asked)                    ]
   [ Application notes — anything worth …          ]
                                        [  Done  ]   ← filled primary, 14px text
```
- Same look as the table, slightly larger (7px × 16px, 14px text) to match the detail view's
  15px inputs.

### States
| State | What shows |
|---|---|
| Editor open (from the status-change prompt) | Inputs and the primary **Done** button |
| Editor open (reopened from the summary) | Same — Done is primary every time the editor is open |
| Done hovered | Primary button at 0.9 opacity |
| Editor closed | The summary button, unchanged: **+ Application details**, or **Asked $…** / **📝 …** |

## Labels
- Button: **Done** (unchanged).
- Input placeholders and summary text: unchanged.

## User docs
No change. README.md:102 already says the prompt opens under the status after the change and
"collapses to a one-line summary when you click Done", which is still accurate.
