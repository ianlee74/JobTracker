# Design — #79

## Screens and states

### Jobs page, split view: list row
Wide (> 1390px): three columns.
```
[logo]  Senior Platform Engineer               ● Applied
        Acme · $180k–$210k                       Dec 14
                                           [Just added]
```
- The right column, top to bottom: the stage (unchanged), the found date, then the "Just added"
  pill (only when the job was added in the last 24 hours).
- The date is muted text. Hovering it shows **Found 2026-12-14**.
- A date in another year reads **Dec 14, 2025**.

Narrower (≤ 1390px, including mobile at ≤ 820px): the right column wraps onto a line under the
title.
```
[logo]  Senior Platform Engineer
        Acme · $180k–$210k
        ● Applied   Dec 14   [Just added]
```

States:
| State | Row shows |
|---|---|
| Normal | Stage and date |
| Added < 24h ago | Stage, date and the **Just added** pill |
| Selected | The existing blue inset bar and fill. The pill keeps its yellow fill. |
| No found date | Stage only, plus the pill if recent |

**Just added** pill: yellow (`#ffd166`), dark text, 12px semibold, fully rounded. Hovering it
shows **Added Dec 16, 9:05 AM** (local time).

### Jobs page, table view: Found column
```
Found
2026-12-14
[Just added]
```
The pill sits under the date in the Found cell, with the same look and tooltip as in the split
view. Nothing else in the table changes.

## Labels
- `Just added`: the badge text. It deliberately isn't "New", which is a status.
- `Found YYYY-MM-DD`: the tooltip on the row date.
- `Added <Mon D, h:mm AM>`: the tooltip on the badge.

## User docs
`README.md`, "Running the web UI": after the sentence about the posting button, add:

> Each job in the list shows the date it was found, and jobs added in the last 24 hours (for
> example by a scheduled job search) carry a yellow **Just added** badge in both the list and table
> views.
