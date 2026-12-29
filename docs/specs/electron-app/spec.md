---
issue: TBD
type: Feature
risk: high
files_touched:
  - everything under server/, web/, scripts/ (replaced)
  - src/ (new: main/, preload/, core/, providers/, search/, mcp/, renderer/)
  - package.json, electron.vite.config.ts, electron-builder.yml, tsconfig.*.json
  - .github/workflows/ (ci.yml rewritten, deploy.yml removed, release.yml added)
  - Architecture.md, README.md, docs/deployment.md (removed)
---

# Spec: JobTracker as an Electron desktop app

## Goal
JobTracker becomes a Windows desktop app built with Electron and TypeScript. The window has no
Windows frame, like Night Shift. Inside the window it looks the same as today's web UI and uses
the existing SQLite database unchanged. It can run automated job searches itself, using a Claude
or ChatGPT subscription or an Anthropic or OpenAI API key. Searches no longer have to be started
from the Claude app. The MCP server stays, so Claude and other AI apps can still add, query and
manage jobs, including while the app is closed.

## Fixed constraints
1. **Appearance stays.** The pages, layout, colors, typography, components and interactions of
   the current UI are carried over. The only visible additions are the title bar, the new
   Settings sections, the Searches view, and tray and notification behavior.
2. **Database compatibility.** The app opens an existing `jobtracker.db` and works with every
   row in it. Schema changes are additive only: new tables, and new columns that have defaults.
   Nothing is renamed or dropped, and nothing is rewritten in a way the current code can't read.
   This also lets the old server open a database the new app has used, which matters during the
   cutover.
3. **MCP tool compatibility.** The tool names, arguments and result shapes of all 24 current MCP
   tools stay the same, so saved Claude setups keep working. New tools and new optional
   arguments may be added, such as `get_search_config` and the search fields on
   `add_person` / `update_person`. There are two exceptions.
   `generate_interested_email` no longer has per-job action links (see Interested email).
   `configure_document_generation` reports `ai_ready` (from the configured provider) alongside a
   deprecated `api_credentials_found` that holds the same value.

Everything else is open to redesign.

## Non-goals (dropped)
- **Hosted mode.** Removed: Google sign-in, users and roles, sessions, Caddy/TLS, the Windows
  service, the self-hosted runner, `deploy.yml`, `scripts/deploy/`, `scripts/runner/`,
  `docs/deployment.md`, `AuthGate.jsx` and `UsersDialog.jsx`. The app is for one person on one
  machine. People (Ian, Gabe) are still tracked as data.
- **The `/respond/<token>` feedback pages and the HTTP `/mcp` endpoint.** Nothing listens on the
  network.
- **The REST API and the HTTP server.** The renderer talks to the main process over IPC.
- **The browser resume-snapshot mechanism** (`resumeLink.js`, `FileSystemFileHandle`,
  IndexedDB). Electron gives real file paths, so the app reads the resume where it is.
- **macOS and Linux builds.** The code doesn't rule them out, but only Windows is built and
  tested.
- **A different provider or model per person.** One provider list (see AI providers) applies
  to every person and feature.
- **`scripts/import-html.mjs`**, the legacy importer for Cowork HTML trackers, is not ported.

Left untouched in the database: the `users` and `sessions` tables and the `feedback_token`
column. The app doesn't use them and no migration removes them.

## Architecture

```mermaid
flowchart TB
  subgraph app["JobTracker.exe (window)"]
    MAIN["main: window, tray, IPC,<br/>scheduler, secrets, updater"]
    R["renderer: React UI<br/>(sandboxed, preload bridge)"]
    R <-->|typed IPC| MAIN
  end
  MCPP["JobTracker.exe --mcp<br/>(windowless, stdio)"]
  TASK["JobTracker.exe --run-search &lt;person&gt;<br/>(Windows Task Scheduler)"]
  CORE["core/ (shared TS library)<br/>db, domain rules, generate, research,<br/>interview, email, logos, search runner"]
  PROV["providers/<br/>claude-code · codex · anthropic · openai"]
  DB[("%LOCALAPPDATA%\JobTracker\data\jobtracker.db<br/>WAL")]
  CLIENTS["Claude Desktop / Claude Code /<br/>other MCP clients"]

  MAIN --> CORE
  MCPP --> CORE
  TASK --> CORE
  CORE --> DB
  CORE --> PROV
  CLIENTS -->|stdio| MCPP
  PROV -->|subscription CLIs get<br/>--mcp-config → JobTracker.exe --mcp| MCPP
```

