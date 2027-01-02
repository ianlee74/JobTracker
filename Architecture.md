# JobTracker Architecture

JobTracker is a Windows desktop app (Electron + TypeScript) for tracking job applications for a
household: jobs, companies, contacts, interviews, tailored documents and automated job searches.
One rule shapes most of the design:

> **Local-first, one machine, no server.** Everything runs in one app on the user's PC, against
> one SQLite file. Nothing listens on the network. Claude reaches the data through a stdio MCP
> server that is the same executable started with `--mcp`.

The app was a Node web server with a React UI on `:7080` and an optional hosted mode until v2.
[docs/decisions/0086-electron-desktop-app.md](docs/decisions/0086-electron-desktop-app.md)
records why it moved and what was dropped.

## System overview

```mermaid
flowchart TB
    subgraph app["JobTracker.exe (Electron)"]
        R["Renderer (React)<br/>src/renderer"]
        P["jobtracker://app protocol<br/>src/main/protocol.ts"]
        RT["router.ts + routes-extra.ts<br/>the REST API, in-process"]
        S["Scheduler, tray, updater<br/>src/main"]
        RUN["Search runner<br/>src/search/runner.ts"]
    end
    subgraph core["src/core (plain Node)"]
        DB["db.ts<br/>schema, migrations, domain rules"]
        TOOLS["mcp-tools.ts"]
        GEN["generate / research / interview"]
        SEARCH["search.ts<br/>config, runs, lock"]
    end
    PROV["src/providers<br/>Claude Code CLI · Codex CLI · Anthropic API · OpenAI API"]
    MCP["JobTracker.exe --mcp<br/>(plain-Node child, stdio)"]
    CL["Claude Code / Desktop"]
    DATA[("%LOCALAPPDATA%\\JobTracker\\data<br/>jobtracker.db (WAL), postings, documents, logos")]

    R -->|fetch /api/*| P --> RT --> DB
    RT --> GEN --> PROV
    S --> RUN --> PROV
    PROV -->|search runs spawn| MCP
    CL -->|stdio| MCP --> TOOLS --> DB
    TOOLS --> GEN
    RUN --> SEARCH --> DB
    DB --> DATA
```

- **The REST shape survives without a server.** The renderer still calls `fetch('/api/...')`.
  A privileged `jobtracker://app` scheme serves the built page and answers `/api/*` in-process
  through `router.ts`, a port of the old HTTP handlers without HTTP, auth or roles. This kept the
  renderer port to a JSX→TSX rename, which protected the "appearance stays the same" requirement.
- **One executable, three modes**, chosen in [src/main/index.ts](src/main/index.ts) by its
  arguments:
  - None: the window.
  - `--mcp`: the stdio MCP server.
  - `--run-search <person>`: a headless search for the Windows scheduled task. When the app is
    already running, the run is handed to it.

  Electron's main process can't read stdin on Windows, so `--mcp` starts
  [mcp-node.ts](src/main/mcp-node.ts) as a plain-Node copy of itself (`ELECTRON_RUN_AS_NODE`).
  That copy inherits the client's pipes, and the parent decrypts API keys for it over IPC.
- **Processes share only the database.** The window, an MCP server started by Claude and a
  headless search are separate processes on one SQLite file in WAL mode with
  `busy_timeout = 5000`. The window polls `PRAGMA data_version` every 2 seconds and broadcasts
  `db.changed`, so writes from Claude or a search show up live.
- **The window has no Windows frame** (like Night Shift). [TitleBar.tsx](src/renderer/TitleBar.tsx)
  draws the window controls, the full-screen toggle and, when an update is ready, the Update
  button. It sits outside App and its error boundary; App portals its own controls (☰, the rail
  toggle, the person selector, ⚙) into the bar's two slots. Main reloads a crashed or failed
  page, and only lets a window navigate to the app's own document
  ([window-rules.ts](src/main/window-rules.ts)). See
  [0089](docs/decisions/0089-title-bar-and-settings-pages.md).

## Modules

