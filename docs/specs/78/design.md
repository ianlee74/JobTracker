# Design for #78: Add a light theme

## Where it appears

Rail → **Settings** (admins only) opens the Settings page. A new **Appearance** card sits between **AI** and **Users**, where `SettingsPage.jsx` has the `#78` placeholder comment today. When sign-in is off and there's no Users card, it is the last card above the Save bar. It uses the same `.settings-section` card as the other sections.

## The control

```
┌ Appearance ───────────────────────────────────────────────┐
│ Theme        [ Match system ] [ Light ] [• Dark ]         │
│              Applies right away and is saved in this      │
│              browser only — not per person, and not part  │
│              of Save settings.                            │
└───────────────────────────────────────────────────────────┘
```

- Card heading (`h2`): **Appearance**
- Row label / radio group legend: **Theme**
- Options, in this order: **Match system**, **Light**, **Dark**
- Hint (`settings-hint`): "Applies right away and is saved in this browser only — not per person, and not part of Save settings."
- When **Match system** is selected, the hint adds: "Your system is using Dark right now." (or "Light"). It updates live when the OS changes.
- The options are three pill-style radio buttons in a row (segmented look). The selected pill uses `--nav-active-bg` with `--heading` text, and the others use `--card` with a `--control-border` edge. They stack full width at ≤820px, matching the page's narrow layout.
- Native radio semantics (`<fieldset>`/`<legend>`, `<input type="radio" name="theme">`, visually hidden inside each pill label): arrow keys move between options, and the focus ring uses `--highlight`.

## States

| State | What the user sees |
|---|---|
| Nothing saved yet | **Match system** selected, and the app shows the OS theme. |
| Light or Dark selected | That option is selected, and the app uses that theme whatever the OS says. |
| Theme changed with other edits pending | The other edits and **Unsaved changes** stay as they were. The theme applies at once. |
| Theme changed with no other edits | **Save settings** and **Discard changes** stay disabled, with no **Unsaved changes** marker. |
| After **Discard changes** | Field edits revert. The theme stays as picked. |
| Leaving the page | No prompt about the theme. The existing prompt appears only for unsaved field edits. |
| No person selected | "Add a person first — settings belong to a person." with the Appearance card below it. |
| Loading / load error | "Loading…" or the error banner, with the Appearance card below it. |
| Storage unavailable | The picker still works for this visit, and the next visit starts on Match system. No error is shown. |
| Non-admin user | No Settings page, so the app always follows the OS (Match system). |

## Look of each theme

- **Dark:** unchanged from the current Midnight/Indigo design.
- **Light:** a pale blue-grey page (`#f4f7fb`), white cards and job list, a light blue-grey rail, and dark navy text and headings. Primary buttons keep the same blue with white text. Status colours are darker versions, so they read on white. The "Just added" badge keeps its yellow. Notices and research confidence use dark amber on pale yellow. Company logos keep their white tile, with a thin edge so the tile shows on a white card. Initials marks keep their coloured gradients.

## User docs change

In `README.md`, after the paragraph that introduces the **Settings** page (job search instructions), add:

> **Theme.** Settings → **Appearance** lets you pick **Match system**, **Light** or **Dark**. The choice applies immediately and is saved in your browser, so each browser keeps its own. It isn't a per-person setting and doesn't need **Save settings**. Match system follows your operating system's light/dark setting, including when it changes while JobTracker is open. Users who can't open Settings always get Match system.