- **`src/core/`** is a TypeScript port of `db.js`, `generate.js`, `research.js`, `interview.js`,
  `email.js` and `company-logos.js`. It doesn't import Electron and runs in any of the three
  processes. All domain rules stay here, so every entry point behaves the same (the same reason
  given in `Architecture.md`).
- **SQLite uses `node:sqlite`**, which Electron's Node provides. Night Shift already does this.
  WAL mode stays, because the window, the MCP process and a scheduled search can all have the
  database open at once.
- **One executable with three modes:**
  - no flag: the window
  - `--mcp`: a stdio MCP server with no window
  - `--run-search <person>`: a headless search
  The `--mcp` mode runs as a full Electron process rather than with `ELECTRON_RUN_AS_NODE`, so
  `safeStorage` can decrypt API keys for the AI tools. It takes no single-instance lock, and it
  writes nothing to stdout except MCP frames (see Risks).
- **Live updates replace 30-second polling.** Main checks `PRAGMA data_version` about every 2
  seconds. When another process has written, main sends a `db.changed` event and the renderer
  refetches what it is showing. Writes made inside the app send the event straight away.
- **Repo layout:** this repo, with the rewrite done in place. `server/`, `web/` and the old
  scripts are deleted at cutover. `skills/` stays at the top level and is bundled as an
  `extraResource` holding the default skills.
- **Editable skills.** Skills and the resume template must stay editable, but the install folder
  is replaced on every update. So `core` loads each skill from `<data>/skills/<name>/` when that
  folder exists, and falls back to the bundled default otherwise. The same applies to
  `templates/resume.docx`.
  - Settings → Resume & documents gains "Customize skills…". It copies the bundled defaults that
    aren't already in `<data>/skills/` and opens the folder.
  - A per-skill "Reset to default" deletes that skill's override.
  - A template referenced by an override skill must still resolve inside `<data>/skills/` or the
    bundle. The current path-traversal check is kept.
  - `scripts/build-resume-template.mjs` is kept as a development script, run with `tsx`.

## Window and shell
- Copied from Night Shift (`src/main/index.ts`, `TitleBar.tsx`, `window-state.ts`):
  - `titleBarStyle: "hidden"` with a title bar the page draws: the hound logo, "JobTracker",
    space to drag by, an Update button when an update is ready, and minimize, maximize and close
    buttons. Double-clicking the title bar maximizes.
  - Window size, position and maximized state are restored.
  - Minimum size is 900×600.
  - One instance only. A second launch brings up the running window.
  - Links open in the default browser, and the renderer can't navigate away.
  - The renderer is sandboxed: `contextIsolation`, no `nodeIntegration`, and access only through
    a typed preload bridge.
- The current sidebar navigation and pages sit below the title bar unchanged. The title bar uses
  JobTracker's palette, not Night Shift's.
- **Tray** (new; Night Shift has no tray to copy): closing the window hides it to the tray
  while a search schedule is on. Otherwise it quits. A Settings toggle, "Keep running in the tray", overrides this. The tray menu has Open,
  "Run search now ▸ <person>", and Quit.
- **Notifications:** a Windows toast when a search finishes ("Ian: 7 new jobs") or fails.
  Clicking it opens the Jobs view with the "Just added" jobs for that person.

