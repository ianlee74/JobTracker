# Design: #108

## Screens
The Pages site (https://ianlee74.github.io/JobTracker/), in two places: the hero and the
"Install JobTracker" section. The buttons are identical in both.

```
[ ⊞  Download for Windows ]   [ (Apple logo)  Download for Mac ]
```

- Icon: 20px square, 10px to the left of the text, vertically centred.
- Windows: the current logo, four equal squares. Mac: the Apple logo.
- One colour, always the same as the button's text.
- Button padding, corners, font and colours are unchanged. Each button is 30px wider.

## States
| State | Label | Icon |
|---|---|---|
| Light mode | Unchanged | White on navy |
| Dark mode | Unchanged | Navy on yellow |
| Hover | Unchanged | Same colour; only the background changes, as now |
| Keyboard focus | Unchanged | Existing outline goes around the whole button |
| No Mac installer found | **Mac version coming soon** | Apple logo stays |
| Lookup failed or no JavaScript | Unchanged | Shown as normal |
| Narrow screen | Buttons stack; a long label may wrap | Keeps its size, centred beside the label |

## Labels
No new or changed labels: **Download for Windows**, **Download for Mac**, **Mac version coming soon**.
Screen readers read only the label.

## User docs
None. The README and in-app help don't describe these buttons.