| Area | Files | Role |
|---|---|---|
| Domain | [src/core/db.ts](src/core/db.ts) | Schema, idempotent migrations and every domain rule: validation, salary parsing, level classification, per-person URL dedup, person search fields. |
| MCP | [src/core/mcp-tools.ts](src/core/mcp-tools.ts) | The tool set: 32 tools, the 24 legacy ones plus `get_search_config` and the application tools (profile, queue, emailed security codes, standard answers). It also has a restricted search-run mode. |
| AI work | [generate.ts](src/core/generate.ts), [research.ts](src/core/research.ts), [interview.ts](src/core/interview.ts), [email.ts](src/core/email.ts) | Documents, company and posting research, interview questions, digest composition. Each calls `generate()` from the provider layer. |
| Providers | [src/providers](src/providers/index.ts) | Four providers with one interface: `status`, `models`, `generate` and an agent `run`. They sit in one priority list. |
| Searches | [src/core/search.ts](src/core/search.ts), [src/search](src/search/runner.ts), [src/main/search-schedule.ts](src/main/search-schedule.ts) | Search configuration and prompt, the `search_runs` records and lock, the runner, the scheduler, and Windows tasks. |
| Email monitoring | [src/core/job-emails.ts](src/core/job-emails.ts), [src/mail](src/mail/types.ts), [src/main/mail-monitor.ts](src/main/mail-monitor.ts) | Reading Gmail (IMAP) and Outlook (Microsoft Graph), matching and sorting employers' emails, verifying them, and the timer and sign-ins. [security-codes.ts](src/core/security-codes.ts) waits for the codes application forms email ([why](docs/decisions/emailed-security-codes.md)). See [email-monitoring](docs/decisions/email-monitoring.md). |
| Data | [src/core/paths.ts](src/core/paths.ts), [import.ts](src/core/import.ts), [src/main/data.ts](src/main/data.ts) | The data folder, importing another data folder, backups. |
| Settings | [src/core/config.ts](src/core/config.ts), [secrets.ts](src/main/secrets.ts) | `config.json` holds the provider list and app switches. API keys are encrypted with Electron `safeStorage`. |
| Shell | [index.ts](src/main/index.ts), [tray.ts](src/main/tray.ts), [updater.ts](src/main/updater.ts), [mcp-connect.ts](src/main/mcp-connect.ts) | Window, tray, single instance, updates, and Settings → MCP connections. |
| UI | [src/renderer](src/renderer/App.tsx) | React 19, plain `useState`, optimistic edits reconciled on `db.changed`. |
| Skills | [skills/](skills) | Editable Markdown prompts: documents, research, posting parsing, interview questions, the job-search workflow. `data/skills/<name>/SKILL.md` overrides a bundled one. |

Domain rules live in `db.ts`, not in routes or tools, because three front doors use them: the UI
API, MCP and the search runner. A rule written into one route would be missing from the others.

## AI providers

Settings → AI holds **one priority list** of four providers, each with an on/off switch and a
model:

| Provider | How it runs | Credentials |
|---|---|---|
| Claude subscription | `claude -p` (Claude Code CLI) | The CLI's own sign-in |
| ChatGPT subscription | `codex exec` (Codex CLI) | The CLI's own sign-in |
| Anthropic API | `@anthropic-ai/sdk`, with web search and fetch as server tools | API key (encrypted), or `ANTHROPIC_API_KEY` |
| OpenAI API | `openai` Responses API, web search, plus a local `fetch_url` tool | API key (encrypted), or `OPENAI_API_KEY` |

- **Dispatch:** the highest provider that is on and ready does the work.
  - A provider falls through to the next only on a `ProviderError` of `not_ready`,
    `signed_out`, `usage_limit` or `overloaded`. Real failures surface.
  - Status is cached for 60 seconds.
- **Subscription CLIs are hermetic:**
  - API-key variables are removed from their environment.
  - Prompts go on stdin, and system prompts go in a file (`--system-prompt-file`).
  - User settings are ignored: Claude gets `--setting-sources ""` and `--strict-mcp-config`;
    Codex gets `--ignore-user-config` and `--ephemeral`.
  - Tools are allow-listed.
  - PDFs reach them as extracted text.
- A skill's `model:` applies only to `claude-*` models on the two Claude providers. Elsewhere,
  the provider's own model is used.

