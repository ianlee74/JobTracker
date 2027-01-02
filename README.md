# JobTracker

A local job-search tracker for a household, as a Windows desktop app. It tracks jobs,
companies, contacts and interviews for **several people**, writes tailored resumes and cover
letters, and runs **automated job searches** on a schedule. Everything stays on your PC in one
SQLite database. There are no accounts and no server.

Claude (Claude Code or Claude Desktop) can use the same data through JobTracker's MCP server.

## Install

Download `JobTracker-Setup-<version>.exe` from the
[latest release](https://github.com/ianlee74/JobTracker/releases/latest) and run it. It installs
for your Windows account only and needs no admin rights. The installer isn't code-signed, so
Windows SmartScreen may warn the first time: choose **More info → Run anyway**.

Installed copies update themselves. When an update has downloaded, the title bar shows
**Update to x.y.z**. It installs then, or when you quit, but never during a job search.
The first time a new version opens, a pop-up lists what changed in every release since the version
you had.

### First start

A setup wizard asks for your name, an AI provider, your resume and what you're looking for. With an
AI provider ready, it can suggest answers about your job search from your resume. It ends by
starting your first job search, if you want one. You can skip any step, or all of it: the empty Jobs
page then offers **Finish setting up**. **Settings → App → Run setup again** opens it for the
selected person.

**Tracking jobs for someone else too?** Choose **＋ Add person…** in the person menu. The same wizard
asks for their name, resume, job search and application details, and skips what is already set up
for the app, such as the AI provider.

**Already have JobTracker data?** Choose **I already have JobTracker data…** on the wizard's first
page and pick the data folder (the one with `jobtracker.db`, e.g. `C:\Code\JobTracker\data`).
JobTracker restarts and copies the database, postings, logos and resume snapshots, and fixes paths
that pointed into the old folder. You can also do this later from Settings → Data. The old folder is
left untouched.

## The window

The title bar holds the app's controls:

- **☰** shows or hides the sidebar. On a narrow window it opens the sidebar as a drawer.
- **⇤** collapses the sidebar to icons only (hover an icon for its name and count). **⇥** expands
  it again. JobTracker remembers the sidebar's state.
- The **person selector** at the top right picks whose jobs you see, or adds a person.
  To remove one, pick them and choose **Remove** at the bottom of **Settings → Profile**. Their jobs, interviews, emails
  and searches go with them. JobTracker saves a backup in `data\backups` first, and files such as resumes stay.
- The **bug** icon reports a bug or requests a feature, as an issue in JobTracker's public GitHub list. You write
  and send it in the app. GitHub needs to know who it is from, so the first time you sign in to a (free) GitHub account
  with a short code. You can also ask the assistant, for example "Report that the salary filter forgets my choice":
  it drafts the report, and you edit and send it.
- **⚙** opens **Settings**, a full-window page: **← Back** at the top left and a page per section
  (Profile, Job search, Resume & documents, Applying, Email, AI, MCP connections, Skills, Data, App). The person
  sections share one **Save settings**; switching sections keeps unsaved edits.
- **⛶** (or **F11**) toggles full screen. The title bar stays visible there, with
  **Exit full screen** and Close.

In the job details, **⋯ → Job #123** copies the job number.

If the app ever shows **Something went wrong**, **Reload** brings it back. No data is lost.

## AI providers

Document writing, research, posting parsing, interview questions and job searches use the
providers in **Settings → AI**. You can put them in order and switch each one on or off.
JobTracker uses the highest one that is on and ready, and moves to the next only when one is
signed out, out of usage or overloaded.

| Provider | Needs |
|---|---|
| Claude subscription | [Claude Code](https://claude.com/claude-code) installed and signed in: choose **Sign in to Claude** in the title bar |
| ChatGPT subscription | [Codex CLI](https://github.com/openai/codex) installed and signed in (`codex login`) |
| Anthropic API | An API key (stored encrypted), or `ANTHROPIC_API_KEY` in your environment |
| OpenAI API | An API key (stored encrypted), or `OPENAI_API_KEY` in your environment |

JobTracker uses one Claude account for everything: the one Claude Code is signed in to on this computer. A
`CLAUDE_CODE_OAUTH_TOKEN` in your environment is ignored, because it could belong to another account.

Each provider has a model setting; leave it on the default unless you have a reason.

## Automated job searches

Each person's **Settings → Job search** describes what to look for:

- **A wizard:** while a person's job search is blank, the page asks the questions one at a time.
  **Walk me through it** runs it again.
- **Start from my resume:** the AI reads the resume once and suggests a profile, roles, industries,
  job categories and home area for you to check. Answers you already have stay, with a suggested
  improvement below each to use or turn down. **Update from resume…** does the same later, beside
  what you have now. Searches use the saved answers and never get the resume.
- **Analyze:** the AI checks all the answers together for conflicts with each other and with the
  resume. Each recommendation shows what would change, with a button for each way to settle it.
  Nothing changes until you click one, and nothing is saved until you save settings.
- **Requirements:** remote, hybrid or on-site, countries (starting with your own), commute and travel, minimum pay, job type, and
  benefits as must have or nice to have, plus your own. A job whose posting doesn't mention a
  must-have benefit is kept with a note to check it.
- **Job categories:** the labels a search puts on the jobs it adds, shown in the Category column.
- **Also tell me about:** anything else each search's report should mention. Click a search in
  **Searches** to read its report.
- **Favorite companies:** star a company in **Companies** and every search checks its job boards
  first, before searching anywhere else. The report says how each one went.
- **Application limits:** some companies allow only so many open applications at once. Enter that number on
  the company's page, and searches skip the company while you have that many open there.
- **Special instructions:** anything else, in free text.
- **Fill fields from text…:** paste an old block of instructions and the AI proposes how to
  split it into the fields. You pick which ones to fill.
- **Schedule:** days of the week and a time. Searches run while JobTracker is open or in the
  tray (Settings → App → keep running in the tray).
- **Windows scheduled task:** tick it and the search also runs when JobTracker is closed. It
  starts JobTracker in the background, runs the search and exits.
- **Limits:** the most jobs one search may add (default 10) and how long it may run (default 30
  minutes).
- **Run now:** start a search straight away.
- **One company:** **Search jobs** next to a company in **Companies**, or on its page, runs the
  search on that company alone. Your requirements and limits still apply.

**Searches** in the sidebar shows every run:

- While a search runs: live progress and **Cancel**.
- When it finishes: the AI's report, the jobs it added, and a link to the full transcript.
  The transcript opens in your browser, with its web addresses as links.

A search follows the `jobtracker-job-search` skill:

1. It reads the person's configuration.
2. It learns from the statuses and company flags already tracked.
3. It searches the person's favorite companies first, then everywhere else, and checks them on the employer's own pages.
4. It adds the best matches straight to the person's jobs, and fills in profiles for new
   companies.
5. It may mark an older New or Interested job "No Longer Available" when its posting has closed.

Nothing else is changed. Only one search runs per person at a time.

## Connecting Claude via MCP

JobTracker is its own MCP server: `JobTracker.exe --mcp` speaks MCP over stdio. It works with
or without the window open.

**Settings → MCP connections** shows Claude Code and Claude Desktop. Use **Connect** on either
one to register JobTracker (replacing an older `jobtracker` entry), or copy the snippet to
register it yourself:

```
claude mcp add --scope user jobtracker -- "%LOCALAPPDATA%\Programs\JobTracker\JobTracker.exe" --mcp
```

Claude can then add each day's findings with `add_jobs`. Duplicate URLs are skipped, so it's
always safe to send everything. For a search run by Claude itself, call `get_search_config`
for the person and follow the `jobtracker-job-search` skill. JobTracker's own searches use the
same configuration.

### MCP tools

### MCP tools

| Tool | Purpose |
|---|---|
| `add_jobs` | Add new opportunities for one person (bulk); URLs that person already tracks are skipped, and so are titles they already marked Not Interested at the same company (reposts) unless `include_previously_rejected` is set |
| `list_jobs` | List/filter by person, status (one or an array), company, text search, or date range (`since` / `until`), paged with `limit` / `offset`; `brief: true` returns just the key columns |
| `get_job` | Fetch one job by id or URL |
| `update_job` | Change status, rejection reasons / missing skills, notes (replace or append), salary, etc. |
| `summarize_jobs` | Have JobTracker read the postings of the given jobs, or of a person's jobs with a status, and fill in their summary, expectations, work mode, travel and the skills they ask for (a few per call; jobs that have a summary are passed over unless `refresh` is set) |
| `confirm_jobs_open` | Record that these jobs' postings were just seen to be open, so JobTracker doesn't check them again for 12 hours |
| `delete_job` | Remove an entry (prefer status "Not Interested") |
| `read_web_page` | Open a public page in a hidden browser and return the text and links it shows, for job boards that a plain fetch sees as empty; can use the page's search box, filters and paging, and never applies or signs in |
| `get_summary` | Counts by status + latest find date (optionally per person) |
| `list_companies` | Every company with tracked jobs or saved info, incl. profile fields and the given person's favorite / not-interested flags; `names` picks companies, `brief: true` drops the long text fields |
| `add_company` | Add a company before any of its jobs are tracked, optionally with profile fields |
| `update_company` | Save company info (website, type, size, ticker, revenue, interview questions), notes, and referrals; mark it a person's favorite (every search checks it first, and its jobs win sort ties for them) or "not interested" (its jobs hide for them) — both flags are per person and mutually exclusive: setting one clears the other |
| `research_company` | Have JobTracker research a company on the web (with the AI provider, following the `research-company` skill) and propose its profile; `apply: true` saves it |
| `list_people` | The tracked candidates, with job counts, per-person config and their job-search configuration |
| `add_person` | Add a person to track jobs for |
| `update_person` | Rename a person, set their preferred name (how cover letters are signed), email address, or any job-search field |
| `get_search_config` | One person's job-search configuration, ready to follow: the fields, the rendered prompt section, the limits and whether it is complete enough to search |
| `list_interviews` | A job's interviews, each with type, time, attendees (contacts), Markdown notes, and Q&A |
| `add_interview` | Record an interview for a job (type, time, other jobs it also covers, attendees by name — contacts are created as needed — and questions to ask) |
| `update_interview` | Change type/time/notes (replace or append), link/unlink jobs, add or remove attendees, add questions, record answers, delete questions |
| `delete_interview` | Remove an interview and its Q&A (contacts stay) |
| `generate_interview_questions` | Have JobTracker propose questions for one interview (the AI provider, following the `interview-questions` skill); save the keepers with `update_interview` |
| `list_contacts` / `add_contact` / `update_contact` | The recruiters, hiring managers and interviewers the candidate deals with, reused as interview attendees |
| `generate_interested_email` | Compose the digest email of one person's `Interested` jobs |
| `generate_documents` | Tailored resume + cover letter for one job |
| `configure_document_generation` | View/set one person's standard resume path, documents folder and standard application answers file |
| `get_application_profile` | Everything needed to fill one job's application form: the job and its URL, the person's standard application answers, and the files to attach |
| `next_application` | The next job in a person's application queue, with everything needed to fill in its form and the instructions to follow |
| `finish_application` | Record how a queued application stands: `ready` (filled in, waiting for you to submit), `applied` (sets the job to Applied), `closed` (sets it to No Longer Available), `needs_you`, `skipped`, or `limit_reached` (the company takes no more open applications from you; saves its limit) |
| `get_security_code` | The security code an application form emailed you, read from your connected mailbox (waits up to 45 seconds for it) |
| `save_application_answers` | Add new question/answer rows, worded as reusable facts, to a person's standard application answers file, or replace a saved answer with a better one |
| `get_application_answers` | A person's whole standard answers file and resume text, with the `standard-answers-review` skill, for reviewing it |
| `update_application_answers` | Change, merge, move or remove rows of that file after the person agreed; keeps a backup |


Statuses: `new`, `Interested`, `Not Interested`, `Applied`, `No Response`, `Interviewing`, `Offer`, `Accepted`, `Declined Offer`, `Rejected`, `Withdrew`, `No Longer Available`, `Duplicate`. The drop-downs group them as Deciding, Applied, Finished and Listing.

While a job is `new`, `Interested` or `Not Interested`, its header has two buttons. **Interested** (thumbs up) sets the status at once. **Not interested** (thumbs down) asks why first, next to the job's summary and the skills it asks for. When the list no longer shows the job, for example when it is filtered to New, the next one opens, and **Undo** takes the decision back.

- `Not Interested` — **you** passed on the job, with any number of reasons (below) or none. It includes the former `Not Moving Forward` status: existing jobs are moved over when the app starts, after a backup of the database, and older callers can still send the old name.
- `Rejected` — the **employer** turned you down.
- `Withdrew` — you dropped out after applying or interviewing.
- `No Response` — an application that has gone quiet. Each job records when its status last changed (`status_changed_at`); an `Applied` job with no change for 21 days shows a one-click "mark No Response?" nudge under its status.
- `Accepted` / `Declined Offer` close out an `Offer`.
- `No Longer Available` — the posting closed or was filled.
- `Duplicate` — another copy of a job already tracked (e.g. a second URL for the same req). Duplicates are hidden from the job list unless you pick `Duplicate` in the status filter, and are kept rather than deleted so a daily search never re-adds that URL.

The closed-out statuses (`Not Interested`, `Declined Offer`, `Rejected`, `Withdrew`, `No Longer Available`, `Duplicate`) get no summary tile but stay in the status filter.

`Not Interested` takes any number of **reasons** (`rejection_reason`, one per line; MCP callers can send a list):

- The work: `Not Interested in the Work`, `Not Interested in Industry`, `Too Much Travel`, `Not Full-Time / Contract`
- My fit: `Not Qualified`, `Over Qualified`
- Pay: `Low Salary`, `Missing Benefits`
- Location: `Not Remote`, `Location Restricted` (remote but not open to your state or time zone), `Location / Commute`
- The company: `Not Interested in Company`, which also offers to hide all of its jobs
- The listing: `Already Applied / Cooldown`, `Not a Job Posting` (a careers portal, program page or search results rather than one opening)
- Something else, in your own words. The text box suggests the ones already used, so the same idea gets the same words.

**Duplicate Job Post** is offered there too, but gives the job the `Duplicate` status instead. `Not Qualified` asks for the **missing skills** (`missing_skills`, comma-delimited, e.g. `Kubernetes, Go`). It lists the skills the posting asks for (`posting_skills`), which a search and **Summarize** save. For a posting that hasn't been read for them, it lists skills you picked before and offers to read it. Reasons are matched case-insensitively, and reasons and missing skills are cleared when the status changes to anything else.

`Applied` prompts for two optional **application details**: the **proposed salary** (`proposed_salary` — the minimum annual salary you specified in the application, if it asked) and **application notes** (`application_notes` — anything about the application process worth remembering later in an interview). In the UI the prompt opens under the status right after the change and collapses to a one-line summary when you click Done; click the summary (or edit the job) to change them later. Unlike the reasons for passing, these are **kept** when the status moves on to `Interviewing`, `Offer`, or anything else — that's when they're most useful — and they can be set or cleared through `update_job` at any time.

## Companies

**Companies** in the sidebar opens a page that lists every company — those with tracked jobs and those added directly — with its type, employee count, ticker symbol, revenue, website, how many of the selected person's jobs it has, and how many of their applications there are active (Applied, No Response, Interviewing or Offer, plus any you noted as open there but not in JobTracker); filter by text, sort by any column, star favorites in place, and click a name to open the company's page. Every job search checks the person's favorites first, using their saved job boards, before searching anywhere else. Favorites and **Not Interested** are per person — starring a company for the selected person leaves everyone else's view alone, and a signed-in user sets their own. They are also mutually exclusive: starring a not-interested company clears that flag, and marking a favorite not interested drops the star. **+ Add company** creates a company before any of its jobs are tracked (only the name is required; spell it the way its postings will, since jobs are matched to companies by name) and opens its page, where the rest can be filled in or researched. Claude can do the same with the `add_company` MCP tool or `POST /api/companies`.

Each company's page (click its name on a job or on the companies page) has its **website**, **company type**, **employee count**, **ticker symbol** (`ticker` — if the company is publicly traded; it links to Fidelity's research page for that symbol), **gross revenue** (`gross_revenue` — the current annual figure as free text, e.g. `$245.1B (FY2024)`), notes, **interview questions** (`interview_questions` — questions to ask the company if you interview with them, one per line), and referrals. **✨ Research with Claude** on that page has Claude search the web for the company (it needs an AI provider, see below) and come back with a proposal: values for the profile fields, shown next to what is saved now, a set of interview questions grounded in what it found, plus a short briefing — what the company does, size and ownership, engineering signals, employer reputation, recent news — with its sources. Nothing changes until you click **Apply**, which fills the fields, adds the questions to the list (duplicates skipped), and appends the dated briefing to the notes; **Discard** throws it away. A confidence badge appears when Claude wasn't sure it found the right company (the tracked job postings' URLs are given to it to disambiguate). The same research is available to Claude through the `research_company` MCP tool.

**Most open applications allowed** on that page is for companies that limit how many applications you can have open at once. Jobs marked Applied, No Response, Interviewing or Offer count as open, for each person separately. At the limit the company is tagged **At limit**, and job searches skip it, even a favorite, until one of those jobs moves to another status. **Open here but not in JobTracker** adds applications that aren't tracked. Jobs you could still apply for there show **Max applications submitted**, their checkboxes are disabled, and JobTracker writes no documents and starts no application for them until one closes; **Start applying** checks this again at that moment. When an application is refused over the limit, Claude fills both in: the limit the site states, or, if it states none, the number you have open now.

What the research looks for and how it reports it is the **`research-company` skill** (`skills/research-company/SKILL.md`): its body is the research prompt and its `model:` frontmatter picks the model, so edit that file to change what gets researched. The skill is also written to be followed directly — a Claude session that can search the web itself (Claude Code, Cowork) can research a company by that procedure and save the result with `update_company` (`ticker`, `gross_revenue`, `add_interview_questions`, `append_note`), which is what the job-search skill does for new companies.

Any job can record who **referred** you to it (`referred_by` — a person's name). Each company keeps a **referrals** list (`referrals` on the company — everyone who has referred you to that company's jobs, comma-delimited), and the two stay in sync automatically: a new `referred_by` name is added to its company's list, and the list is offered as a drop-down for `Referred by` on the company's other jobs (in the job row, under the company name, and in the add/edit form). A referred job says **↪ Referred by …** in the jobs list, in both views. Clearing a job's `referred_by` leaves the company list alone. The list is editable on the company page and through `update_company` (`referrals` replaces it, `add_referrals` appends).

If a recruiter is handling a job for you, tick **Working with a recruiter** (`via_recruiter`) on its Overview tab, in the add/edit form, or with **+ Recruiter** in the table view. The job is tagged **Via recruiter**, its checkbox in the jobs list is disabled, its Apply tab offers no prompt, and it leaves the application queue if it was waiting there, so you can't have it applied to by accident. With no checkbox it is also left out of the bulk **Mark Interested** and **Generate docs**; do those from the job itself.

### Adding a job

**+ Add job** opens the **Add a job** page (the job list comes back on save or cancel). The posting can be a web URL, a path on this PC, or a file: **Choose file…** opens a file dialog (the same one the per-job resume / cover-letter upload uses) and drag-and-drop from File Explorer works too — either way JobTracker stores a copy under `data/postings/` and the job links to it. Once a posting is uploaded, and an AI provider is ready (see below), the form offers to have Claude **fill it in**: Claude reads the posting and proposes the title, company, level, category, salary (as listed and as a min/max range), and a one-line note about the role — remote stance, must-have requirements, anything unusual — all of which you can edit before adding the job. The **✨ Parse** button next to the URL does the same for any posting, including an `http(s)` page (fetched by Claude). If the posting names a company that isn't tracked yet, it is added as a company and researched in the background with the `research-company` skill, so its profile is ready by the time the job is saved; a company that is already tracked is matched by name (ignoring case) so the job joins it.

What Claude extracts, and how, is the **`research-job` skill** (`skills/research-job/SKILL.md`): its body is the parsing prompt and its `model:` frontmatter picks the model — edit that file to change what gets filled in. Like `research-company`, it is written to be followed directly by a Claude session reading a posting itself before calling `add_jobs`. Scripts reach the same parser through `POST /api/job/research`.

Every job also has a seniority **level** used for grouping and filtering: `Senior`, `Staff`, `Principal`, `Lead`, `Manager`, `Senior Manager`, `Director`, `Senior Director`, `VP`, `Executive`, or `Other`. `add_jobs` accepts an optional `level`; when omitted, the level is classified automatically from the job title (e.g. "Sr. Engineering Manager, Platform" → `Senior Manager`). Misclassifications can be corrected inline in the UI's Level column or via `update_job`.

### Job summaries

Under a job's fit note, on its Overview tab and in the table view, JobTracker shows a read-only **summary**: a sentence or two on the job, and the expectations that are unusual or don't match your profile. The job's header shows its **Workplace** (remote, hybrid or on-site) and **Travel**. Job searches fill these in for every job they add. For any other job:

- press **✨ Summarize** next to the job posting link;
- or tell the assistant, for example "Create job summaries for all the jobs I'm interested in". It passes over jobs that already have one unless you ask it to redo them.

JobTracker reads the posting itself and compares it with your resume and search profile, following the **`summarize-job` skill** (`skills/summarize-job/SKILL.md`). If it can't read the posting, it says so and leaves the job as it was.

## Tailored resumes & cover letters

JobTracker can write a resume and cover letter tailored to one posting, with the first ready AI
provider. The standard resume and documents folder are set **per person** in Settings →
Resume & documents:

- **Standard resume:** choose a file or drag one in (`.docx`, `.pdf`, `.md`, `.txt` or `.html`). The
  generated documents have the same file format and the same look.
- **Documents folder:** optional; the default is `data/documents`.

You can generate from:

- the job's **Documents** tab;
- the ✨ button on a table-view row;
- Claude, with the `generate_documents` tool.

Generation starts by asking for **special instructions** for that one application. For
guidance that applies to every letter, such as tone, length or points to always make, use
**Cover letter instructions** in Settings → Applying. You don't have to generate: the **📎**
button uploads your own resume or cover letter into the job's folder.

Click a document's name for its menu: **Open** shows it in its default app (Word for .docx),
**Download** saves a copy, and you can also upload a replacement or delete it.

The writing instructions are `skills/tailored-resume/SKILL.md` and
`skills/tailored-cover-letter/SKILL.md`. Each skill's frontmatter can set:

- `model:` — a Claude model for that document type. It applies with the Claude providers;
  other providers use their own model.
- `match_resume: true` — format the document like your own standard resume, in the same file
  format, following its sections and their order. The rule is the same for every format: a Word or
  PDF resume keeps its fonts, colors, spacing, bullets, icons, columns, headers and page setup, a
  Markdown one its heading and list marks, a plain-text one its capitals, rules and indents. A PDF
  brings its own fonts along. It only holds the letters it uses, so any others come from the same
  font on your computer, or from the closest one.
- `template:` — the app's own `.docx` formatting template, relative to `skills/`
  (`templates/resume.docx`). It is used when your resume's look can't be read (a scan, for
  example), and when `match_resume` is off.
- `max_words:` — a hard cap on visible words. An over-budget document is regenerated. A
  resume matched to your own is held to that resume's length instead (two pages at most).

To change a skill without editing the installed copy, put your version at
`%LOCALAPPDATA%\JobTracker\data\skills\<skill-name>\SKILL.md`. It takes precedence.
Settings → Skills does this for you: **Customize…** makes the copy and opens it, **Reset to default** goes back to
JobTracker's version of one skill, and **Reset all to defaults** does so for every skill. The
template is built by `node scripts/build-resume-template.mjs`.

## Applying with Claude in Chrome

Each person has a **standard application answers** file: a Markdown file of the answers they
give on application forms (contact details, work authorization, salary, screening questions).
Settings → Applying points to it. Left blank, it is
`Job_Application_Standard_Answers.md` next to the resume, created from a blank template the first
time it is needed. Forms are filled in from your resume first, so the file only needs what the resume doesn't say.

**Review with Claude** there, or **Review my standard answers** in the assistant, has Claude tidy the file: it
merges redundant questions, rewords answers written for one employer so they fit any, drops what your
resume already answers, and asks about contradictions and gaps. It shows every change, before and after, and
changes nothing until you agree. The file as it was is kept in `data\backups`. What it looks for is the
**Reviewing your standard answers** skill in Settings → Skills. It uses your Claude subscription, as the
assistant does; in Claude Code or Claude Desktop, ask for a review of your standard answers.

A job's **Apply** tab lists the steps and has one button, **Copy prompt & open application**. It
copies a self-contained prompt to the clipboard and opens the posting in the default browser. You
open Claude in Chrome's side panel in Google Chrome and paste the prompt. The prompt carries the
job, the files to attach, the `job-application-filler` skill, the answers and your resume's text. The side panel
may not reach JobTracker's local MCP server, so nothing is left for it to look up. Claude fills one
page at a time and stops for your OK, never types passwords and never clicks the final Submit.
At the end it lists the new questions with your answers, for the answers file.

Claude asks for the fact behind a question, not for the form's yes or no. For "At least 6 months of
daily use of a coding agent?" it asks when you started using one daily, saves that date, and works out the
answer to this form and to later ones ("at least 2 years?", "how long?") from it and today's date. It also
offers to replace saved answers that go out of date or fit only one wording ("Years of C#: 14"), at most
three each time it fills in applications. The assistant shows you the old and the new answer before it saves. For salary, legal statements and private matters it asks only what the form does.

In Claude Code or Claude Desktop, the same skill uses `get_application_profile`, then
`save_application_answers` and `update_job` instead.

### Applying to several jobs

Tick the jobs you want to apply for in the jobs list, in either view, and choose **Start applying** in the bar above
the list. It marks the new ones Interested, writes the documents that are missing, and has Claude start on each
application as soon as its documents are ready, without waiting for the others. Jobs that already have
their documents start at once. A job whose documents can't be written isn't applied to, and is listed with the
reason. **Stop** on the documents' progress cancels the applications not started yet. Keep JobTracker open
meanwhile: after a restart, tick the jobs that were still waiting for documents again.

The bar has the steps separately too, each for the ticked jobs it fits:

1. **Mark Interested**, for new jobs. Marking a job Interested, here or anywhere else in the app, also
   starts writing its tailored resume and cover letter, if an AI provider is set up. Jobs are done
   one at a time, with progress above the list. It can be stopped, and carries on past a job that fails.
2. **Generate docs**, for jobs whose documents are still missing, such as ones marked Interested
   earlier or by an AI app through MCP.
3. **Start applying**, for jobs with a web address (and, if no AI provider is set up, both documents).
   It puts them in the **application queue** once they have their documents, and opens the
   **assistant**, a panel on the right, to work through them.

Claude runs on your Claude subscription, never an API key, as JobTracker's searches do. It needs
Claude Code signed in to your Claude account and the Claude in Chrome extension; JobTracker's own
tools are connected for you. If Claude Code isn't signed in, the title bar and the assistant show **Sign in to Claude**,
which opens your browser; the assistant carries on once you have signed in. Claude opens each job, fills in every page from
your standard answers, attaches the documents and reports what it filled in. It leaves
each one open in its own tab for you to review and **Submit**, and fills in the next one meanwhile.
Up to 3 wait for you at once; change that in Settings → Applying → **Automated applications
open at once**. It never limits applications you fill in yourself. When you submit one, Claude marks the job Applied. A job that needs you
(a sign-in, a CAPTCHA, a question your answers don't cover) is set aside with a note, and Claude
carries on with the rest. A job whose posting has closed is set to No Longer Available.
If a site refuses an application because you have too many open there, Claude saves that limit on the
company, skips your other queued jobs there, and leaves the jobs in your list for later.

Before JobTracker writes documents for a New or Interested job, or starts an application, it makes sure the
posting is still open if that was last known more than 12 hours ago (when the job was added, or
a search or an earlier check saw it). A closed one is set to No Longer Available with
the reason on its Overview tab, and nothing is written or filled in. If that is wrong, set the job back to
Interested and try again. When the check can't tell, such as on a site that blocks automated
reading, the work goes on and the Overview tab says so. How it judges is the **Checking that a job
is still open** skill in Settings → Skills; without an AI provider, only the page itself is looked at.

The queue shows above the jobs list and updates as Claude works. Each job Claude has started is also
tagged in the list and its details: **Applying…**, **Ready to submit** or **Applying: needs you**. It is saved, so
**Resume … unfinished** carries on with it after JobTracker was closed or updated, in the browser tabs where the forms are already open. Jobs you tick and start
applying to always go ahead of ones left from before. **Copy prompt** is for a Claude Code
session you started yourself.

The **assistant** (the speech bubble in the title bar) is where Claude asks its questions and tells
you about decisions it made for you, such as an answer it inferred. It doesn't report each step; the
panel's heading says whether it is working or waiting for you.

- Answer its questions by picking a choice or writing your own, or send it a message at any time.
  Whatever a form needs from you is asked here, and Claude fills in your answer; you only go to the
  form to sign in, pass a CAPTCHA and review. Each question has its own **Answer** button, and
  Claude goes on with other applications while questions wait. **Skip** leaves the field blank.
  Drag the panel's left edge to change its width.
  **Stop** interrupts what it is doing; hiding the panel doesn't.
- **Clear** empties the panel and starts a fresh session. While applications are in process (being filled in, ready
  to submit or waiting for you) it lists them instead: finish them, or cancel them and clear. Cancelling takes them off the queue;
  the jobs keep their statuses and documents. Jobs not started yet stay in the queue.
- For a question that wants a written answer ("Walk us through one project you owned"), press
  **Interview me** instead of picking a draft. Claude asks you about it, one question at a time; tell
  it the story in your own words. It asks for what a hiring manager would still want to know, then
  drafts the answer from what you said and your resume. **Write it now** ends the questions early.
  Edit the draft or say what should change, and press **Use this answer**: that exact text goes on
  the form. Other applications carry on meanwhile; that one can be submitted once you've used the answer or
  skipped the question. Interviews use the AI provider set in Settings → AI, as
  documents do, which can be an API key. How it asks and writes is the **Interviewing you for an answer** skill in Settings → Skills.
- To use a suggested draft with changes, press **Customize** below it. Edit the text yourself, or say
  what should change ("shorter", "mention the warehouse project") and Claude rewrites it. **Use this
  answer** puts that exact text on the form.
- Jobs that wait for you are listed. Review a filled-in form in Chrome, then either press **Approve and
  submit**, and Claude submits that one application, checks that the site received it and marks it
  Applied, or submit it yourself and press **I submitted it**. **Carry on with it**, for a job that needs you, has Claude take it up again. After you submit, Claude also looks
  for the site's confirmation itself: when you come back to JobTracker, and a few times over the
  next 40 minutes.
- Some sites (Stripe and others that use Greenhouse) email you a **security code** after Submit and take the application only
  once it is entered. With your mailbox connected in Settings → Email, Claude waits for that email, enters the code and submits again.
  The email names only the company, so Claude submits applications at one company one at a time: the next one goes in once the
  one before is confirmed. If you press Submit yourself, Claude enters the code when it next looks at the form, and you press
  Submit once more. Without a connected mailbox, or when no code comes, it asks you for the code. The **Emails** page shows each code too, with **Copy code**.
- A question about salary shows the job's posted range. An amount outside it, from you or from your
  standard answers, is flagged and used only if you confirm it. The salary entered on the form is
  recorded as the job's proposed salary once you've submitted.
- When the queue is finished, Claude offers to add the new answers to your standard answers. Tick the ones to
  keep, and reword any of them first, such as to take out an employer's name. One that would replace a saved answer shows the
  old one. Only the ticked ones are saved, as you left them; the forms already filled in don't change.
- It asks before using a website that isn't a queued job's, attaching a file from outside your
  documents folder (other than your resume), saving to your standard answers, or pressing a button
  it recognizes as Submit on an application you haven't approved. It never types passwords. It can't recognize every site's final
  button, so its instructions also tell it never to submit without your approval.
- It may update the details of the jobs in your queue without asking.
- The first time Claude wants to run code it wrote on an application page, JobTracker asks whether it
  may, and remembers the answer for good. Settings → Applying → **Code on application pages** changes it.
- The conversation is saved. Quitting or updating JobTracker only pauses it: the messages, open questions, interviews
  and filled-in forms are still in the panel afterwards. Resume, send a message, answer a question or approve a
  form, and Claude carries on in the tabs it had open. An approval to submit that was cut off has to be
  given again. If the browser was closed meanwhile, those tabs are gone and Claude asks
  whether you submitted a form before it fills it in again. **End** starts the next conversation
  fresh, unless forms from this one are still open.

## Interviews & contacts

Once a job is `Interviewing` (or has interviews recorded), a **🎤 Interviews** link appears under its status. It opens the **Interviews page** for that job. On a wide screen it is two columns: on the left, a **Company** tab (profile, notes, and the company's standing interview-questions list) and a tab for each **job** the selected interview covers (posting link, level, salary, why it fits, notes, what you said in the application, who referred you), with a **✎** that opens that job's edit form in a new browser tab — so a salary band or detail learned mid-interview can be recorded without leaving the page, which refreshes when it regains focus; on the right, the job's **interviews** — as many as the process has: recruiter screen, hiring manager, technical, system design, behavioral, panel, executive, team fit, final, or any custom type — as tabs. (Narrow screens stack the two columns.) Each interview has:

- a **type** and **when** it takes place;
- the **jobs it covers** — usually one, but an interview that discusses several openings at once (two roles on the same team, say) can be linked to each of them (the picker offers your other `Interviewing` jobs): it then appears on every linked job's Interviews page with the same notes and Q&A, the left column gets a tab per linked job, question generation considers all of them, and deleting a job only unlinks it (an interview with no job left goes with it);
- **attendees** — picked from your contacts or created on the spot (a new attendee defaults to the job's company), shown with their title and company; click one to edit their contact card in place;
- **notes** in **Markdown**, with Edit / Preview, for prep beforehand and live notes during the call (headings, lists, task lists, tables, code, quotes and links all render);
- **Q&A** — the questions you plan to ask, each with a box for the answer you get. Add questions by hand, copy them from the company's list with one click, reorder or edit them in place, and **✨ Generate questions with Claude** to have Claude propose 8–12 questions for *this* interview: grounded in the posting, the company profile and its web research, the interview's type and attendees, and what earlier interviews for the same job already asked and learned (their Q&A and notes are given to it, so it follows up rather than repeats). The proposal is shown with a rationale per question and checkboxes; only the ticked ones are added.

Everything on the page saves automatically. The generation prompt is the **`interview-questions` skill** (`skills/interview-questions/SKILL.md`) — edit it to change what the questions cover — and, like the other skills, it is written to be followed directly by a Claude session that can search the web itself, saving the result with `update_interview`.

**Contacts** (in the sidebar) are everyone you deal with along the way — recruiters, hiring managers, interviewers — with title, company, email, phone, LinkedIn and notes, and how many interviews each has attended. They are shared across people, like companies; a company's page lists its contacts. Anyone signed in can add and edit contacts (a candidate records their own interviewers); deleting is admin-only.

## Analytics

**Analytics** in the sidebar shows how the search is going, for the last 7, 30 or 90 days or all time, and for the selected person or everyone:

- jobs found, applications sent, applications per day, and how many were answered, led to an interview, or led to an offer
- a chart of applications per day (per week once the period is longer than 92 days)
- how far the applications got, and where they stand now
- answers and interviews by how you applied: through a referral, a recruiter, or directly
- why jobs were marked **Not Interested**; a job with several reasons counts under each of them

It reads the status history that JobTracker keeps for every job. For jobs applied to before that history began, the day comes from the employer's confirmation email when there is one. Otherwise it is estimated, and the page says for how many jobs. Moving a job back to an earlier status takes back what came after it, and `Duplicate` jobs aren't counted.

## Email monitoring

JobTracker can read a person's **Gmail** or **Outlook** mailbox for employers' replies and keep each
one with the job it is about. It only reads: it never sends, changes or deletes email. Connect one or
more mailboxes per person in **Settings → Email**:

- **Gmail** needs an [app password](https://myaccount.google.com/apppasswords), which needs 2-Step
  Verification on the Google account. Some work and school accounts don't allow them.
- **Outlook** (Outlook.com and Microsoft 365) opens Microsoft's sign-in page with a code to enter. The
  first time, JobTracker needs a Microsoft application (client) ID: register an app in
  [Microsoft Entra](https://entra.microsoft.com) for any organizational directory and personal
  accounts, set **Allow public client flows** to Yes, and copy the ID. It isn't a secret, and one does
  for everyone. A work or school account may need its administrator's approval.

The first check goes back 30 days. After that, new email is read every 15 minutes (or 5, 30 or 60)
while JobTracker is open or in the tray. **Check now**, on the Emails page, a job's **Emails** tab and in
Settings → Email, reads it at once. **Check the last 30 days again** in Settings finds email about jobs
you added later.

What an email says shows as a tag on the job:

| The email says | Verify it? | The job becomes |
|---|---|---|
| Application received | No | `Applied`, at once |
| Next step (a call, an interview, an assessment) | Yes | what you choose: it stays, or moves to `Interviewing` or another status |
| Offer | Yes | `Offer` |
| Rejected | Yes | `Rejected` |
| Position closed | Yes | `No Longer Available` |
| Update (anything else about the application) | Yes | unchanged |

- **Emails** in the sidebar lists what waits for you, with a count, and every email so far. A
  notification tells you when one comes in. **✓ Verify** confirms it and updates the job; the email
  shows when you verified it. For a **Next step** it first asks, in the same card, whether the job
  stays where it is (an online pre-screen, say) or moves, and to which status.
- While emails wait, the Jobs page says so at the top: **Review emails** opens them, and **Show the
  jobs** lists only the jobs they are about. **Filter → Only jobs with emails to verify** does the same.
- If it was sorted wrong, choose what it says or which job it is about first, or press **Not about a
  job**. **Correct it** does the same later, and takes back the status change the email made.
- A confirmation also waits when it isn't clear which job it is about.
- An old email never moves a job back: a job you marked `Withdrew` stays that way.
- A job's **Emails** tab holds the whole history with your own replies, each with **Open email** to
  see it in Gmail or Outlook. The text is kept in JobTracker, also after you delete the email or
  disconnect the mailbox. Deleting a job deletes its emails from JobTracker.

Emails that name a company you track and read like they are about an application go to your AI provider
to be sorted, with your tracked jobs at that company. The prompt is the **`classify-job-email` skill**.
Without an AI provider they are sorted by their wording, which misses more.

## Interested-jobs digest email

JobTracker can compose an email of every job in `Interested` status, addressed to the person
the jobs belong to (their **Email address** in Settings). The email asks them to reply with what
they applied for or want to drop. The web version's one-click feedback links needed a server
and are gone.

JobTracker composes the email but never sends it:

- **In the app:** **Preview digest**, at the bottom of the jobs list (admin only), opens a
  preview window with **Copy email**, to paste into Gmail or Outlook, and **Copy raw HTML**.
- **From Claude:** `generate_interested_email` returns `to`, `subject`, `html` and `text`,
  for a connected email tool to send.

## Data

Everything lives in `%LOCALAPPDATA%\JobTracker\data`:

- `jobtracker.db`
- postings, documents, company logos
- search transcripts and backups

Settings → Data opens the folder, makes a backup (a consistent copy, safe while the app runs),
imports another data folder and fills in missing company logos. Uninstalling leaves the data
folder alone.

## Development

```
npm ci
npm run dev        # the app with hot reload
npm run app        # build, then run the built app
npm run typecheck
npm test
npm run dist       # installer in dist/ (never publishes)
```

- **Scratch data:** set `JOBTRACKER_HOME` to a scratch folder so a dev run doesn't use your
  real data. An empty folder shows the setup wizard. Such a copy never touches the scheduled tasks
  of the installed app, so it can't run searches while it is closed.
- **MCP in this checkout:** `.mcp.json` runs the dev build with `--mcp` for Claude Code sessions here.
  Build first.
- **Releasing:** automatic. After merges to `main` go quiet for 30 minutes, the Release now
  workflow picks the next version from the PRs merged since the last release, builds and tests
  the installer, and Publish JobTracker commits the version and publishes the GitHub release
  that installed copies update from. Each PR is a patch release unless its title starts with
  `feat:` (minor), `type!:` (major) or `Docs:`/`Chore:`/`Test:`/`CI:`/`Build:`/`Release:`
  (no release); a `release:none|patch|minor|major` label overrides the title. Run Release now
  by hand to skip the wait. Pushing a tag `vX.Y.Z` that matches `package.json` still runs the
  old Release workflow.
- **Design:** [Architecture.md](Architecture.md).