## Data directory and first run
- The default is `%LOCALAPPDATA%\JobTracker\data\`, holding `jobtracker.db`, `documents/`,
  `postings/`, `logos/` and `search-runs/`. App config (not secrets) lives in
  `%LOCALAPPDATA%\JobTracker\config.json`, and secrets in `secrets.json`.
- `JOBTRACKER_DATA_DIR` still overrides the location, which is useful for development and
  testing. All three modes resolve the directory the same way.
- **One-time import:** on first run with no database, the app offers to copy from an existing
  installation. It suggests `C:\Code\JobTracker\data` if that exists, or the user can browse for
  a folder. It copies the database (with `VACUUM INTO`, so a database that is open somewhere
  else is copied consistently), `documents/`, `postings/` and `standard-resume-*`. It then
  rewrites stored paths that pointed inside the old data folder:
  - `people.resume_path`, when it is a snapshot inside the old folder
  - absolute `people.documents_dir` values under the old folder
  - `file://` posting URLs under the old `postings/`
  `job_documents.path` is already relative, so it needs no change. The original folder is never
  changed. The user can also choose "Start empty".
- Settings → Data shows the location and has "Open folder" and "Back up now" (a `VACUUM INTO`
  copy with a timestamp).

## Renderer
- The JSX moves to TSX, React goes from 18 to 19, and the build moves from Vite to
  electron-vite. `styles.css` and `jobs.css` are carried over as they are.
- `api.js` is replaced by `window.jobTracker`, a typed IPC client with one call per current
  REST route: jobs, companies, company, people, contacts, interviews, settings, stats,
  missing-skills, documents, research, interested-email, upload-posting and logos. A failed
  call shows the same errors the UI shows today.
- **Files:**
  - Posting drag-and-drop gets the real path. The file is copied into `postings/` and tracked
    as `file://`, the same as today.
  - Local postings and generated documents open with `shell.openPath`, and "Show in folder" uses
    `shell.showItemInFolder`. This replaces the `/api/local-file` and `/api/document`
    endpoints. The rule that only tracked URLs can be opened stays.
  - Choosing a resume uses the file input's real path (`webUtils.getPathForFile`) and stores it
    in `resume_path`. Generation reads that path each time it runs.
- **Logos:** a `jt-logo://` protocol, registered in main, serves cached logos from `logos/`.
  It keeps the current rules for which icon services can be fetched (`company-logos.js`).

## AI providers
A provider interface in `src/providers/` has three operations:

| Operation | Used by | Needs |
|---|---|---|
| `generate(prompt, opts)`: text out, optional web fetch | resume, cover letter, interested email | text output, web fetch of a posting URL |
| `ask(prompt, schema, opts)`: JSON out, optional web search | company research, job-posting parse, interview questions | structured output, web search and fetch |
| `run(task, tools, limits)`: agent loop | job searches | web search and fetch, JobTracker tools, cancel and timeout |

Each of the four modes implements all three:

| Mode | How | JobTracker tools in `run` | Web |
|---|---|---|---|
| **Claude subscription** | `claude -p` (Claude Code CLI) with its own sign-in, `--output-format stream-json`, and `--json-schema` for `ask` | `--mcp-config` pointing at `JobTracker.exe --mcp`; allowed tools are `WebSearch`, `WebFetch` and `mcp__jobtracker__*` | Claude Code's tools |
| **ChatGPT subscription** | `codex exec` (Codex CLI) with its ChatGPT sign-in, `--output-schema` for `ask`, JSONL events, `--ignore-user-config` | an MCP server entry for `JobTracker.exe --mcp` | Codex web search |
| **Anthropic API key** | the Messages API (`@anthropic-ai/sdk`), streaming, with the current `pause_turn` loop | client tools that call `core` directly in this process | the `web_search` / `web_fetch` server tools |
| **OpenAI API key** | the Responses API (`openai` SDK) | function tools that call `core` directly | the `web_search` tool, plus a function-tool fetch for posting URLs |

