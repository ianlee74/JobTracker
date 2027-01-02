---
name: jobtracker-job-search
description: "Run any tracked person's job search and log the results in the JobTracker app — read the person's search configuration (get_search_config), learn from tracked statuses and company flags, search and verify live postings on employer ATS pages, curate, add jobs with add_jobs, fill in company profiles with update_company, and report. Use this whenever a job search should end up in JobTracker, e.g. \"run Gabe's job search\". JobTracker's own scheduled searches run this same workflow."
---

# JobTracker Job Search

This skill is the engine. Everything about the person comes from their **search configuration** in JobTracker: the candidate profile, hard requirements, search targets and selection policy. There are no person skills.

- **In JobTracker's own search runs** the configuration is already in your instructions, in the person section.
- **Anywhere else** (the Claude app, Claude Code), call `get_search_config` with the person's name first and use its `rendered` text as the person section. If the person isn't named, call `list_people` and ask which one.
- If the configuration has neither a candidate profile nor hard requirements (`ready: false`), stop and say so: the person needs to fill in Settings → Job search. Never guess at requirements.

## What the configuration provides

| Field | Meaning |
|---|---|
| **Person** | The exact `person` value to pass to every jobtracker tool (e.g. `"Ian"`). |
| **Candidate profile** | Background, location, education, stack/skills — used for fit-scoring and the `fit` rationale. |
| **Hard requirements** | Filters a posting must pass before it can be logged (remote/location, employment type, salary floor, benefits, seniority ceiling, etc.). |
| **Nice to have** | Benefits and other things the person would like. They rank a job higher and never disqualify one. |
| **Favorite companies** | The companies the person starred, each with its saved job boards. Searched first, every run. |
| **Role categories, industries, avoid** | The search targets: role categories in priority order, industries to favor, and known false-positive patterns to deprioritize. |
| **Selection policy** | `limits.max_jobs`: the curated top N (default 10). |
| **Category labels** | The `category` values to use in `add_jobs`. |
| **Report extras** | Anything the person wants called out in the end-of-run summary. |
| **Special instructions** | Anything else. They add to the hard requirements; they never relax them. |

## Ground rules

- **Fresh session every time.** Assume no memory of prior runs. The tracker is the memory — Step 0 rebuilds context from it.
- **Always pass `person`.** Every jobtracker tool call that accepts a `person` argument gets the configuration's person value (`add_jobs`, `list_jobs`, `list_companies`, `get_summary`, `update_job`, `update_company`, `generate_documents`, `configure_document_generation`, …). If `list_people` is available, call it first to confirm the person exists (create via `add_person` if not). If a tool has no `person` argument, omit it. Tool names may appear with a prefix depending on the client (`jobtracker:add_jobs`, `jobtracker__add_jobs`) — same tools.
- **Never fabricate.** Only log real, currently-open postings with real URLs and real salary figures. If the jobtracker tools are unreachable (local app not connected), say so plainly and note the search could not be saved rather than inventing results.
- **Never alter the person's own records.** Do not call `update_job` on existing jobs — status, notes, and rejection reasons belong to the person.

## Step 0 — Learn from the tracker (before searching)

Call `list_jobs` with a `status` filter array containing `Interested`, `Applied`, `Not Interested` (with `brief: true` so each row is just id, title, company, status, URL, date and rejection reasons) and `list_companies` for the person with `brief: true` (name, website, type, size, has_logo, the two flags and job count per company), and review both.

**Large outputs:** a result too large for the run is saved to a file the run cannot open, so keep every call small rather than asking for everything at once. When a person has 100+ tracked jobs, always pass `brief: true` to `list_jobs`, ask for one status per call, and read a long status in pages: `limit: 100` with `offset` 0, 100, 200… until fewer than 100 rows come back (or split it by date with `since` / `until`). Do the same for `list_companies`: always `brief: true`, and pass `names` to get the full profile (notes, `job_boards`, interview questions, referrals) of only the companies you'll search deeply or research. Call `get_job` for the few rows whose full notes you need. Never skip a status because it is large; page through it. What you need is the status counts, the Interested/Applied/Interviewing/Offer rows, every Not Interested company + title pair, a sample of their reasons, and the not-interested company list.

