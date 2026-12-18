# 0086 — JobTracker becomes an Electron desktop app (v2)

**Built:** the spec and plan are in [docs/specs/electron-app](../specs/electron-app/spec.md).

- **The app:** the Node web server and React UI on `:7080` are replaced by a frameless
  Electron + TypeScript app, laid out like Night Shift.
- **Unchanged:**
  - The look: the renderer is a TSX port of `web/src`.
  - The database: the same schema, and v1 databases open as they are.
  - The MCP tool set: the 24 tools with the same arguments, plus `get_search_config`.
- **Four AI providers** in one priority list with on/off switches: Claude subscription (Claude
  Code CLI), ChatGPT subscription (Codex CLI), Anthropic API and OpenAI API.
- **Automated job searches,** configured per person:
  - structured fields plus Special instructions;
  - a schedule, Run now, and an optional Windows scheduled task;
  - limits on jobs and time;
  - a Searches page with reports and transcripts.

  Results go straight into the person's jobs.
- **Data:** `%LOCALAPPDATA%\JobTracker\data`, with a one-time import from the old folder.
- **Releases:** a per-user NSIS installer from GitHub Releases, updating itself with
  electron-updater.

**Decisions and alternatives turned down:**

- **Hosted mode is dropped,** along with Google sign-in, roles, the remote `/mcp` endpoint, the
  deploy workflow and the self-hosted runner. It existed so family members could reach one
  tracker. One desktop app per household PC is simpler, and nothing is exposed to the internet.
  Keeping both modes would have meant two products.
- **The digest's one-click feedback links are dropped.** They needed a public server. The digest
  is still composed, and the candidate replies by email.
- **The REST API is kept in-process** behind a `jobtracker://` protocol. Typed IPC was the
  alternative. Keeping `fetch('/api/...')` made the renderer port mostly a file rename, which
  protected the "keep the appearance" requirement.
- **MCP stays stdio, served by the app's own executable** (`--mcp`). Electron's main process
  can't read stdin on Windows, so the MCP server runs in a plain-Node child of the executable.
  The alternative, a separate Node install and script, would need Node on the user's PC.
- **Searches use an agent with skills,** not a fixed pipeline:
  - The `jobtracker-job-search` skill does the work.
  - The person's configuration replaces the per-person search skills, which are retired.
  - Every person-specific detail now comes from the tracker.
- **The search run's MCP server is restricted** to the search tools. `add_jobs` is capped at the
  run's job limit. The spec first withheld `update_job` entirely. It is allowed only to mark an
  older New or Interested job "No Longer Available", because the skill's step that retires
  closed postings needs it.
- **The provider setup is a single list** with switches and a model per provider. A per-task
  provider choice was considered and judged more than this app needs.
- **The installer is not code-signed** for now. SmartScreen warns on first install.
- **Departures from the spec's details:**
  - **Search toasts:** the toast for a finished search opens the Searches page, not a filtered
    Jobs view.
  - **Jobs added:** the run's page lists the jobs it added, in place of a "View jobs added"
    filter on the Jobs view.
  - **REST in-process:** the renderer keeps REST over `jobtracker://` (with `/api/local-file`
    and `/api/company-logo`), not a typed IPC client with a `jt-logo://` protocol. See the
    decision above.
  - **Customize skills:** this is a Settings → Skills section, because skills apply to everyone,
    not only to the person whose settings are shown.
  - **Tray default:** keep-running-in-the-tray defaults to "on while some person has a search
    schedule". Once the toggle is set, it wins.

**Verification:**

- `npm run typecheck` passes, and `npm test` passes 24 tests:
  - legacy database compatibility;
  - the MCP tool snapshot;
  - the search-run lock and its tool limits;
  - the import, the skills override, the Windows task XML, provider dispatch and the helpers.
- The built app was driven with Playwright against scratch copies of the real database:
  - The Settings → AI, MCP and Job search pages render.
  - A real search through the Claude subscription added 2 jobs (its cap) and wrote a report in
    3 minutes.
  - `research_company` ran on the Claude subscription, the ChatGPT subscription and the
    Anthropic API.
  - `generate_documents` produced valid `.docx` files through both CLIs.
  - The packaged `JobTracker.exe --mcp` answers MCP clients.
- **Not verified:**
  - The OpenAI API provider: no key on the machine.
  - Registering a real Windows task: only its XML is tested.
  - Installing the built installer, and an update from a real release.