- Ported from Night Shift's `providers/claude-code.ts`, `codex.ts` and `programs.ts`:
  - Finding the CLI on the machine, or showing install text when it is missing.
  - Checking sign-in status.
  - In subscription mode, `ANTHROPIC_API_KEY`, `CODEX_API_KEY` and `OPENAI_API_KEY` are removed
    from the child's environment, so a key can't switch the billing.
  - Programs are spawned with argument arrays, never a shell. Nothing prompts: Claude Code runs
    with `dontAsk` and an allow list, and Codex with `approval_policy="never"`.
  - Usage-limit and signed-out errors become clear messages ("Your Claude subscription hit its
    usage limit; resets at 3:00 PM").
- **Provider list:** this is a much smaller version of Night Shift's Settings → AI. There are
  no per-task chains, budgets, spend tracking or price tables.
  - Settings holds one ordered list of the four providers. Each entry has an on/off switch, its
    sign-in or key, its status, and one model (a picker with a default: the newest Opus-class
    model for Claude, and the provider's default for the others).
  - Every AI feature (searches, documents, research, interview questions, email) uses the
    highest provider that is on and ready. When it fails on a usage limit or sign-out, the app
    tries the next one that is on. If none is ready, the feature shows "AI not configured" with
    a link to Settings.
  - Each provider appears once in the list. Multiple accounts of the same type are out of scope.
  - The list order, on/off switches and models are stored in `config.json`, and keys in
    `secrets.json`.
- **Skill `model:` frontmatter** applies only when the model it names belongs to the provider
  being used. Otherwise that provider's chosen model is used and the choice is logged.
- **Generation quality gates stay for every provider:** docx well-formedness, the word-count
  budget, up to 3 retries, the template skeleton, and the anti-fabrication and posting-as-data
  framing. Prompt caching is used only with the Anthropic API.
- **Secrets:** API keys are entered in Settings and stored with `safeStorage` (DPAPI) in
  `secrets.json`. Only main and the `--mcp` and `--run-search` processes decrypt them. They are
  never sent to the renderer or logged. When the stored key is empty, an `ANTHROPIC_API_KEY` or
  `OPENAI_API_KEY` in the environment is used, and Settings shows that it came from the
  environment.
- `/api/ai-status` becomes `ai.status`: each provider's on/off state, readiness (CLI found and
  signed in, or key valid), model and last error, plus which provider is used now. The UI's "AI
  not configured" states read this.

## Automated job searches

### What a search is
- `core/search` runs `provider.run()` on behalf of one person. Its system prompt is made of:
  - the bundled `skills/jobtracker-job-search/SKILL.md` (the engine)
  - a person section rendered from that person's **search configuration** (below)
  - framing that the person is `<name>`, today's date, and the run limits
- **All person-specific search information comes from the configuration.** There are no
  person skills any more: `ian-job-search` and `gabe-job-search` are retired (see Migrating
  the person skills). `jobtracker-job-search` is rewritten so it gets its inputs from
  `get_search_config(person)` instead of from a person skill. Searches run from the Claude app
  then follow the same configuration as in-app runs.

### Search configuration (per person)
Structured fields, one per input the old person skills supplied, plus free text. Each is a
multi-line text field, and empty means "not specified".

| Field (`people` column) | Holds |
|---|---|
| `search_profile` | Candidate profile: background, location, education, stack and skills; used for fit scoring and the `fit` rationale |
| `search_requirements` | Hard requirements a posting must pass: remote or location, employment type, salary floor, benefits, seniority ceiling, deal-breakers |
| `search_roles` | Role categories, in priority order |
| `search_industries` | Industries to favor |
| `search_companies` | Companies to check every run (since replaced by favorite companies) |
| `search_avoid` | Known false-positive patterns to deprioritize or skip |
| `search_categories` | `category` labels to use in `add_jobs` |
| `search_report_extras` | What to call out in the end-of-run report |
| `search_instructions` (existing) | **Special instructions**: free text for anything else, such as salary-confidence rules or one-off focus. It keeps its column, so old data stays put. |

- The selection policy is the existing max-jobs limit (`search_max_jobs`), so the curated top N
  and the cap are one setting.
- A search is refused, with a clear message, when both `search_profile` and
  `search_requirements` are empty. The old skills had the same rule: never guess a profile.
- The rendered person section uses fixed headings (Candidate profile, Hard requirements, Search
  targets, Category labels, Report extras, Special instructions). Special instructions come last
  and are framed as adding to, not overriding, the hard requirements.
- **Tools offered:** `list_people`, `list_jobs`, `get_job`, `list_companies`, `get_summary`,
  `add_jobs`, `add_company`, `update_company`, `research_company`, `list_contacts`, plus web
  search and fetch. Withheld: `update_job`, `delete_job` and the interview and person write
  tools, which enforces the skill's rule never to alter the person's own records. In CLI modes
  this is done with the allow list, plus a `--search-run <id>` flag on the spawned
  `JobTracker.exe --mcp` that hides the withheld tools and enforces the limits.
- **Limits** (per person, in Settings → Job search):
  - Max jobs added (default 10). `add_jobs` in a search run accepts jobs up to the cap and
    returns "limit reached" for the rest.
  - Max run time (default 30 minutes). After that the run is cancelled (child process killed or
    loop aborted) and marked `timed_out`. Jobs already added stay.
- **Results** go straight into jobs as `new`, with the current per-person URL de-duplication.
  The "Just added" badge and the "Docs ready" flow work as they do today.

### Run records (new table, additive)
```sql
CREATE TABLE IF NOT EXISTS search_runs (
  id INTEGER PRIMARY KEY,
  person_id INTEGER NOT NULL REFERENCES people(id),
  triggered_by TEXT NOT NULL,     -- manual | schedule | task | catch_up
  provider TEXT NOT NULL, model TEXT NOT NULL DEFAULT '',  -- the provider that actually ran
  status TEXT NOT NULL,           -- running | succeeded | failed | cancelled | timed_out
  started_at TEXT NOT NULL, finished_at TEXT,
  heartbeat_at TEXT, pid INTEGER, -- cross-process lock
  jobs_added INTEGER NOT NULL DEFAULT 0, jobs_skipped INTEGER NOT NULL DEFAULT 0,
  report TEXT NOT NULL DEFAULT '', error TEXT NOT NULL DEFAULT '',
  transcript_path TEXT NOT NULL DEFAULT ''   -- relative, under data/search-runs/
);
```
- **One run per person at a time, across all processes.** A run starts only if no `running` row
  exists for that person with a heartbeat newer than 2 minutes. Runs update their heartbeat
  every 30 seconds. A stale `running` row is marked `failed` ("interrupted") before a new run
  starts.
- **New `people` columns** (additive, with defaults): the search configuration text columns
  above (`TEXT NOT NULL DEFAULT ''`), `search_enabled INTEGER DEFAULT 0`,
  `search_schedule TEXT DEFAULT ''` (JSON `{days:[1..7], time:"07:00"}`),
  `search_use_windows_task INTEGER DEFAULT 0`, `search_max_jobs INTEGER DEFAULT 10` and
  `search_max_minutes INTEGER DEFAULT 30`.

### Triggers
- **Run now:** a button on the Searches view, in the tray menu, and in each person's Job search
  settings.
- **In-app schedule:** while the app runs (window or tray), main starts runs at each person's
  scheduled time.
- **Windows scheduled task:** when `search_use_windows_task` is on, the app creates or updates a
  per-user task `JobTracker\Search-<person id>`. It is registered from generated task XML
  (`schtasks /Create /XML`), because plain `schtasks` flags can't set `StartWhenAvailable`,
  `MultipleInstancesPolicy=IgnoreNew` or `ExecutionTimeLimit`. The task:
  - It runs `"<install path>\JobTracker.exe" --run-search <id>` on that schedule, and only when
    the user is logged on, because the subscription CLIs need the user's sign-in.
  - Turning the option off, or deleting the person, removes the task.
  - A headless run that finds the app already open hands the run to it (single-instance
    `second-instance` arguments), so the window shows its progress.
  - The in-app scheduler skips a time that a Windows task covers, so a run never starts twice.
- **Catch-up:** at app start, if today's scheduled time for a person has passed and there is no
  run of any kind since then, the app starts one with `triggered_by = catch_up`. Settings has a
  toggle for this, on by default.

### Migrating the person skills
- **"Fill fields from text…"** (Settings → Job search) is an AI-assisted action using the
  provider list:
  - The user pastes any text: an old person skill, a resume summary, or notes. The dialog starts
    with the person's current `search_instructions`.
  - The AI proposes a value for each structured field. Text that fits no field goes to Special
    instructions.
  - The dialog shows each proposal next to the current value with a checkbox, as the company
    research preview does. Nothing is saved until the user applies it.
- **One-time migration, done once the feature ships:**
  - **Ian:** split his current `search_instructions` into fields. `ian-job-search` only points
    at that field, apart from two rules: salary confidence goes to Special instructions, and
    category naming goes to Category labels.
  - **Gabe:** paste the body of `gabe-job-search/SKILL.md` (profile, hard requirements,
    targets, categories, report extras). It exists only in that skill today.
- **Retiring the skills:**
  - `ian-job-search` and `gabe-job-search` are removed from the Claude plugin catalog. That is a
    manual step in claude.ai, recorded in the release notes, because the repo doesn't hold them.
  - The catalog's `jobtracker-job-search` is replaced with the rewritten version from this
    repo's `skills/`.
  - From then on, "run Gabe's job search" in the Claude app means `jobtracker-job-search` with
    `person: "Gabe"`.

### Searches view (new page in the existing nav)
- A list of runs: person, when it ran, trigger, status, added and skipped counts, and duration.
- A live progress line for running searches, plus Cancel.
- Selecting a run shows the agent's final report (Markdown) and a link to the transcript, and
  "View jobs added" filters the Jobs view to that run's jobs (by `created_at` within the run's
  window and the person).