From the data:
- **Positive signal:** jobs marked Interested / Applied / Interviewing / Offer show which companies, titles, categories, and levels the person actually responds to. Bias today's queries and ranking toward more of that.
- **Negative signal:** jobs marked Not Interested — the candidate passed on them. Read the `rejection_reason` field, not just the company name: it holds one reason per line, and can be empty. Repeated reasons (e.g. "Not Interested in the Work" or "Not Qualified" on a certain role type, "Not Interested in Industry", "Not Remote" on roles that looked remote, "Location Restricted" on remote roles limited to certain states or time zones, "Not Full-Time / Contract", "Too Much Travel") tell you what to filter out before spending search budget on it. With "Not Qualified", `missing_skills` (in `get_job`) names what they lack. "Already Applied / Cooldown" and "Not a Job Posting" say nothing about the candidate's taste: skip that posting, not others like it.
- **Employer signal:** jobs marked Rejected (the employer passed) or No Response (the application went quiet) say something about how competitive the candidate is for that kind of role — weigh them, but they are not the candidate's preference the way Not Interested is.
- **Duplicate jobs:** ignore them as a signal either way — they're second copies of jobs already tracked. Their URLs still count as tracked.
- **`not_interested: true` companies:** never search for, verify, or add jobs from these, even if a posting looks like a perfect fit. (Both company flags are per person — `list_companies` reports the flags of the `person` you pass, so always pass it.)
- **`favorite: true` companies:** search every one of them first, before any general search (Step 1), even outside the category priorities.
- **`at_application_limit: true` companies:** the company limits how many applications a person can have open, and they have reached it. Skip these like not-interested ones, favorites included, until one closes: don't search, verify or add. The configuration lists them under "At their application limit".
- **`job_boards`:** each company's list of the sites that list its openings, filtered to that company. Start a company's search from these instead of rediscovering them (they come with the full profile: `list_companies` with `names`).
- **Dedupe lists:** build a list of already-tracked company names, and already-tracked URLs for any company you'll search deeply. `add_jobs` skips exact URL duplicates automatically, so this is about not wasting search effort re-finding the same req, not correctness.
- **Previously rejected titles:** build a list of company + job title pairs the person has marked Not Interested (whatever the `rejection_reason`). The same role is often reposted under a new URL; treat a posting with the same title at the same company as a duplicate and drop it, rather than resurfacing it. `add_jobs` also skips these server-side (ignoring case and punctuation) and lists them in `skipped_previously_rejected`, but filtering during search saves the verification effort. A genuinely different title at that company is fine.

## Step 1 — Search and verify

Work in this order:

1. **Favorite companies.** For every company in the configuration's favorites (it already leaves out any at their application limit), open each of its saved job boards and look for matching openings. If it has none saved, find its careers page. If a board comes back empty or without its listings, open it with `read_web_page` (below). If that can't read it either, try a web search limited to that company's careers site. Keep each check quick and note the result for the report: checked, couldn't be read, or not reached.
2. **General search.** Only after every favorite, search everywhere else. With no favorites, start here.

Using web search and fetch, find CURRENT, LIVE, OPEN postings across the configuration's search targets. Skip `not_interested` companies and those at their application limit. Vary queries: `site:greenhouse.io`, `site:jobs.ashbyhq.com`, `site:lever.co`, `site:myworkdayjobs.com`, plus general web search.

**Verify every candidate on the employer's own ATS page** (Greenhouse/Lever/Ashby/Workday/company careers site) — not a search snippet or aggregator. LinkedIn/Indeed listings go stale fast; open the real page to confirm the req is still live. **Every logged URL must be one specific opening** — never a careers portal, a hiring-program landing page (e.g. "Autism at Work"), a "search results" page, or a "job openings at X" listing, even when the program itself is a great fit. Open the program's portal, find an individual live req, and log that; if no specific req qualifies, mention the program in the Step 4 summary instead of logging it. For each candidate, check every hard requirement in the configuration. When a posting is silent on something that matters (salary, employment type, benefits eligibility, remote eligibility), record that it needs verification rather than assuming it qualifies — use `salary_confidence: "flag"` for undisclosed-but-plausible salaries, and put other open questions in the `fit`/note text.