## Automated job searches

Each person has search settings in Settings → Job search:

- **What to look for:** text fields ([search-fields.ts](src/shared/search-fields.ts)), ending in
  **Special instructions**, and `people.search_criteria`, the JSON answers on location, pay, job
  type and benefits ([search-criteria.ts](src/shared/search-criteria.ts)). `renderPersonSection`
  joins the criteria and the free-text `search_requirements` under "Hard requirements", with
  nice-to-haves apart. "Fill fields from text…" splits pasted free text into the fields.
- **The questions** ([SearchWizard.tsx](src/renderer/SearchWizard.tsx)) show in place of the page
  while a person's search is blank, and as the setup wizard's Job search step. They can start from
  the resume (`draftFromResume`), which fills empty answers and suggests improvements to the others. Searches never get the resume.
- **Analyze** ([analyze.ts](src/search/analyze.ts)) has the AI look for conflicts among the answers on
  screen and with the resume. It returns recommendations whose options are lists of small changes.
  [search-review.ts](src/shared/search-review.ts) drops options that don't fit the answers, and
  applies the one the user clicks to the unsaved form.
- **Favorite companies** (the ★ in Companies) aren't a search field: `renderPersonSection` lists
  them with their job boards, to be searched before anything else.
- **Application limits** (`companies.max_open_applications`): a company where the person has that many
  open applications is left out of the favorites, listed to be skipped, and its jobs are refused by
  `add_jobs` ([why](docs/decisions/application-limits.md)).
- **One company:** Search jobs in Companies starts a run with `search_runs.company` set. The prompt
  limits it to that company, and `add_jobs` and `update_job` refuse any other. It doesn't count as the
  day's scheduled search, which waits for it to finish.
- **When:** a weekly schedule (days and a time), and optionally a Windows scheduled task, so
  searches run while the app is closed.
- **Limits:** how many jobs a run may add, and its time limit.

A run ([runner.ts](src/search/runner.ts)) works like this:

1. **Lock:** `startRun` inserts a `search_runs` row inside `BEGIN IMMEDIATE`. It refuses if the
   person already has a running run with a heartbeat less than 2 minutes old. Older ones are
   marked failed ("Interrupted"). The runner writes a heartbeat every 30 seconds.
2. **Agent:** the provider's `run` gets the system prompt: the `jobtracker-job-search` skill
   plus the person's configuration. The CLIs spawn `JobTracker.exe --mcp --search-run <id>` as
   their MCP server. The API providers use the same tools in-process through an in-memory
   transport.
   **Pages that need a browser:** many job boards fill in only once their scripts run, so the AI
   provider's own fetch sees nothing. `read_web_page` ([page-reader.ts](src/main/page-reader.ts))
   opens the page in a hidden window and returns its text and links; the MCP child asks its
   Electron parent for it, as it does for PDFs. It knows no particular site. The window has its
   own in-memory session, can't reach the local network, and only clicks labels that read
   (`mayClick`). A site that refuses it is reported, not worked around.
3. **Guard rails in the MCP search-run mode:**
   - Only the search tools are listed.
   - `add_jobs` is limited to the run's person and stops at the job limit (`limit_reached`).
   - `update_job` may only mark an older New or Interested job "No Longer Available";
     `confirm_jobs_open` records the ones found still open.
4. **End:**
   - The final message becomes the run's report (Markdown).
   - The transcript goes to `data/search-runs/<id>.jsonl`. **Open transcript** writes it as a page
     next to it (`<id>.html`, `src/search/transcript-page.ts`) and opens that.
   - A toast opens the Searches page.
   - A failed provider falls through to the next one only if no job was added yet.

The in-app scheduler checks every 30 seconds while the app runs, in the window or the tray.
**Catch-up** runs a search that was missed today when the app starts. The Windows task
(`schtasks /Create /XML`, interactive token, `StartWhenAvailable`, `IgnoreNew`) covers times
when the app isn't running.

## Data model

