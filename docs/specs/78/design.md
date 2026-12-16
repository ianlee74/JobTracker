# Design for #78: Add a light theme

## Where it appears

Settings (⚙ in the left rail footer, admins only today) → the first section of the dialog, above **Person name**. The section is its own component (`ThemePicker`) so it moves as one piece into the Settings page planned in #77.

## The control

```
Appearance
Theme
  ( ) Match system
  ( ) Light
  (•) Dark
Applies right away and is remembered in this browser.
```

- Section heading: **Appearance**
- Radio group legend: **Theme**
- Options, in this order: **Match system**, **Light**, **Dark**
- Hint (muted, the existing `settings-hint` style): "Applies right away and is remembered in this browser."
- When **Match system** is selected, the hint adds the current result: "Applies right away and is remembered in this browser. Your system is using Dark right now." (or "Light"), and updates live when the OS changes.
- Laid out as three inline pill-style radio buttons on wide screens, stacked on narrow ones; keyboard: arrow keys move between options, focus ring uses `--highlight`.

## States

| State | What the user sees |
|---|---|
| Nothing saved yet | **Match system** selected; app shows the OS theme. |
| Light / Dark selected | That option selected; app in that theme regardless of the OS. |
| Storage unavailable | Picker still works for this visit; next visit starts on Match system. No error shown. |
| Settings still loading the person's data | The theme section is already usable (it doesn't depend on the API). |
| After Cancel | The theme stays as picked; only the person's fields are discarded. |

## Look of each theme

- **Dark:** unchanged from the current Midnight/Indigo design.
- **Light:** pale blue-grey page (`#f4f7fb`), white cards and job list, light blue-grey rail, dark navy text and headings, the same blue primary buttons, darker versions of the status colours so they read on white. Company logos stay on their white tile, with a thin border so the tile shows on a white card.

## User docs change

README, in the section that introduces Settings, add:

> **Theme.** Settings ⚙ → Appearance lets you pick **Match system**, **Light** or **Dark**. The choice applies immediately and is saved in your browser (each browser keeps its own). Match system follows your operating system's light/dark setting, including when it changes while JobTracker is open.