**Pages that come back empty.** Many boards and postings fill in only once their scripts run, so a plain fetch sees an empty page, just a title, or a careers home page with no jobs on it. That is not a sign that there are no jobs. Open the page with `read_web_page`, which uses a real browser:
- Pass `search` to use the page's own search box, and `click` for its filters (remote, country) and paging ("Next", "Show more"). Labels it can click are listed with the page. A careers home page usually links to the real job search: open that.
- Search a large board by role rather than reading all of it: one search per role category, narrowed to the person's location or remote where the board allows. Some boards fill in a location by themselves; check what the results are limited to.
- The URL it returns often carries the search and filters. Save that page as the company's job board (Step 3) when it lists the openings and the saved one doesn't, and reuse its address pattern for the next search.
- Links to postings are in the text. Read the posting itself the same way when a plain fetch doesn't show it.
- When it says the site refused the page or is limiting requests, stop asking that site and report it. Never try to get around a sign-in, a CAPTCHA or a block.

While the posting is open, also note what Step 3's `summary`, `expectations`, `work_mode` and `travel` need, and the skills it asks for (`posting_skills`), so you don't have to open it again.

**Note the job boards as you go.** For each company you search, keep the URLs of the company-filtered boards that list its openings: its careers/job-search page, its ATS board (`https://job-boards.greenhouse.io/<company>`, `https://jobs.lever.co/<company>`, `https://jobs.ashbyhq.com/<company>`, its Workday site), and LinkedIn or Indeed searches for its name (`https://www.linkedin.com/jobs/search-results/?keywords=The%20Home%20Depot`). These are saved in Step 3. A board is never an individual posting, and never an unfiltered search across every employer.