```mermaid
erDiagram
    people ||--o{ jobs : person_id
    people ||--o{ search_runs : person_id
    jobs ||--o{ job_documents : job_id
    people ||--o{ email_accounts : person_id
    jobs |o--o{ job_emails : job_id
    companies |o..o{ jobs : "by company name"
    companies ||--o{ company_flags : "by company name"
    people ||--o{ company_flags : person_id
    contacts }o..o{ companies : "by company name"
    interviews ||--o{ interview_jobs : ""
    interviews ||--o{ interview_attendees : ""
    interviews ||--o{ interview_questions : ""
```

- **`jobs`** is unique per `(person_id, url)`, so `add_jobs` can resend a whole day's findings
  without touching tracked statuses or notes.
- **`people`** carries per-person settings: resume path, documents folder, digest address,
  preferred name, and the search fields and schedule. `deletePerson` removes a person with every row
  that is only theirs in one transaction. The route backs up the database first, and refuses for the
  last person and while their search runs.
- **`companies`** is shared. Favorite and not-interested flags are per person in
  `company_flags`, with the person's open applications there that aren't tracked.
- **`job_emails`** keeps each employer email once per person, with its text, what it says, whether
  it was verified, and the status it changed. `job_id` is empty until the person says which job it is.
  `email_accounts` holds the mailboxes and how far each was read; their secrets are in `secrets.json`.
- **`users`, `sessions` and the feedback-token column** belong to the dropped hosted mode. They
  stay in the schema so a v1 database opens unchanged, and nothing reads them.
- **Migrations** run when `db.ts` loads. Each one checks `PRAGMA table_info` and applies itself
  only if needed, so any older database upgrades on first open.

## Document generation

Generated documents must look like the user's real resume and must never invent their history.
The design follows from that:

- **Same format, same look** ([resume-source.ts](src/core/resume-source.ts)): the new document has
  the standard resume's own file format. The model gets the resume's source and one set of rules,
  whatever the format, and writes new content in that source's own terms. Each format only supplies
  how its source is shown and how the answer is checked and turned back into a file:
  - **Word:** the model gets `document.xml` (without revision ids and spell-check splits) and the
    styles it uses. The new XML is zipped into a copy of the resume, so styles, numbering, theme,
    headers and page setup are the person's own. The root tag and final `sectPr` are copied
    mechanically, and references to relationships, lists or styles the package lacks are rejected.
  - **PDF:** a PDF has only placed glyphs, so [pdf-layout.ts](src/core/pdf-layout.ts) reads the
    text, fonts, colors, boxes and rules with pdf.js, [pdf-icons.ts](src/core/pdf-icons.ts) turns
    its icons (outlines, icon-font characters, small images) into SVGs that sit in the text like
    characters, [pdf-fonts.ts](src/core/pdf-fonts.ts) makes web fonts of its embedded ones and tells
    bold and italic apart by their shapes when the names don't, [pdf-content.ts](src/core/pdf-content.ts)
    finds the paragraphs, bullets, tabs, columns and running headers, and
    [resume-html.ts](src/core/resume-html.ts) writes them as HTML with one CSS class per look. The
    model writes a new body with those classes, and [print-pdf.ts](src/main/print-pdf.ts) prints it
    in a hidden window with no scripts and no network. The plain-Node MCP server asks its Electron
    parent to print.
  - **HTML, Markdown and text:** the file itself is the source. A web page keeps its own head.
  - A resume whose look can't be read (a scan) gets the app's neutral template
    ([skills/templates/resume.docx](skills/templates/resume.docx), built by
    [scripts/build-resume-template.mjs](scripts/build-resume-template.mjs)) and its named styles.
  - A skill opts in with `match_resume: true`, so a customized skill written against the app
    template's style names keeps working.
- **Validation and retries:** each output is checked for its format's own errors (Word rejects malformed
  XML), for its word budget (the skill's `max_words`, or the length of the person's own resume) and,
  for a PDF, for its page count, with up to 3 attempts that feed the problem back.
- **Facts and injection:**
  - The standard resume is the only source of facts.
  - The posting is framed as data, not instructions.
  - Special instructions for this one application go in their own prompt section. A cover letter
    also gets the person's standing `cover_letter_instructions` (Settings → Applying) before
    them; searches never see those.
- **Skills are Markdown.** `model:`, `match_resume:`, `template:` and `max_words:` in each skill's frontmatter
  configure each document type. Research and posting parsing use the same pattern, and their
  skills double as the procedure Claude follows over MCP.

