# Design — First-run setup wizard

Status: built. Clickable mockup from the design stage: [mockup.html](mockup.html) (open it in a browser).

Added while building: a copy with its own `JOBTRACKER_HOME` no longer creates or removes scheduled
tasks. Tasks are named by person id alone, so saving any setting in a test copy deleted the installed
app's task for the same id.

## Problem
A new install asks one native question ("Do you have data from the earlier JobTracker?"), which means
nothing to a new user, then opens an empty Jobs page for a person named "Default". The name, resume,
AI provider and search settings are spread over four Settings pages that nothing leads to.

## Goal
In a few minutes a new user has a named profile, a working AI provider, a resume and enough search
settings to run a first job search. Everything can be skipped, and everything stays editable in
Settings.

## Flow
```
Welcome → AI → Resume → Job search → Finish ─┬→ Searches (first search running)
   └ Import existing data → restart → Jobs   └→ Jobs
```
AI comes before Resume and Job search because the AI drafts the search settings from the resume.

The wizard fills the window under the title bar: steps on the left, one step on the right, and
**Back**, **Skip this step** and **Next** in a footer that stays in view. It fits the 900×600 minimum
window; the step's content scrolls. The title bar keeps only the window buttons. **Skip setup** sits
under the step list until Finish. A finished step shows ✓ and a skipped one shows –.

**Next** saves that step, so closing the app midway loses at most the step on screen. The next start
resumes there.

### 1. Welcome
- **Your name** (required for Next). It renames the seeded "Default" person; it never adds a second.
- **Email** (optional), for the digest of interested jobs. Checked with `isValidEmail`.
- Link: **I already have JobTracker data…** It replaces the native Welcome dialog. Pick a data folder;
  JobTracker restarts, imports it and opens on Jobs with no wizard. The picker still opens at the old
  default folder when that has data, as the native dialog does.

### 2. AI
- Lists the four providers with their live status, subscriptions first. The one in use is selected.
- Choosing a ready provider moves it to the top of the provider list (as Settings → AI does).
- A provider that isn't ready opens its fix in place: install steps and link, the sign-in command, or
  the API key field. **Check again**, above the list so it is always in view, re-reads the statuses, and so does returning to the window.
- Note: "What you send to the AI, including your resume, goes to the provider you choose."
- With none ready, **Next** becomes **Continue without AI**, with a notice above the list on what that costs: no
  automatic searches, tailored documents or research. Tracking jobs by hand still works.

### 3. Resume
- Drop zone and **Choose file…** (PDF, Word, Markdown or plain text).
- Note: "JobTracker reads this file where it is. If you move it, choose it again in Settings."
- With AI ready, a ticked box: **Draft my job search from this resume**. Next then starts the draft.

### 4. Job search
> Replaced by the job search wizard: see [the decision](../../decisions/job-search-wizard.md).

Three of the nine Settings fields. The other six stay in Settings.

| Field | Label in the wizard | Filled by |
|---|---|---|
| `search_profile` | About you | AI draft |
| `search_roles` | Roles to look for | AI draft |
| `search_requirements` | Must-haves | The user, always |

- The draft runs while the page is usable. It only fills a field that is empty and untouched, and marks
  it **Drafted from your resume. Check it before you go on.**
- The AI never proposes must-haves: a resume doesn't state a salary floor or whether the job must be
  remote. Buttons under the box add a line to edit: **Remote only**, **Near me**, **Full-time**,
  **Minimum salary**.

### 5. Finish
- A summary of each step: done, or skipped with a link back to it.
- **Search automatically on weekdays at 7:00 AM**: off by default. Hint: "Runs while JobTracker is open.
  With this on, closing the window keeps JobTracker in the tray."
- Main button **Find my first jobs**: starts a search and opens Searches. Hint: "Adds up to 10 jobs and
  can take up to 30 minutes. It uses your <provider>."
- Second button **Open JobTracker**. It is the only button when a search can't run (no AI, or neither
  About you nor Must-haves filled in), with the reason.
- One line on what else is in Settings: connecting Claude, the documents folder, and searches while
  JobTracker is closed.

