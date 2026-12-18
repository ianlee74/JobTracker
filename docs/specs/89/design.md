# Design — #89

The palette stays as it is today (`titlebar.css`: bar `#0b1627`, border `#1c2c45`, 32px high).
"Dr. Skilz" screenshots weren't provided (see `intent.md`), so these designs fix the layout and
labels. The colours can be restyled later without touching behaviour.

## Screens and states

### Title bar: main window, Windows, normal size
```
┌─────────────────────────────────────────────────────────────────────────────────────────┐
│ ☰  ⇤  🐾 JobTracker ············ drag ············ [Update to 1.4.0] (IL) Ian Lee ▾  ⚙  ⛶ │ – □ ✕ │
└─────────────────────────────────────────────────────────────────────────────────────────┘
```
| Control | Icon | Tooltip / accessible name | When shown |
|---|---|---|---|
| Hamburger | `menu` (☰) | **Show navigation** / **Hide navigation** | Not on Settings, not in child windows |
| Collapse rail | `rail-collapse` (⇤) / `rail-expand` (⇥) | **Collapse navigation** / **Expand navigation** | >1130px, rail not hidden, not on Settings |
| Logo + name | hound, "JobTracker" | — | Always |
| Update | text button | "Update to 1.4.0" / "Update after search…" (unchanged) | When an update is ready |
| Person | initials badge + `<select>` | **Show jobs for this person** | When at least one person exists, not in child windows |
| Gear | `settings` (⚙) | **Settings** (pressed while Settings is open) | Not in child windows |
| Full screen | `fullscreen` (⛶) / `fullscreen-exit` | **Full screen** / **Exit full screen** | With the desktop bridge |
| Window buttons | – □/❐ ✕ | **Minimize**, **Maximize**/**Restore**, **Close** (unchanged) | Windows/Linux, with the bridge |

- The icon buttons are 32×32 (the full bar height), with a `#ffffff1a` hover like `.tb-btn`.
  A pressed state (gear while Settings is open, collapse while collapsed) gets a `#174081` fill,
  the rail's current-item blue.
- The person select is at most 180px wide, with an ellipsis. Its dark styling is the same as
  the old rail `.profile`.

### Title bar: full screen
```
│ ☰  ⇤  🐾 JobTracker ··················· (IL) Ian Lee ▾  ⚙  ⛶✕ │ ✕ │
```
- Minimize and maximize are hidden. Close stays. The full-screen icon switches to **Exit full
  screen**. F11 toggles too.

### Title bar: macOS
- 80px left padding for the traffic lights, then ☰ ⇤ and the rest as above. There are no
  custom window buttons.

### Title bar: child job-edit window (`?editJob=`)
```
│ 🐾 JobTracker ······························ ⛶ │ – □ ✕ │
```

### Rail
| State | Width | Shows |
|---|---|---|
| Shown (default) | as today | Nav (Jobs, Companies, Contacts, Searches), Stages with counts, More stages. No brand, no Settings, no person |
| Icons only | 60px | Icons only, centred. Tooltip: "Jobs", "Applied (12)", "All jobs (48)", "More stages" |
| Hidden | 0 | Nothing. Main content fills the window |
| Drawer (≤1130px) | min(285px, 86vw) overlay with shade | Full labels. Opened by ☰. Closed by ☰, the shade, Esc, picking an item, or resizing wider |

Icons-only layout:
```
┌────┐
│ 💼 │  ← Jobs (current: blue fill)
│ 🏢 │
│ 👤 │
│ 🔍 │
│────│
│ ≡  │  ← All jobs (48)
│ ●  │  ← New (5)
│ …  │
│ ⋯  │  ← More stages
└────┘
```

### Settings page (full window)
```
┌ title bar: 🐾 JobTracker ············ (IL) Ian Lee ▾  [⚙ pressed]  ⛶ │ – □ ✕ ┐
├──────────────────────┬─────────────────────────────────────────────────────┤
│ ← Back               │ Profile                                             │
│                      │ These settings apply only to the selected person;  │
│ Settings             │ every person has their own.                         │
│ for Ian Lee          │                                                     │
│                      │ Person name      [______________]                   │
│ PERSON               │ Preferred name   [______________]                   │
│ ▌Profile •           │ Email address    [______________]                   │
│  Job search          │                                                     │
│  Resume & documents  │                                                     │
│                      │ ─────────────────────────────────────────────────── │
│ APP                  │ Unsaved changes   [Discard changes] [Save settings] │
│  AI                  │                                                     │
│  MCP connections     │                                                     │
│  Skills              │                                                     │
│  Data                │                                                     │
│  App                 │                                                     │
└──────────────────────┴─────────────────────────────────────────────────────┘
```
- The left panel is 240px wide on the rail background (`#0e1a2d`). The group headings
  **PERSON** and **APP** use the rail's "Stages" heading style. The current section gets the
  rail's blue `aria-current` fill.
- **•** after a person section name means that section has unsaved edits.
- The Save bar (**Unsaved changes**, **Discard changes**, **Save settings**) sits only on
  Profile, Job search and Resume & documents. It saves all three.
- App sections (AI, MCP connections, Skills, Data, App) show their existing cards and buttons,
  one per page, each saving itself as today.

States:
| State | Left panel | Right panel |
|---|---|---|
| Person selected, loading | as above | "Loading…" |
| Load error | as above | the error banner |
| No person | ← Back, "Settings", the hint "Add a person first — person settings belong to a person.", APP group only | AI |
| Unsaved edits, Back clicked | — | `confirm`: "You have unsaved changes in Settings. Leave without saving?" |
| Window ≤820px | Back and title on top, then the sections as one scrollable row of buttons | Below. The Save bar isn't sticky |

### Job detail ⋯ menu
```
┌──────────────────────┐
│ ⧉ Job #123           │  ← muted; tooltip "Copy job number"
│ Open posting         │
│ Delete job           │  ← red (unchanged)
└──────────────────────┘
```
| State | Row text |
|---|---|
| Idle | **Job #123** |
| After click (1.5s) | **Copied #123** |
| Clipboard failed (1.5s) | **Couldn't copy** |

### Error screen (inside the window, under the title bar)
```
│ title bar (window buttons and full screen still work)                     │
│                                                                            │
│                     Something went wrong                                   │
│   JobTracker hit an error and stopped drawing this page. Your data is      │
│   saved.                                                                   │
│   ┌──────────────────────────────────────────────┐                         │
│   │ TypeError: Cannot read properties of …        │                         │
│   └──────────────────────────────────────────────┘                         │
│                 [Reload]  [Copy details]                                   │
```

### Close with unsaved Settings (native dialog)
"You have unsaved changes in Settings. Leave without saving?" with the buttons **Leave** and
**Stay** (Stay is the default and Esc).

## User docs (README.md)
- Describe the title bar: ☰ shows or hides the navigation, ⇤ collapses it to icons, the person
  selector and ⚙ Settings are at the top right, and ⛶ or F11 toggles full screen.
- Change any wording that sends users to Settings or the person selector "in the rail" so it
  points to the title bar instead.
- The "Settings → AI / Data / App / MCP connections / Job search" references stay as they are.
  Each one now names a page in the Settings section list.
- Add a sentence: if the app ever shows **Something went wrong**, **Reload** brings it back and
  no data is lost.