## Applying

Two ways: one job from its Apply tab, or several through the application queue.

**The queue** ([queue.ts](src/core/queue.ts), table `application_queue`) is filled by the jobs list's
Start applying and worked through by a Claude Code session that has both Chrome and JobTracker's MCP
server, with `next_application` and `finish_application`. That session is the
built-in assistant, or one the person starts with Copy prompt. The state is in the
database, not in the prompt, so a new session can resume. A job left `in_progress`
comes back with `resumed: true` because it may already have been submitted. A filled-in job
is `ready` until the person submits it; `next_application` answers `wait: true` once
`people.apply_max_open` (default 3) are ready. Claude still fills one form at a time, so there is one
`in_progress` job. A job whose status is changed elsewhere leaves the queue, and so
does one flagged `via_recruiter`; `applyRefusal` ([application.ts](src/core/application.ts)) keeps such a job out of
every way to apply, as it does a job whose company's limit on open applications is reached. The person clicks Submit. An application refused over the
employer's limit on open applications is recorded as `limit_reached`, which saves the limit on the company and skips
the jobs still queued there. Neither tool is available to
automated search runs.

**Still open?** [availability.ts](src/core/availability.ts) guards every start: `generateJobDocuments`,
`next_application`, `get_application_profile` and the Apply tab's copy button. It looks at the posting
(the `check-availability` skill with web access, else the page's HTTP status and text) when
`jobs.availability_checked_at` is over 12 hours old, and only for New and Interested jobs whose form isn't being
filled in yet. Only a clear "closed" stops the work; an unclear answer leaves its reason in
`availability_note` and the timestamp as it was, so the next start checks again.

Start applying also takes jobs without documents. The page (`applyWaiting` in [App.tsx](src/renderer/App.tsx))
remembers them while it writes their documents, one job at a time, and queues each when it has both, so the queue only
ever holds jobs that can be filled in. It passes the pick's earlier jobs (`earlier_ids`), which keeps
their order and finished rows. Like the documents line itself, the waiting list ends with the page. If the
person stopped the assistant, later jobs are queued without starting it again.

**The assistant** ([assistant.ts](src/main/assistant.ts)) is a windowless `claude -p` process per person
that speaks stream-json both ways, on their Claude subscription with API keys and tokens removed,
with `--chrome` and the app's own MCP server. None of the person's Claude settings are loaded, and it
has no shell or file-writing tools. [assistant-session.ts](src/main/assistant-session.ts) keeps the
conversation in the main process, so a page reload loses nothing, and
[Assistant.tsx](src/renderer/Assistant.tsx) draws it. It leaves out Claude's actions and what it says between
them; decisions reach the person through the note of `finish_application`. Questions don't hold Claude up: each is answered at once with
"the answer will come as a message", and stays on screen until then. A job recorded as `needs_you` with no
question makes the session tell Claude to ask one. Claude Code sends each browser action to the app as a
`can_use_tool` request; [assistant-policy.ts](src/main/assistant-policy.ts) allows what filling in the
queued jobs needs and turns the rest into questions for the person. That includes `finish_application` "ready" with a salary
outside the posted range ([salary.ts](src/shared/salary.ts)), which `finishApplication` also refuses for any
other session unless the person confirmed it. Recognizing Submit there
is a safeguard by name, not a guarantee. "Approve and submit" allows it for one job, and only in the tab whose
form was filled in for that job. For `save_application_answers` the person picks and rewords the answers on the card,
and the session replaces the call's input with what they kept. The process lives until the conversation is cleared or the app quits.
**Clear** (`clearAssistant`) stops it and deletes the saved conversation. It refuses while the queue has jobs `in_progress`, `ready` or
`needs_you`, whose tabs only this conversation can see, unless the call names each of them as cancelled; those leave the queue. It always refuses while
Claude is pressing an approved Submit.

**One Claude account:** searches, documents and the assistant all use Claude Code's saved sign-in. `subscriptionEnv`
([cli.ts](src/providers/cli.ts)) removes `CLAUDE_CODE_OAUTH_TOKEN` along with the API keys: it could belong to another account,
and Claude in Chrome doesn't work with it. [claude-account.ts](src/main/claude-account.ts) checks the sign-in at start, every 15 minutes
and when the window gets focus, and hears from each call that Claude refuses. While it is missing, the title bar and the
assistant's panel show **Sign in to Claude**. [claude-login.ts](src/providers/claude-login.ts) runs `claude auth login` without a window:
it opens the browser, and takes a pasted code when the page can't reach this computer. Afterwards an assistant that was
waiting starts with what it had been told.

The conversation outlives the process. What the panel shows, and which job's form each tab holds, is saved in
`data/assistant/<person id>.json`, and Claude Code keeps its own transcript. The next process runs with
`--resume <session id>`: Claude in Chrome ties its tab group to that id, so this is also what gives Claude its tabs
back; a new conversation can't see them. The first message after a restart tells Claude to look at its tabs and
carry on in them (in the message, because Claude Code reuses the system prompt it recorded). Nothing
is resumed until the person does something. Approvals to submit are never saved. When the transcript is gone a new conversation takes over,
and when a tab is gone (the browser was closed) its form no longer counts as ready to submit by Claude.

**Bug reports and feature requests** ([feedback.ts](src/main/feedback.ts), [ReportForm.tsx](src/renderer/ReportForm.tsx))
become issues in this public repository. A token in the app could be taken out and abused, so each person signs in to
GitHub once with the device flow, and the issue is theirs. The sign-in is kept in `secrets.json`. `GITHUB_CLIENT_ID` names a
GitHub App that may only write issues, only where it is installed; while it is empty, or with one click when sending
fails, the app opens GitHub's new-issue page filled in. To set it up: register a GitHub App with **Enable Device
Flow** on, no webhook, and the repository permission **Issues: Read and write**; let any account install it;
install it on this repository; and put its client ID in `feedback.ts` (`JOBTRACKER_GITHUB_CLIENT_ID` overrides it for testing).
The assistant has a `report_issue` tool, which other MCP clients don't get. The call becomes the same form in its panel, holding Claude's draft; the
panel sends it, and the tool only passes on the outcome.

**Interviews** ([answer-interview.ts](src/core/answer-interview.ts)): instead of answering a question, the
person can have Claude interview them about it. This doesn't go through the assistant's own process, which may be
busy with other forms for minutes. Each turn is one generation through the provider list with the whole
interview in it, and returns the next question or a draft. The interview is kept with its question in
`AssistantSession`, with what the person is typing, so hiding the panel, a failed turn, a restart or Claude repeating the
question loses nothing. **Customize** on a suggested draft opens the same view with that draft in it, without a generation until the person asks for a change. It also goes on while the assistant is paused. If the question goes away first, what they said is left in the panel's log. Only the approved
text reaches the assistant, to be entered word for word.

The session must see the real database. The Claude desktop app is a packaged Windows app, so a new
AppData folder created by anything it starts is private to it. [private-copy.ts](src/core/private-copy.ts)
stops JobTracker from creating or using such a copy, and the MCP server then serves one tool that
explains the problem.

**The Apply tab:**

A job's Apply tab copies a prompt for Claude in Chrome and opens the posting in the default
browser ([application.ts](src/core/application.ts)). The extension's side panel (a Cowork session)
has the user's plugins and connectors but may not reach the local stdio MCP server, so the prompt
is self-contained: the job, the files to attach, the
`job-application-filler` skill and the person's standard answers file (`people.answers_path`,
default next to the resume, created from a template on first use). The app can't open the
extension's side panel itself (there is no link or API for it), so the tab tells the person to
open it and paste. Over MCP,
`get_application_profile` and `save_application_answers` serve the same skill, and new
answers are appended to the file; one row is replaced only when `replaces` names its question, and the assistant's
approval card then shows the old answer. The skill has Claude ask for and save the fact behind a question
(a start date, a limit), not the form's yes or no, and work out each form's answer from it and the `today` that
comes with the answers. When a fact and another row disagree, it asks which is right.
The answers don't repeat the resume, so the prompt and the profile also carry the standard
resume's text (a tailored one leaves things out).

