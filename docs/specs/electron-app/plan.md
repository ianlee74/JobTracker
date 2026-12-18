# Plan: JobTracker as an Electron desktop app

This plan implements [spec.md](spec.md), in the spec's delivery order. Each step is one commit
on this branch and is buildable on its own. The old `server/` and `web/` code keeps working
until step 8.

## Implementation choices
- **The toolchain is copied from Night Shift** so its patterns carry over: electron-vite,
  Electron 45, Vite, React 19, TypeScript, Vitest and electron-builder.
- **Port first, then tighten.** `src/core` is a direct TypeScript port of `server/*.js`, with
  behavior unchanged. The node tsconfig is `strict` but allows implicit `any` (no
  `noImplicitAny`), so the port stays a faithful translation. The types can be tightened later
  file by file.
- **The REST shape stays, without a server.** A privileged `jobtracker://app` protocol serves
  the built renderer and answers `/api/...` in-process through `src/main/router.ts`, a port of
  `http-server.js`'s route handlers without HTTP, auth or roles. Nothing listens on the network.
  The renderer's `api.ts` keeps every function name and its `fetch` calls (prefixed with
  `jobtracker://app` in dev, where Vite serves the page), so the renderer port is mostly a
  JSX→TSX rename, which protects the "appearance stays" constraint. The preload adds only window
  controls, native dialogs and `db.changed` events.
- **One executable with three modes**, chosen in `src/main/index.ts` by argv: none (window),
  `--mcp`, and `--run-search <person>`. Electron's main process can't read stdin on Windows, so
  `--mcp` runs the MCP server in a plain-Node copy of the executable (`ELECTRON_RUN_AS_NODE`)
  that inherits the client's pipes; the Electron parent decrypts API keys for it over IPC. In
  the dev build, `.mcp.json` runs `node node_modules/electron/cli.js . --mcp` (no shell needed).
- **Data directory:** `src/core/paths.ts` resolves `JOBTRACKER_DATA_DIR`, falling back to
  `%LOCALAPPDATA%\JobTracker\data`. Every core module takes its paths from here, never from
  `__dirname`. Bundled resources (skills) are found through `process.resourcesPath`, or through
  the repo root in development.

## Steps
1. **Scaffold:** `package.json` scripts and dependencies, `electron.vite.config.ts`, tsconfigs,
   `electron-builder.yml`, `src/main` (frameless window, window state, single instance, title
   bar IPC), `src/preload`, and the renderer shell with `TitleBar`.
2. **Core:** port `db`, `generate`, `research`, `interview`, `email`, `company-logos` and the
   MCP tools to `src/core`, with paths from `paths.ts`. Drop users, sessions and auth (the
   tables stay). Port `test-dates` and `test-docs` to Vitest, and add the DB compatibility test.
3. **Renderer:** move `web/src` to `src/renderer` as TSX. Add `router.ts` behind the `jobtracker://`
   protocol, file handling (real paths, `shell.openPath`), and `db.changed`
   events from `PRAGMA data_version`. Remove AuthGate, UsersDialog and resumeLink.
4. **MCP:** the `--mcp` stdio entry (stdout guard), the tool snapshot test, and the Settings →
   MCP connections section (Claude Desktop, Claude Code, copy config).
5. **Providers:** `src/providers` (claude-code, codex, anthropic, openai) behind
   `generate` / `ask` / `run`, the prioritized provider list in `config.json`, secrets via
   `safeStorage`, and Settings → AI. Generation, research and interview questions move onto it.
6. **Job searches:** the search configuration columns and fields, "Fill fields from text…",
   `get_search_config`, the rewritten `jobtracker-job-search` skill, `search_runs` with its
   lock, the runner with limits, the Searches view, the in-app scheduler, Windows tasks
   (`schtasks /XML`), catch-up, the tray and notifications.
7. **Import, packaging, updates:** the first-run import, Settings → Data and App, the editable
   skills override, the updater, and `release.yml` and `ci.yml`.
8. **Cutover:** delete `server/`, `web/`, `vite.config.js`, the hosted-mode scripts and
   `docs/deployment.md`. Rewrite `Architecture.md` and `README.md`, and add a decision record.

## Verification per step
- `npm run typecheck`, `npm test` and `npm run build` pass.
- From step 3 on, launch the built app against a scratch data directory that holds a copy of
  the real database, never the live one. Check the pages render and an edit round-trips.
- From step 4 on, the MCP smoke test spawns the built entry.