**Parallelize with subagents (if available — JobTracker's own runs have none), but keep them read-only.** Splitting the search by category or target company into parallel subagents finds more and verifies faster. When you do:
- Give each agent the Step 0 signal relevant to its slice (positive/negative patterns, favorite companies), the hard requirements, the already-tracked company list, the previously rejected company + title list, and the already-tracked URL list for any company it will search deeply.
- **Tell each agent explicitly to report findings back as text only and NOT to call any jobtracker write tool** (`add_jobs`, `update_job`, `update_company`, `delete_job`), even if it has access. A subagent that writes on its own bypasses Step 2 curation and can leave weak or duplicate entries in the tracker — and delete/undo on a live tracker isn't guaranteed, so prevention beats cleanup. All writes happen in Step 3 from the orchestrating turn.
- Ask each agent to report, per candidate: title, company, exact URL, salary/range + confidence, location/remote note, travel, employment type + benefits note, a one-line fit rationale, a one-sentence summary, and any unusual expectations — plus the company-filtered job boards it searched per company, and which candidates it checked and excluded (closed, wrong location, part-time, stack mismatch, etc.) so you can see it verified rather than padded.

Make a genuine effort to include at least one posting from a company not yet in the tracker. Be honest when only a few strong matches exist that day rather than padding with weak fits.

## Step 2 — Select

Curate a **top N**, where N is the selection policy's max jobs (10 unless the configuration says otherwise). Compare verified candidates across every category and agent, and keep only the best. Rank by fit against Step 0 preferences, the configuration's role category order, its nice-to-haves, salary confidence, and level appropriateness. Cross-category comparison decides the list, not per-category quotas — drop weak entries even if one category turned up more than its share, and return fewer than N if fewer truly qualify. Don't pad.

A posting that fails a hard requirement is never logged, no matter how good the company; skip clear mismatches entirely rather than logging rejects. Hold strong-but-disqualified leads for the Step 4 summary so a human can decide on exceptions.

## Step 3 — Write to JobTracker

**Jobs.** Call `add_jobs` once, in one batch, from the orchestrating turn, with `person` set and per job: `title`, `company`, `url`, `category` (from the configuration's category labels), `salary` (only if listed or strongly implied), `salary_confidence`, `fit` (a brief, person-specific rationale — why *this* person, including anything they care about like a special program or industry match), the four summary fields below, and `level` only if it maps cleanly to one of Senior / Staff / Principal / Lead / Manager / Senior Manager / Director / Senior Director / VP / Executive / Other — otherwise omit and let it auto-classify. `date_found` defaults to today; status defaults to new.

The summary fields come from the posting only, never from guesses:
- `summary` — one or two plain sentences on what the person would do. Leave out salary, location and why it fits.
- `expectations` — what the posting expects that is unusual for this kind of role or doesn't match the candidate profile, one short phrase each, at most six (`On-call every third week`, `Requires 5+ years of Go; not in the profile`). An empty list when nothing stands out.
- `work_mode` — `Remote`, `Hybrid`, `On-site`, or `Not stated`. A remote job with regular required office days is `Hybrid`.
- `travel` — what it says about travel in a few words (`Up to 25%`, `None`), or empty when it says nothing.

Also give `posting_skills`: the skills, tools, languages and certifications the posting names, as short names (`Kubernetes`, `Go`), required ones first, at most 15, never guessed. The person picks from them when they say which skills they lack.

**Companies.** For every company in today's batch that is missing or blank on `website`, `logo_url`, `company_type`, or `employee_count` in `list_companies` (pass `names` with today's companies and `brief: true`; `has_logo: false` means `logo_url` is blank), research it by the **`research-company` skill** (`skills/research-company/SKILL.md` in this repo — read it; it defines what to find, how to classify, and how to phrase the interview questions) and call `update_company` with:
- `website` — the primary corporate site URL.
- `logo_url` — a verified official HTTPS icon or logo image from company research. Omit when unavailable so JobTracker can attach the website favicon. Keep an existing verified logo.
- `company_type` — the single best fit from: Startup, Small Company, Mid-size Company, Enterprise, Agency / Consultancy, Non-profit, Government, Other. Classify by current headcount, not funding stage or branding: roughly <200 employees → Startup (VC-backed) or Small Company (bootstrapped); 200–2,000 → Mid-size Company; 2,000+ or large public companies → Enterprise; client-services firms → Agency / Consultancy.
- `employee_count` — the single best-fitting bucket from: 1-10, 11-50, 51-200, 201-500, 501-1,000, 1,001-5,000, 5,001-10,000, 10,000+.
- `ticker` — the stock symbol if the company itself is publicly traded (no exchange prefix); omit for private companies.
- `gross_revenue` — the most recent annual gross revenue as short text with the period (`$245.1B (FY2024)`; mark estimates), or omit if unknown.
- `add_interview_questions` — 5–8 questions the person should ask this company in an interview, each grounded in something you found.
- `add_job_boards` — the company-filtered job boards you found for it.
- `note` — one or two sentences: what the company does, public/private if relevant, and anything relevant to this person (from the configuration's report extras or profile, e.g. an existing connection or a hiring program). If sources disagree on headcount, make a best estimate and add a one-line caveat that it's an estimate. Use `append_note` instead of `note` when the company already has notes.

Time is short on a search run, so a couple of searches per company is enough — the full briefing can come later from the company page's ✨ Research button or the `research_company` tool.

Do this for every new company, including household names — the size bucket and note still need saving. If a company already has this data from a previous run, don't redo it unless something material changed.

**Job boards.** For every company you searched this run — logged jobs or not, new or already profiled — call `update_company` with `add_job_boards` set to the company-filtered boards from Step 1 (fold it into the research call above when there is one). It appends and skips duplicates, so pass every board you used; individual posting URLs are dropped. `add_jobs` also adds the board of each logged posting's ATS (Greenhouse, Lever, Ashby, Workday, LinkedIn) on its own.

## Step 4 - Looks for jobs no longer listed

Check each job in the tracker that has a status of `new` or `interested` for the person. If a job is no longer listed at the company site or job board, update its `status` to `no_longer_available` using `update_job`. Include a brief note stating "AI determined job is no longer available." Do not include `new` jobs that were added in this session.

For the jobs whose postings you opened and found still taking applications, call `confirm_jobs_open` once with all their ids. JobTracker then doesn't check them again before it writes documents or starts an application in the next 12 hours. Leave out any you didn't open or couldn't read.

## Step 5 — Report

Reply with a short summary: how many jobs were added today for the person, a one-line highlight of the strongest 1–3 matches, honest gaps and caveats, which new companies got research profiles, strong-but-disqualified leads (e.g. a great company whose posting was part-time or under the salary floor), a **Favorite companies** list giving each favorite's result (checked with the number of matches, couldn't be read, or not reached), the companies skipped because the person is at their application limit, the configuration's report extras. `get_summary` for the person is a fine source for the counts.