**Reviewing the answers** ([answers-review.ts](src/core/answers-review.ts)): `get_application_answers` returns the file, the
resume's text and the `standard-answers-review` skill, and `update_application_answers` changes rows named by their
question, all or none, after copying the file to `data/backups`. Lines outside the tables can't be changed. In the assistant,
the policy works out the changes from the file itself and shows each one before and after; one that can't be made is
refused without asking the person. The assistant's `review` call starts a conversation whose first message holds off
the queue (`reviewIntro`).

## Files and postings

- **Real paths:** the renderer can get a dropped file's real path (`webUtils.getPathForFile`
  through the preload bridge). So the old browser workaround (resume snapshots in the data
  folder) is now only a fallback.
- **Dropped postings** are copied to `data/postings/` and tracked by their `file://` URL.
- **Opening local files:** `/api/local-file` serves a local file only if that exact URL is a
  tracked job's posting.

## Data folder, import and updates

- **Data folder:** `%LOCALAPPDATA%\JobTracker\data` by default. `JOBTRACKER_HOME` or
  `JOBTRACKER_DATA_DIR` override it, for tests and scratch copies.
- **Setup wizard:** [setup.ts](src/core/setup.ts) keeps `setup: { status, step }` in `config.json`.
  - The first window decides once: a database with nothing but the blank "Default" person gets the
    wizard ([SetupWizard.tsx](src/renderer/SetupWizard.tsx)), and an upgrade never does.
  - Each step saves through the same routes as Settings. The next start resumes at the saved step.
  - `JOBTRACKER_NO_FIRST_RUN` hides it, for automated runs.
  - **＋ Add person…** opens it with `PERSON_STEPS` ([setup.ts](src/renderer/setup.ts)): only what
    belongs to a person, plus an Applying step. The person is added on leaving the Name step.
    Nothing goes in `config.json`; **Finish setting up** works out the next step from what is missing.
