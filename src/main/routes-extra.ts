import { json } from "./router.js";

/**
 * Desktop-only API routes (MCP connections, providers, searches, data folder). Each returns a
 * Response when it handles the request, or null to let router.ts carry on.
 */
export async function extraRoutes(req: Request, url: URL, _parts: string[]): Promise<Response | null> {
  const method = req.method;
  const body = async () => {
    const t = await req.text();
    return t ? JSON.parse(t) : {};
  };
  try {
    if (url.pathname === "/api/mcp/status" && method === "GET") {
      const m = await import("./mcp-connect.js");
      return json(200, await m.mcpStatus());
    }
    if (url.pathname === "/api/mcp/desktop-preview" && method === "GET") {
      const m = await import("./mcp-connect.js");
      return json(200, m.desktopPreview());
    }
    if (url.pathname === "/api/mcp/connect" && method === "POST") {
      const m = await import("./mcp-connect.js");
      const { client } = await body();
      if (client === "claude-desktop") return json(200, await m.connectDesktop());
      if (client === "claude-code") return json(200, await m.connectCode());
      return json(400, { error: 'client must be "claude-desktop" or "claude-code"' });
    }
    if (url.pathname === "/api/ai/status" && method === "GET") {
      const { aiStatus } = await import("../providers/index.js");
      return json(200, await aiStatus(url.searchParams.get("fresh") === "1"));
    }
    if (url.pathname === "/api/ai/providers" && method === "PUT") {
      const { writeConfig } = await import("../core/config.js");
      const { aiStatus } = await import("../providers/index.js");
      writeConfig({ providers: (await body()).providers });
      return json(200, await aiStatus());
    }
    if (url.pathname === "/api/ai/key" && method === "PUT") {
      const { provider, key } = await body();
      if (provider !== "anthropic" && provider !== "openai") return json(400, { error: "provider must be anthropic or openai" });
      const { secretFile } = await import("./secrets.js");
      const { aiStatus, forgetStatus } = await import("../providers/index.js");
      await secretFile().set(provider, String(key ?? "").trim());
      forgetStatus(provider);
      return json(200, await aiStatus());
    }
    if (url.pathname === "/api/ai/models" && method === "GET") {
      const { PROVIDERS } = await import("../providers/index.js");
      const p = PROVIDERS[url.searchParams.get("provider") as keyof typeof PROVIDERS];
      if (!p) return json(400, { error: "unknown provider" });
      return json(200, { models: await p.models(), defaultModel: p.defaultModel });
    }
    // ---- The first-run setup wizard ----
    if (url.pathname === "/api/setup" && (method === "GET" || method === "PUT")) {
      const { saveSetup, setupState } = await import("../core/setup.js");
      return json(200, method === "PUT" ? saveSetup(await body()) : setupState());
    }
    if (url.pathname === "/api/setup/check-resume" && method === "POST") {
      const { resumeProblem } = await import("../core/generate.js");
      return json(200, { problem: await resumeProblem(String((await body()).path ?? "")) });
    }
    // ---- Email monitoring ----
    if (url.pathname.startsWith("/api/email") || url.pathname.startsWith("/api/job-emails")) {
      return await (await import("./routes-email.js")).emailRoutes(url, method, body);
    }
    // ---- Settings → Data ----
    if (url.pathname.startsWith("/api/data")) {
      const data = await import("./data.js");
      if (url.pathname === "/api/data" && method === "GET") return json(200, data.dataInfo());
      if (url.pathname === "/api/data/open" && method === "POST") return json(200, { error: (await data.openDataFolder()) || null });
      if (url.pathname === "/api/data/backup" && method === "POST") return json(200, { file: data.backupNow() });
      if (url.pathname === "/api/data/import" && method === "POST") {
        const { BrowserWindow } = await import("electron");
        return json(200, await data.scheduleImport(BrowserWindow.getFocusedWindow(), String((await body()).confirmed ?? "")));
      }
      if (url.pathname === "/api/data/logos" && method === "POST") {
        const { fillMissingLogos } = await import("../core/company-logos-backfill.js");
        return json(200, await fillMissingLogos({ apply: !!(await body()).apply }));
      }
    }

    // ---- Customize skills ----
    if (url.pathname.startsWith("/api/skills")) {
      const fsm = await import("node:fs");
      const pathm = await import("node:path");
      const { shell } = await import("electron");
      const { bundledSkillsDir, userSkillsDir } = await import("../core/paths.js");
      const names = fsm.readdirSync(bundledSkillsDir(), { withFileTypes: true })
        .filter((d) => d.isDirectory() && fsm.existsSync(pathm.join(bundledSkillsDir(), d.name, "SKILL.md")))
        .map((d) => d.name);
      const mine = (n: string) => pathm.join(userSkillsDir(), n, "SKILL.md");
      if (url.pathname === "/api/skills" && method === "GET") {
        return json(200, { dir: userSkillsDir(), skills: names.map((name) => ({ name, customized: fsm.existsSync(mine(name)) })) });
      }
      const m = /^\/api\/skills\/([\w-]+)\/(customize|reset)$/.exec(url.pathname);
      if (m && method === "POST" && names.includes(m[1]!)) {
        const name = m[1]!;
        if (m[2] === "customize") {
          // Your copy starts as the bundled one and takes precedence from then on.
          if (!fsm.existsSync(mine(name))) {
            fsm.mkdirSync(pathm.dirname(mine(name)), { recursive: true });
            fsm.copyFileSync(pathm.join(bundledSkillsDir(), name, "SKILL.md"), mine(name));
          }
          const error = await shell.openPath(mine(name));
          return json(200, { customized: true, file: mine(name), error: error || null });
        }
        // Reset keeps the old copy beside it, as SKILL.md.bak.
        if (fsm.existsSync(mine(name))) fsm.renameSync(mine(name), mine(name) + ".bak");
        return json(200, { customized: false });
      }
    }

    // ---- Updates ----
    if (url.pathname === "/api/update" && method === "GET") return json(200, (await import("./updater.js")).updateState());
    if (url.pathname === "/api/update/check" && method === "POST") return json(200, (await import("./updater.js")).checkNow());
    if (url.pathname === "/api/update/install" && method === "POST") return json(200, (await import("./updater.js")).installNow());
    if (url.pathname === "/api/whats-new" && method === "GET") {
      const { app, net } = await import("electron");
      const { whatsNew } = await import("./whats-new.js");
      return json(200, await whatsNew(app.getVersion(), (u, init) => net.fetch(u, init)));
    }
    if (url.pathname === "/api/whats-new/seen" && method === "POST") {
      const { app } = await import("electron");
      (await import("./whats-new.js")).markSeen(app.getVersion());
      return json(200, {});
    }

    // ---- Settings → App ----
    if (url.pathname === "/api/app-settings" && (method === "GET" || method === "PUT")) {
      const { app } = await import("electron");
      const { readConfig, writeConfig, normalizeTheme, THEMES } = await import("../core/config.js");
      if (method === "PUT") {
        const b = await body();
        const patch: any = {};
        if (b.theme !== undefined) {
          if (!THEMES.includes(b.theme)) return json(400, { error: `theme must be one of: ${THEMES.join(", ")}` });
          patch.theme = b.theme;
        }
        if (typeof b.keepInTray === "boolean") patch.keepInTray = b.keepInTray;
        if (typeof b.catchUp === "boolean") patch.catchUp = b.catchUp;
        // null: ask again.
        if (typeof b.allowPageCode === "boolean" || b.allowPageCode === null) patch.allowPageCode = b.allowPageCode;
        if (Object.keys(patch).length) writeConfig(patch);
        if (patch.theme) (await import("./theme.js")).applyTheme(patch.theme);
        if (typeof b.startAtLogin === "boolean") {
          app.setLoginItemSettings({ openAtLogin: b.startAtLogin, args: ["--hidden"] });
        }
      }
      const c = readConfig();
      return json(200, {
        keepInTray: (await import("./app-events.js")).keepsRunning(),
        catchUp: c.catchUp !== false,
        allowPageCode: typeof c.allowPageCode === "boolean" ? c.allowPageCode : null,
        theme: normalizeTheme(c.theme),
        startAtLogin: app.getLoginItemSettings({ args: ["--hidden"] }).openAtLogin,
        version: app.getVersion(),
        packaged: app.isPackaged,
      });
    }

    // ---- Job searches ----
    if (url.pathname === "/api/searches" && method === "GET") {
      const { listRuns } = await import("../core/search.js");
      const { activeRuns } = await import("./search-schedule.js");
      const personId = Number(url.searchParams.get("person")) || undefined;
      return json(200, { runs: listRuns({ personId, limit: 200 }), active: activeRuns() });
    }
    if (url.pathname === "/api/searches/run" && method === "POST") {
      const { startSearch } = await import("./search-schedule.js");
      // company: search only that one (the Companies pages).
      const { person_id, company } = await body();
      return json(201, await startSearch(Number(person_id), "manual", { company: String(company ?? "").trim() }));
    }
    const runMatch = /^\/api\/searches\/(\d+)(\/cancel|\/transcript)?$/.exec(url.pathname);
    if (runMatch) {
      const id = Number(runMatch[1]);
      const { getRun } = await import("../core/search.js");
      if (runMatch[2] === "/cancel" && method === "POST") {
        const { cancelSearch } = await import("./search-schedule.js");
        return cancelSearch(id) ? json(200, { cancelled: true }) : json(409, { error: "That search isn't running in this app." });
      }
      if (runMatch[2] === "/transcript" && method === "POST") {
        const run = getRun(id);
        if (!run?.transcript_path) return json(404, { error: "This run has no transcript." });
        const { shell } = await import("electron");
        const { dataDir } = await import("../core/paths.js");
        const fs = await import("node:fs/promises");
        const source = (await import("node:path")).join(dataDir(), run.transcript_path);
        const jsonl = await fs.readFile(source, "utf8").catch(() => null);
        if (jsonl === null) return json(404, { error: "The transcript file is missing." });
        // Written again on each open: a running search's transcript is still growing.
        const { transcriptPage } = await import("../search/transcript-page.js");
        const file = source.replace(/\.jsonl$/, "") + ".html";
        await fs.writeFile(file, transcriptPage(jsonl, `${run.person_name}'s ${run.company ? `${run.company} ` : ""}search transcript`));
        const err = await shell.openPath(file);
        return err ? json(400, { error: err }) : json(200, { opened: file });
      }
      if (!runMatch[2] && method === "GET") {
        const run = getRun(id);
        return run ? json(200, run) : json(404, { error: "Not found" });
      }
    }
    if (url.pathname === "/api/searches/fill-fields" && method === "POST") {
      const { fillSearchFields } = await import("../search/fill-fields.js");
      const { text } = await body();
      return json(200, await fillSearchFields(String(text ?? "")));
    }
    if (url.pathname === "/api/searches/draft-from-resume" && method === "POST") {
      const { draftFromResume } = await import("../search/fill-fields.js");
      const { getPerson } = await import("../core/db.js");
      const { person_id, current } = await body();
      const person = getPerson(Number(person_id));
      if (!person) return json(404, { error: "No such person." });
      return json(200, await draftFromResume(person, current));
    }
    if (url.pathname === "/api/searches/analyze" && method === "POST") {
      const { analyzeSearch } = await import("../search/analyze.js");
      const { getPerson } = await import("../core/db.js");
      const { person_id, current } = await body();
      const person = getPerson(Number(person_id));
      if (!person) return json(404, { error: "No such person." });
      return json(200, await analyzeSearch(person, current));
    }
  } catch (err) {
    return json(400, { error: err.message });
  }
  return null;
}