- Styled with the existing page components so it matches the rest of the app.

## MCP server
- `JobTracker.exe --mcp` is a stdio server with all 24 tools, ported from `mcp-tools.js` with
  the same names, arguments, descriptions and behavior. It uses the same data directory, so it
  works whether the window is open or not.
- **New tool `get_search_config(person)`:** returns the person's search configuration, the
  rendered person section (the same text in-app runs use), and the run limits. `add_person` and
  `update_person` gain optional arguments for each search field, and `list_people` returns them.
- The AI tools (`generate_documents`, `research_company`, `generate_interested_email`,
  `generate_interview_questions`) use the provider list. In subscription modes a tool
  called from Claude starts a nested CLI. That works, but it is slow, so the tool descriptions
  keep steering the calling assistant to do the work itself where it can.
- **Settings → MCP connections:**
  - **Connect Claude Desktop:** adds or updates `mcpServers.jobtracker` in
    `%APPDATA%\Claude\claude_desktop_config.json` and keeps the file's other entries. It shows a
    diff first and makes a `.bak` copy.
  - **Connect Claude Code:** runs `claude mcp add --scope user jobtracker -- "<exe>" --mcp`.
    If the CLI is missing, it shows the command to run instead.
  - **Copy config:** the JSON block and the bare command, for other clients.
  - **Status:** whether each client's config points at this install's current executable. The
    per-user install path stays the same across updates.