## States
| State | What the user sees |
|---|---|
| Checking AI | Rows say "Checking…". Next stays available. |
| Key refused | "The key was refused." under the field. The field keeps focus. |
| Resume file missing or unreadable | The reason under the drop zone. The file isn't saved. |
| Drafting | "Reading your resume…" above empty fields. Typing in a field keeps the draft out of it. |
| Draft failed | "Couldn't draft from your resume: <reason>", **Try again**, and the fields to fill by hand |
| Left before the draft ends | The result is dropped. Coming back offers **Draft from my resume**. |
| Save failed | An error banner. The wizard stays on the step. |
| Import failed | The existing error box, then the wizard at Welcome |
| First search can't start | The error on Finish. **Open JobTracker** still works. |

## After setup
- The empty Jobs page gets **Finish setting up** beside Add job while there are no jobs and the name,
  resume, AI or search settings are missing.
- Settings → App gets **Run setup again**. It opens the wizard filled with the selected person's current
  values. The draft still never replaces text.

## When it shows
`config.json` gets `setup: { status: "pending" | "done", step }`.

- With no `setup` saved, the first window decides once, after the database opens. A pristine database
  means `pending`; anything else means `done`, so people who upgrade never see it.
- **Pristine:** one person, named "Default" with every setting blank, and no jobs, companies, contacts
  or search runs. A missing database file isn't the test, because `--mcp` can create one before the
  first window opens.
- Finishing, **Skip setup** and a successful import set `done`.
- It never shows in child windows (`?editJob=`) or headless searches. A `--hidden` start shows it when
  the window is opened from the tray.
- `JOBTRACKER_NO_FIRST_RUN` hides it without saving anything. `e2e/smoke.mjs` sets that today; it should
  let the caller override it, so a test can open the wizard.

## Build notes
| Piece | Reused | New |
|---|---|---|
| Shell, steps, Finish | Theme variables, buttons, form styles | `SetupWizard.tsx`, shown by `App` in place of the rail and pages |
| Setup state | `readConfig` / `writeConfig` | `GET` and `PUT /api/setup`, the pristine check |
| Name, email, resume, search fields, schedule | `PATCH /api/settings` | Nothing |
| AI | `/api/ai/*`, `saveProviderKey`, install steps (per platform, from `programs.ts`; the mockup shows Windows) | A simpler row than Settings' (no drag, model or on/off) |
| Resume picker | `pickFile`, `pathForFile` | A readability check before saving |
| Draft | `generate` | Export `resumeContentBlock` from `generate.ts`; extract the JSON parsing from `fillSearchFields`; `POST /api/searches/draft-from-resume`; returns the profile and roles, saves nothing |
| Import | `scheduleImport` (marker, then restart) | Skips its "Replace JobTracker's data?" question on a pristine database; `runImport` sets `done` |
| First search | `POST /api/searches/run`, `searchBlocker` | Nothing |

On macOS the title bar keeps its own window buttons and "tray" reads "menu bar".

`prepareData` loses its native first-run dialog and keeps the pending import.

**Tests:** the pristine check (fresh, upgraded, MCP-created database), the setup state changes, draft
parsing and never overwriting typed text, import setting `done`, and a smoke run through all five steps
on an empty home at 900×600 in both themes.

**README:** replace "Coming from the web version?" with a short "First start" section describing the
wizard, the import link and **Run setup again**.

## Decisions the owner can overrule
| Question | Default | Why |
|---|---|---|
| Required or skippable? | Skippable; only the name is needed to go on from Welcome | Hand tracking needs no setup |
| Draft from the resume automatically? | A ticked box the user sees first | It sends the resume to an AI provider |
| Schedule on by default? | Off | It uses the user's AI allowance and keeps the app in the tray |
| Connect Claude Desktop/Code in the wizard? | No, a pointer on Finish | It edits another app's config, and most new users don't need it |
| Offer the Windows scheduled task or start at sign-in? | No, Settings only | They change things outside JobTracker |
| Run it for each added person? | Yes, without the app-wide steps (first built as no) | Ian asked for it: a new person needs the same answers, but not the AI setup |

## Not included
Setting up several people at once, sample jobs, a tour of the app, and changes to the installer.