- **Import:** the wizard and Settings → Data import another data folder, after a restart:
  - `VACUUM INTO` takes a consistent copy, even while the old server has the database open.
  - Postings, logos and resume snapshots are copied.
  - Paths that pointed into the old folder are rewritten.

  The replaced database is kept in `data/backups`.
- **Updates:**
  - electron-updater checks GitHub Releases at startup and hourly, and downloads in the
    background.
  - The title bar shows **Update** when an update is ready.
  - Installing (now or on quit) waits for any running search and for the Assistant (while Claude
    works or waits for an answer), and backs up the database first. The button says which.
  - After an update, a pop-up lists the changes in every release since `whatsNewSeen` in
    `config.json` ([whats-new.ts](src/main/whats-new.ts)). They are the PR titles in the GitHub
    release notes, so a PR title is what people read.
  - The installer is per-user NSIS and **not code-signed**.
- **Releases:** pushing a `vX.Y.Z` tag runs [release.yml](.github/workflows/release.yml) on a
  Windows runner and publishes the installer and `latest.yml`. [ci.yml](.github/workflows/ci.yml)
  runs typecheck, tests and the build for pull requests.

## Testing

`npm test` (Vitest) covers:

- **Legacy compatibility:** the legacy database fixture opens and round-trips.
- **MCP:** the tool set against a snapshot of names and arguments.
- **Search runs:** the lock, tool filtering, the job cap and the restricted `update_job`.
- **Email monitoring:** sorting, verifying, corrections, and the Outlook reader against canned replies.
- **Pieces:** the import's path rewriting, the Windows task XML, provider dispatch and the
  date/document helpers.

`e2e/smoke.mjs` starts the built app with Playwright against a scratch home and takes
screenshots. Real AI runs are checked by hand on scratch copies of the database, never the live
one.

## Left out on purpose

| Not built | Why |
|---|---|
| Hosted mode, sign-in, roles, remote MCP | One machine, one household. The desktop app plus stdio MCP covers it without a server to secure. |
| Digest feedback links | They needed a public server. The digest is still composed, and replies come back by email. |
| Code signing | Cost and setup for a household app. SmartScreen warns on first install. |
| An ORM, a router or a state library | Hand-written SQL, a few views and `useState` are smaller than the frameworks. |