- The repo's `.mcp.json` points at the development entry (`electron-vite` build output) for work
  on this repo.

## Settings page
The existing per-person sections keep their look and layout: Profile, Job search, Resume &
documents (plus "Customize skills…") and AI. The Users section is removed. New and changed
sections are built from the same components:
1. **AI** (replaces today's status-only section) is the provider list. Rows can be dragged to
   reorder, and Move up / Move down buttons do the same from the keyboard. Each row has:
   - an on/off switch and a model picker
   - its status (CLI found, signed in, version, checked when pressed), or an API-key field
     (masked, with Test, and a note when the key comes from the environment)
   - a sign-in hint (`claude` / `codex login`)
   - a "Used now" marker on the provider that is currently used
2. **Job search** (per person) extends today's section, which holds only the search
   instructions. It shows:
   - the search configuration fields, in the table's order, with Special instructions last
     (today's field, relabeled)
   - "Fill fields from text…"
   - enabled, days and time, "Also run when JobTracker is closed (Windows task)", max jobs, max
     minutes, and Run now
3. **MCP connections** (above).
4. **Data:** location, open folder, back up now, import from another folder, and "Fill missing
   logos" (what `scripts/backfill-logos.mjs` does, as an action with a preview).
5. **App:** keep running in the tray, start at login (off by default), catch-up runs, and
   updates (current version and Check now).

## Interested email
`generate_interested_email` and the UI preview still compose the email and never send it. With
no `/respond` pages, the per-job action links (Applied, Still interested, Not interested) are
removed from the digest. Each job keeps its posting link and details, and the candidate replies
by email instead. `feedback_token` is no longer minted.

## Parity checklist
The renderer and core ports are done when every item below works as it does today. Each item
maps to current REST routes or MCP tools.
- **Jobs:**
  - split view and table view, filters and sort (persisted, now in renderer `localStorage`),
    stages nav, person switcher
  - inline edit, status rules (rejection reason, missing skills), proposed salary, application
    notes, referred by, both notes
  - "Just added" and "Docs ready" badges, delete
  - `GET/POST /api/jobs`, `PATCH/DELETE /api/jobs/:id`, `/api/stats`, `/api/missing-skills`
- **Add a job:** the form, posting drag-drop and upload (`/api/upload-posting`), the ✨
  posting parse (`/api/job/research`), and adding plus researching an untracked company.
- **Documents:**
  - generate resume and cover letter with special instructions (`/api/jobs/:id/generate`)
  - generate a single kind (`/api/jobs/:id/document`) and delete documents
    (`DELETE /api/jobs/:id/documents`)
  - open documents (`/api/document`) and the table view's ✨ dialog
- **Companies and Company page:**
  - list, profile edit, per-person favorite and not interested
  - research, preview and apply (`/api/company/research`)
  - logos (`/api/company-logo`), the ticker link, interview questions, referrals
- **Contacts:** CRUD, photos (`contact_photos`; `/api/contacts/:id/photo`), and copy to
  clipboard.
- **Interviews:**
  - CRUD, linking to jobs, attendees, and questions (add, edit, delete)
  - generate interview questions with preview and add-ticked (`/api/interviews/:id/generate`)
- **People and Settings:**
  - add, rename and delete a person (with the no-jobs rule)
  - Profile (preferred name, email), Job search instructions
  - Resume & documents (resume file, documents folder), AI status
- **Interested email:** preview, copy and compose (`/api/interested-email`, `/preview`), without
  action links.
- **MCP:** all 24 tools (snapshot test).
- **Removed on purpose:** `/api/auth/*`, `/api/me`, `/api/users`, `/respond/*`, `/mcp` over
  HTTP, `/api/local-file` (replaced by `shell.openPath`) and `/api/settings/resume-file`
  (replaced by real paths).

## Build, packaging, updates
- The toolchain matches Night Shift: electron-vite, TypeScript (`tsconfig.node.json` and
  `tsconfig.web.json`), Vitest, electron-builder (NSIS, per-user install), and
  electron-updater from GitHub Releases on `ianlee74/JobTracker`.
- **CI:** `ci.yml` runs on GitHub-hosted Windows for typecheck, tests and a build. `release.yml`
  builds the installer on a version tag and publishes a release. `deploy.yml` and the
  self-hosted runner are removed.
- **The update flow is Night Shift's:** a background check, a title-bar button when an update is
  ready, and install on restart. An update never runs while a search is running; it waits until
  the search finishes.

## Tests
- **Vitest unit tests for `core`:** ports of `test-dates` and `test-docs`, salary, level and
  dedup rules, `search_runs` locking (stale heartbeat, two processes), additive migrations, and
  import path rewriting.
- **Database compatibility test:** a fixture copy of a current-schema database is opened by the
  new core and migrated; then every list call returns the same rows. The migrated file must
  still open with the current `server/db.js` schema expectations (no missing columns, no changed
  constraints).
- **MCP smoke test:** spawn the built `--mcp` entry, list the tools and compare them with a
  checked-in snapshot of the 24 names and schemas, then add, list and update against a scratch
  data dir.
- **Provider contract tests** with fake CLIs (scripts that print recorded stream-json and JSONL)
  and mocked SDK clients. Real provider calls aren't run in CI.
- **e2e smoke** with Playwright against the built app (as in Night Shift's `e2e/`): launch on a
  scratch data dir, title bar present, jobs list renders, a job can be added and edited.

## Edge cases
| Case | Result |
|---|---|
| Window and the MCP process write at the same moment | WAL plus `busy_timeout = 5000` in every process; the window sees the write through `data_version` within about 2 seconds |
| Scheduled task fires while the app is open | Handed to the app over `second-instance`; one run |
| Scheduled task fires and a run for that person is already going | Lock refused; recorded as a skipped run (`failed`, "already running"), no toast |
| Machine asleep at the scheduled time | The Windows task runs when it can (`StartWhenAvailable`); otherwise the app's catch-up covers it |
| Claude CLI not installed or signed out | `ai.status` not ready; Run now disabled with the reason; a scheduled run fails fast with a clear message and a toast |
| Usage limit reached mid-run | The run ends `failed` with the reset time; jobs already added stay |
| Run hits max jobs | `add_jobs` reports the limit; the agent is told to stop and report; `succeeded` |
| Run exceeds max minutes | Killed; `timed_out`; partial results kept |
| Person deleted | Not allowed while they have jobs (current rule); deleting a person removes their task and schedule |
| Old database with `users` and `sessions` rows | Kept as they are, not used |
| Importing from a folder whose DB is open in the old server | `VACUUM INTO` gives a consistent copy |
| `resume_path` points at a file that has since moved | Generation fails with "Resume not found at <path>" and a link to Settings |
| Claude Desktop config contains invalid JSON | Connect refuses, shows the parse error, writes nothing |
| App updated | The executable path stays the same (per-user install), so MCP client configs keep working |

## Risks
- **stdout in `--mcp` mode.** Electron or Chromium may print to stdout, which would break MCP
  framing. Mitigation: start with `--disable-logging`, send `console.log` to stderr, and fail the
  smoke test if anything other than JSON-RPC appears on stdout. Fallback: run `--mcp` with
  `ELECTRON_RUN_AS_NODE`, with the API-key AI tools passing their calls to the running app over
  a named pipe and returning "Open JobTracker to use API-key AI tools" when it is closed.
- **Startup time of a full Electron process for `--mcp`.** If MCP clients time out, use the same
  fallback.
- **Codex MCP and web-search flags change between versions.** The Codex provider checks
  `codex --version` and states the minimum version it supports.
- **Agent quality differs across providers.** The search prompt was tuned on Claude. Codex and
  OpenAI-API searches may need prompt changes, which this spec doesn't pre-tune.

## Delivery order
Each step lands as its own PR on `main`. The old app keeps working until the cutover.
1. Scaffold (electron-vite, TS, frameless window, title bar, tray stub) beside the old code.
2. Port `core` (db, domain rules, migrations) plus the DB compatibility test.
3. Port the renderer, with IPC replacing REST, file handling and logos, so the UI matches.
4. Port the `--mcp` entry, the tool snapshot test, and the MCP connections settings.
5. Provider layer (all four modes) and the AI features: generation, research, interview
   questions and email.
6. Job searches: search configuration fields, "Fill fields from text…", `get_search_config`,
   the rewritten `jobtracker-job-search`, runner, limits, `search_runs`, Searches view,
   scheduler, Windows tasks and catch-up. Then the one-time migration of Ian's and Gabe's
   configuration, and retiring the person skills.
7. Data import, packaging, auto-update and the release workflow.
8. Cutover: delete `server/`, `web/`, the hosted-mode scripts and docs; rewrite
   `Architecture.md` and `README.md`.

## Resolved decisions
1. **Digest action links:** dropped. The digest has no reply-by-email actions either.
2. **Search instructions:** split into structured fields, plus a free-text Special instructions
   field (the existing `search_instructions` column).
3. **Person skills:** their content moves into each person's search configuration, and
   `ian-job-search` and `gabe-job-search` are retired. All person-specific search information
   comes from the configuration.
4. **AI setup:** one ordered list of providers. Each can be turned on or off and dragged into
   priority order. The app uses the highest enabled one and falls back down the list.
5. **Code signing:** none for now. The installer ships unsigned, and SmartScreen will warn on
   first install.
