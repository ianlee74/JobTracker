# Design — #77: Settings page

The page sits inside `<main className="secondary">` and uses the same title font and colours as
the other pages (`.secondary h1`/`h2`, `var(--card)`, `var(--line)`, `var(--text-muted)`,
`var(--primary)`). It uses no fixed colours, so #78's light theme applies through the variables.
The content column is at most about 880px wide and left-aligned, like the company page.

## Layout (desktop, rail visible)

```
← Back to jobs
Settings                                              (h1, title font, 34px)
for Ian Lee                                           (muted subtitle)
These settings apply only to the selected person; every person has their own.

┌ Profile ──────────────────────────────────────────────────────────────┐
│ Person name        [______________________________]                   │
│                    hint                                               │
│ Preferred name     [______________________________]                   │
│                    hint                                               │
│ Email address      [______________________________]                   │
│                    hint                                               │
└───────────────────────────────────────────────────────────────────────┘
┌ Job search ───────────────────────────────────────────────────────────┐
│ Job search instructions                                               │
│ [ textarea, about 6 rows, full width                                ] │
│ hint                                                                  │
└───────────────────────────────────────────────────────────────────────┘
┌ Resume & documents ───────────────────────────────────────────────────┐
│ Standard resume    [ path / drop here ____________ ] [Choose file…]   │
│                    hint + status lines (✓ / ⚠)                        │
│                    [⟳ Refresh from original now]   (when linked)      │
│ Documents folder   [ placeholder: effective default __ ]              │
│                    hint                                               │
└───────────────────────────────────────────────────────────────────────┘
┌ AI ───────────────────────────────────────────────────────────────────┐
│ Anthropic API credentials   ✓ Found in the server environment.        │
└───────────────────────────────────────────────────────────────────────┘
   (#78 adds an "Appearance" section here)
┌ Users ─────────────── (only when sign-in is enabled) ─────────────────┐
│ Sign-in accounts and which person each one sees.   [Manage users…]    │
└───────────────────────────────────────────────────────────────────────┘
━━━━━━━━━━━━━━━━━━━━━━━━━ sticky action bar ━━━━━━━━━━━━━━━━━━━━━━━━━━━
 [Save settings]  [Discard changes]          Unsaved changes
```

- Each section is a card (`.settings-section`): `var(--card)` background, a 1px `var(--line)`
  border, 8px radius, and the same padding as the gutter. Its `<h2>` uses the title font at about
  22px. A short muted description under the h2 is optional (see the labels).
- Inside a card, rows are a two-column grid: a label column about 200px wide, then the field.
  Hints sit under the field in `.settings-hint` (unchanged), with `.settings-warn` and
  `.settings-ok` for the status lines.
- The action bar (`.settings-actions`) is `position: sticky; bottom: 0` inside `<main>`, with the
  `<main>` background variable (check the name in `jobs.css`'s `:root`) and a `var(--line)` top
  border. "Unsaved changes" (`.settings-dirty`, muted, with a
  small dot) shows only while dirty.

## Narrow (≤820px)
- The label sits above its field (the grid collapses to one column) and the cards get smaller
  padding.
- The resume row wraps, with Choose file… full-width below the input.
- The action bar is static at the end of the form, and both buttons are full-width and stacked.

## Labels as the UI shows them
- Rail button: **Settings** (gear icon, unchanged). It shows as current while on the page.
- Back link: **← Back to jobs**
- Heading: **Settings**. Subtitle: **for {person name}**.
- Intro line: *These settings apply only to the selected person; every person has their own.*
  This replaces the old Person-name hint sentence "The resume and documents folder below apply
  only to this person…".
- Section headings: **Profile**, **Job search**, **Resume & documents**, **AI**, **Users**
- Field labels (unchanged): **Person name**, **Preferred name**, **Email address**,
  **Job search instructions**, **Standard resume (PDF, Word, Markdown, or plain text)**,
  **Documents folder**.
- AI row label: **Anthropic API credentials**. The values are unchanged: "✓ found in the server
  environment." / "⚠ not found — set ANTHROPIC_API_KEY in the server's environment and restart it
  before generating documents."
- Users row text: *Sign-in accounts and which person each one sees.* Button: **Manage users…**
- Every placeholder, hint and resume status line is unchanged, including "⟳ Refresh from original
  now", "Choose file…", "Working…" and "Refreshing…".
- Action bar: **Save settings** / **Saving…**, **Discard changes**, **Unsaved changes**.
- Leave prompt (`window.confirm`): *You have unsaved changes in Settings. Leave without saving?*
- No-person state: *Add a person first — settings belong to a person.*
- Loading state: *Loading…*

## States
| State | What shows |
|---|---|
| Loading | Back link, heading, "Loading…". Save disabled |
| Loaded, clean | All sections. Save disabled, no "Unsaved changes" |
| Loaded, dirty | "Unsaved changes" shown, Save and Discard enabled. Leaving asks first |
| Saving | "Saving…", buttons disabled |
| Saved | Global "✓ Saved" flash. Page stays, clean |
| Save error | Red `.error-banner` at the top. Edits kept, still dirty |
| Load error | Heading and error banner only |
| No person | Heading and the no-person message |
| Busy resume | "Working…" / "Refreshing…" on the resume buttons |

## User docs (README.md)
- Line 54: "(Settings ⚙, or the `update_person` MCP tool)" becomes "(the **Settings** page in the
  sidebar, or the `update_person` MCP tool)".
- Line 122: "open Settings with a person selected in the header" becomes "open the **Settings**
  page (sidebar) with a person selected in the sidebar's person picker".
- Line 125: "Open **Settings** (⚙ in the UI)" becomes "Open the **Settings** page (sidebar)". Then
  add after the first sentence: "The page is grouped into Profile, Job search, Resume & documents
  and AI sections; changes are kept until you click **Save settings**, and leaving with unsaved
  changes asks first."
- Line 156: "(set their **Email address** in Settings ⚙" becomes "(set their **Email address**
  on the Settings page".
- Line 221: "rename them via Settings (⚙)" becomes "rename them on the Settings page".
- Use the text as the anchor; the line numbers are from main at spec time.
