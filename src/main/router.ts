import { analyticsJobs } from "../core/analytics.js";
import { readFile, writeFile, mkdir } from "node:fs/promises";
import { existsSync } from "node:fs";
import { fileURLToPath, pathToFileURL } from "node:url";
import path from "node:path";
import { companyLogo } from "../core/company-logos.js";
import {
  listJobs, getJob, isUrlTracked, addJobs, updateJob, deleteJob, getStats, listMissingSkills, listCompanies, getCompany, addCompany,
  upsertCompany, listPeople, getPerson, addPerson, updatePerson, deletePerson, removalBlocker, onlyPerson, getJobDocument, jobDocKinds, listContacts,
  getContact, getContactPhoto, addContact, updateContact, deleteContact, listInterviews, getInterview, addInterview, updateInterview,
  deleteInterview, linkInterviewJob, unlinkInterviewJob, addInterviewAttendee, removeInterviewAttendee, getInterviewQuestion,
  addInterviewQuestions, updateInterviewQuestion, deleteInterviewQuestion, reorderInterviewQuestions, STATUSES, LEVELS, INTERVIEW_TYPES,
} from "../core/db.js";
import { generateJobDocuments, saveUploadedDocument, deleteJobDocumentFiles, documentsDir } from "../core/generate.js";
import { composeInterestedEmail } from "../core/email.js";
import { normalizeCriteria } from "../shared/search-criteria.js";
import { parseSchedule, searchBlocker, sweepStaleRuns, SEARCH_TEXT_FIELDS } from "../core/search.js";
import { researchCompany, researchJob, findNewCompanyLogo } from "../core/research.js";
import { generateInterviewQuestions } from "../core/interview.js";
import { clearQueue, enqueueApplications, listQueue, queueCommand } from "../core/queue.js";
import { aiReady } from "../core/ai.js";
import { answersPath, applicationPrompt, applyRefusal, applyUrl, jobDocumentPaths, withLimitNotes } from "../core/application.js";
import { checkAvailability } from "../core/availability.js";
import { summarizeJob } from "../core/summary.js";
import { listEmailAccounts } from "../core/job-emails.js";
import { files } from "../core/paths.js";
import { extraRoutes } from "./routes-extra.js";

/**
 * The UI's API, answered inside the app. The renderer still calls `fetch('/api/...')`; the
 * `jobtracker://` protocol (protocol.ts) hands those requests here. This is a port of the old
 * http-server.js routes with everything hosted mode needed taken out: there is one local user,
 * so there are no sessions, roles or ownership checks, and nothing listens on the network.
 */

export const MIME: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".ico": "image/x-icon",
  ".json": "application/json; charset=utf-8",
  ".pdf": "application/pdf",
  ".htm": "text/html; charset=utf-8",
  ".txt": "text/plain; charset=utf-8",
  ".md": "text/plain; charset=utf-8",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".gif": "image/gif",
  ".webp": "image/webp",
  ".woff2": "font/woff2",
  ".docx": "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
};

const MAX_UPLOAD = 50 * 1024 * 1024;

export function json(code: number, body: unknown): Response {
  return new Response(JSON.stringify(body), { status: code, headers: { "Content-Type": "application/json; charset=utf-8" } });
}

async function readBody(req: Request): Promise<any> {
  const text = await req.text();
  try {
    return text ? JSON.parse(text) : {};
  } catch {
    throw new Error("Invalid JSON body");
  }
}

async function readRaw(req: Request): Promise<Buffer> {
  const buf = Buffer.from(await req.arrayBuffer());
  if (buf.length > MAX_UPLOAD) throw new Error("File too large (max 50 MB)");
  return buf;
}

function personFromQuery(url: URL) {
  const p = url.searchParams.get("person");
  if (p) {
    const person = getPerson(Number(p));
    if (!person) throw new Error(`No person with id "${p}"`);
    return person;
  }
  const only = onlyPerson();
  if (only) return only;
  throw new Error('The "person" query parameter is required when multiple people are tracked');
}

export async function settingsPayload(person) {
  const rp = person.resume_path ? path.resolve(person.resume_path) : "";
  return {
    person_id: person.id,
    person_name: person.name,
    preferred_name: person.preferred_name,
    email: person.email,
    search_instructions: person.search_instructions,
    // Job search: the structured configuration, schedule and limits.
    ...Object.fromEntries(SEARCH_TEXT_FIELDS.map((k) => [k, person[k] ?? ""])),
    search_criteria: normalizeCriteria(person.search_criteria),
    search_enabled: !!person.search_enabled,
    search_schedule: parseSchedule(person.search_schedule) ?? { days: [1, 2, 3, 4, 5], time: "07:00" },
    search_use_windows_task: !!person.search_use_windows_task,
    search_max_jobs: person.search_max_jobs ?? 10,
    search_max_minutes: person.search_max_minutes ?? 30,
    search_blocker: searchBlocker(person),
    resume_path: person.resume_path,
    documents_dir: person.documents_dir,
    documents_dir_effective: documentsDir(person),
    resume_exists: Boolean(rp) && existsSync(rp),
    // The standard answers file for application forms (empty = next to the resume).
    answers_path: person.answers_path,
    answers_path_effective: answersPath(person),
    answers_path_default: answersPath({ ...person, answers_path: "" }),
    answers_exists: existsSync(answersPath(person)),
    apply_max_open: person.apply_max_open,
    resume_is_snapshot: Boolean(rp) && rp.toLowerCase().startsWith(path.resolve(files.postings()).toLowerCase() + path.sep),
    // The desktop app reads the resume where it is, so nothing is a managed snapshot any more.
    resume_is_managed: false,
    api_credentials_found: await aiReady(),
  };
}

/** The file behind /api/document (a generated document, or the standard resume with standard=1). */
export function resolveDocument(params: URLSearchParams): { file: string; name: string } | { error: string; status: number } {
  const jobId = Number(params.get("job"));
  const kind = params.get("kind") || "";
  const job = Number.isInteger(jobId) ? getJob({ id: jobId }) : null;
  if (!job) return { error: "No such document", status: 404 };
  const doc = getJobDocument(jobId, kind);
  const standard = !doc && kind === "resume" && params.get("standard") ? getPerson(job.person_id).resume_path : "";
  if (!doc && !standard) return { error: "No such document", status: 404 };
  let file: string;
  if (doc) {
    const base = documentsDir(getPerson(job.person_id));
    file = path.resolve(base, doc.path);
    if (!file.startsWith(path.resolve(base))) return { error: "Forbidden", status: 403 };
  } else {
    file = path.resolve(standard);
  }
  const ext = path.extname(file).toLowerCase();
  const label = kind === "resume" ? "Resume" : "Cover Letter";
  const name = `${label} - ${job.company} - ${job.title}${ext}`.replace(/[<>:"\/\\|?*]/g, "_");
  return { file, name };
}

/** The file behind /api/local-file, only when that exact file:// URL is some tracked job's posting. */
export function resolveLocalFile(fileUrl: string): { file: string } | { error: string; status: number } {
  if (!fileUrl.startsWith("file:")) return { error: "Expected a file:// URL", status: 400 };
  if (!isUrlTracked(fileUrl)) return { error: "No tracked job has this file URL", status: 404 };
  try {
    return { file: fileURLToPath(fileUrl) };
  } catch {
    return { error: "Invalid file URL", status: 400 };
  }
}

function previewPage(email): string {
  const esc = (s: string) => s.replace(/</g, "&lt;");
  return `<!doctype html>
<html><head><meta charset="utf-8"><title>Email preview — ${esc(email.person_name)}</title>
<style>
  body { margin: 0; font-family: 'Segoe UI', -apple-system, Arial, sans-serif; background: #f5f6f8; }
  .bar { position: sticky; top: 0; background: #1f2733; color: #fff; padding: 12px 20px; display: flex; gap: 16px; align-items: center; flex-wrap: wrap; }
  .bar .meta { font-size: 13px; line-height: 1.5; }
  .bar button { padding: 6px 14px; border: none; border-radius: 6px; cursor: pointer; font-size: 13px; }
  .mail { background: #fff; max-width: 720px; margin: 24px auto; padding: 28px 36px; border-radius: 10px; border: 1px solid #ddd; }
  #copied { color: #8f8; font-size: 13px; }
</style></head>
<body>
  <div class="bar">
    <div class="meta"><strong>To:</strong> ${esc(email.to)}<br><strong>Subject:</strong> ${esc(email.subject)}</div>
    <button onclick="copyRich()">Copy email (paste into compose window)</button>
    <button onclick="copyRaw()">Copy raw HTML</button>
    <span id="copied"></span>
  </div>
  <div class="mail" id="mail"></div>
  <script id="payload" type="application/json">${JSON.stringify({ html: email.html, text: email.text }).replace(/</g, "\\u003c")}</script>
  <script>
    const payload = JSON.parse(document.getElementById('payload').textContent);
    document.getElementById('mail').innerHTML = payload.html;
    const flash = (msg) => {
      document.getElementById('copied').textContent = msg;
      setTimeout(() => { document.getElementById('copied').textContent = ''; }, 2000);
    };
    async function copyRich() {
      try {
        await navigator.clipboard.write([new ClipboardItem({
          'text/html': new Blob([payload.html], { type: 'text/html' }),
          'text/plain': new Blob([payload.text], { type: 'text/plain' })
        })]);
        flash('✓ Copied — paste into your email compose window');
      } catch { copyRaw(); }
    }
    async function copyRaw() {
      await navigator.clipboard.writeText(payload.html);
      flash('✓ Raw HTML copied');
    }
  </script>
</body></html>`;
}

export async function handleApi(req: Request): Promise<Response> {
  try {
    return await route(req);
  } catch (err) {
    return json(500, { error: err.message });
  }
}

async function route(req: Request): Promise<Response> {
  const url = new URL(req.url);
  const parts = url.pathname.split("/").filter(Boolean); // ['api', ...]
  const method = req.method;

  const extra = await extraRoutes(req, url, parts);
  if (extra) return extra;

  if (method === "GET" && url.pathname === "/api/jobs") {
    const p = url.searchParams;
    return json(200, withLimitNotes(listJobs({
      personId: p.get("person") ? Number(p.get("person")) : undefined,
      status: p.getAll("status").flatMap((v) => v.split(",")).map((v) => v.trim()).filter(Boolean),
      company: p.get("company") || undefined,
      level: p.get("level") || undefined,
      q: p.get("q") || undefined,
      since: p.get("since") || undefined,
      limit: p.get("limit") ? Number(p.get("limit")) : undefined,
    })));
  }

  if (method === "GET" && url.pathname === "/api/missing-skills") return json(200, listMissingSkills({}));

  // Stores a file dropped onto the UI (raw body, filename in the query) and returns the copy's file:// URL.
  if (method === "POST" && url.pathname === "/api/upload-posting") {
    const rawName = url.searchParams.get("name") || "posting";
    const name = path.basename(rawName).replace(/[<>:"\/\\|?*\u0000-\u001f]/g, "_") || "posting";
    let body: Buffer;
    try {
      body = await readRaw(req);
    } catch (err) {
      return json(413, { error: err.message });
    }
    if (!body.length) return json(400, { error: "The dropped file is empty" });
    const dir = files.postings();
    await mkdir(dir, { recursive: true });
    const ext = path.extname(name);
    const stem = name.slice(0, name.length - ext.length);
    let target = path.join(dir, name);
    for (let i = 2; existsSync(target); i++) target = path.join(dir, `${stem} (${i})${ext}`);
    await writeFile(target, body);
    return json(201, { path: target, url: pathToFileURL(target).href, can_parse: await aiReady() });
  }

  if (method === "GET" && url.pathname === "/api/local-file") {
    const r = resolveLocalFile(url.searchParams.get("url") || "");
    if ("error" in r) return json(r.status, { error: r.error });
    try {
      const content = await readFile(r.file);
      return new Response(new Uint8Array(content), { headers: { "Content-Type": MIME[path.extname(r.file).toLowerCase()] || "application/octet-stream" } });
    } catch {
      return json(404, { error: `File not found: ${r.file}` });
    }
  }

  const flagsPersonId = url.searchParams.get("person") ? Number(url.searchParams.get("person")) : undefined;

  if (method === "GET" && url.pathname === "/api/company-logo") {
    const company = getCompany(url.searchParams.get("name") || "");
    if (!company.logo_url) return json(404, { error: "No logo" });
    const icon = await companyLogo(files.logos(), company.logo_url);
    if (!icon) return json(404, { error: "No cached logo" });
    return new Response(icon.bytes, {
      headers: {
        "Content-Type": icon.type,
        "Cache-Control": "private, max-age=86400",
        "Content-Security-Policy": "default-src 'none'; sandbox",
        "X-Content-Type-Options": "nosniff",
      },
    });
  }

  if (url.pathname === "/api/companies") {
    if (method === "GET") return json(200, listCompanies({ personId: flagsPersonId }));
    if (method === "POST") {
      const { name, ...fields } = await readBody(req);
      try {
        const company = addCompany(name, fields, { personId: flagsPersonId });
        if (!("logo_url" in fields)) void findNewCompanyLogo(company.name);
        return json(201, company);
      } catch (err) {
        return json(/already exists/.test(err.message) ? 409 : 400, { error: err.message });
      }
    }
  }

  if (url.pathname === "/api/people") {
    if (method === "GET") return json(200, listPeople());
    if (method === "POST") {
      const body = await readBody(req);
      try {
        return json(201, addPerson(body.name));
      } catch (err) {
        return json(400, { error: err.message });
      }
    }
  }

  if (parts[0] === "api" && parts[1] === "people" && parts.length === 3) {
    const id = Number(parts[2]);
    if (!Number.isInteger(id)) return json(400, { error: "Invalid person id" });
    if (method === "GET") {
      const person = getPerson(id);
      return person ? json(200, person) : json(404, { error: "Not found" });
    }
    if (method === "PATCH") {
      const body = await readBody(req);
      try {
        const person = updatePerson(id, body);
        return person ? json(200, person) : json(404, { error: "Not found" });
      } catch (err) {
        return json(400, { error: err.message });
      }
    }
    if (method === "DELETE") {
      try {
        const person = getPerson(id);
        if (!person) return json(404, { error: "Not found" });
        sweepStaleRuns(id); // a run that crashed doesn't hold the person here
        const blocker = removalBlocker(person);
        if (blocker) return json(400, { error: blocker });
        // The way back from a removal by mistake. Without it nothing is removed.
        await import("./data.js").then((m) => m.backupNow());
        const mailboxes = listEmailAccounts(id);
        if (!deletePerson(id)) return json(404, { error: "Not found" });
        await import("./mail-monitor.js").then((m) => m.personDeleted(id, mailboxes)).catch(() => {});
        // Their scheduled task goes with them.
        await import("./search-schedule.js").then((m) => m.personDeleted(id)).catch(() => {});
        await import("./assistant.js").then((m) => m.forgetAssistant(id)).catch(() => {});
        return json(200, { deleted: true });
      } catch (err) {
        return json(400, { error: err.message });
      }
    }
  }

  if (url.pathname === "/api/company") {
    const name = url.searchParams.get("name") || "";
    if (!name.trim()) return json(400, { error: "name query parameter is required" });
    if (method === "GET") return json(200, getCompany(name, { personId: flagsPersonId }));
    if (method === "PATCH") {
      const body = await readBody(req);
      try {
        return json(200, upsertCompany(name, body, { personId: flagsPersonId }));
      } catch (err) {
        return json(400, { error: err.message });
      }
    }
  }

  if (method === "POST" && url.pathname === "/api/company/research") {
    const name = url.searchParams.get("name") || "";
    if (!name.trim()) return json(400, { error: "name query parameter is required" });
    const body = await readBody(req);
    try {
      return json(200, await researchCompany(name, { apply: body.apply === true }));
    } catch (err) {
      return json(400, { error: err.message });
    }
  }

  if (method === "POST" && url.pathname === "/api/job/research") {
    const body = await readBody(req);
    if (typeof body.url !== "string" || !body.url.trim()) return json(400, { error: "url is required" });
    const person = Number(url.searchParams.get("person"));
    try {
      return json(200, await researchJob(body.url, { personId: Number.isInteger(person) && person > 0 ? person : undefined }));
    } catch (err) {
      return json(400, { error: err.message });
    }
  }

  // The Apply tab: the prompt pasted into Claude in Chrome. Creates the answers file if missing.
  if (method === "GET" && url.pathname === "/api/job/application-prompt") {
    const job = getJob({ id: Number(url.searchParams.get("job")) });
    if (!job) return json(404, { error: "No such job" });
    if (!applyUrl(job.url)) return json(400, { error: "This job has no web address to apply at." });
    if (applyRefusal(job)) return json(400, { error: applyRefusal(job) + "." });
    try {
      const person = getPerson(job.person_id);
      const docs = jobDocumentPaths(job);
      return json(200, {
        prompt: await applicationPrompt(job),
        url: applyUrl(job.url),
        answers_path: answersPath(person),
        resume: docs.resume || (person.resume_path ? path.resolve(person.resume_path) : null),
        resume_tailored: Boolean(docs.resume),
        cover_letter: docs.cover_letter || null,
      });
    } catch (err) {
      return json(500, { error: err.message });
    }
  }

  // The application queue (core/queue.ts): what the jobs list's "Start applying" fills.
  if (url.pathname === "/api/application-queue") {
    try {
      const person = personFromQuery(url);
      if (method === "GET") return json(200, { queue: listQueue(person.id), command: queueCommand(person.id) });
      if (method === "POST") {
        const { job_ids, earlier_ids = [] } = await readBody(req);
        if (![job_ids, earlier_ids].every((ids) => Array.isArray(ids) && ids.every(Number.isInteger))) return json(400, { error: "job_ids and earlier_ids must be lists of job ids" });
        return json(200, { ...enqueueApplications(person.id, job_ids, earlier_ids), command: queueCommand(person.id) });
      }
      if (method === "DELETE") {
        clearQueue(person.id);
        return json(200, { queue: [] });
      }
    } catch (err) {
      return json(400, { error: err.message });
    }
  }

  if (method === "GET" && url.pathname === "/api/ai-status") {
    return json(200, { api_credentials_found: await aiReady() });
  }

  if (url.pathname === "/api/settings") {
    let person;
    try {
      person = personFromQuery(url);
    } catch (err) {
      return json(400, { error: err.message });
    }
    if (method === "PATCH") {
      const body = await readBody(req);
      try {
        person = updatePerson(person.id, body);
      } catch (err) {
        return json(400, { error: err.message });
      }
      // The schedule may have changed: update the in-app timer and the scheduled task.
      let task_error: string | null = null;
      try {
        const { personScheduleChanged } = await import("./search-schedule.js");
        await personScheduleChanged(person);
      } catch (err) {
        task_error = err.message;
      }
      return json(200, { ...(await settingsPayload(person)), task_error });
    }
    if (method === "GET") return json(200, await settingsPayload(person));
  }

  if (method === "GET" && url.pathname === "/api/document") {
    const r = resolveDocument(url.searchParams);
    if ("error" in r) return json(r.status, { error: r.error });
    let content: Buffer;
    try {
      content = await readFile(r.file);
    } catch {
      return json(404, { error: `Document file missing on disk: ${r.file}` });
    }
    return new Response(new Uint8Array(content), {
      headers: { "Content-Type": MIME[path.extname(r.file).toLowerCase()] || "application/octet-stream", "Cache-Control": "no-store" },
    });
  }

  if (method === "POST" && url.pathname === "/api/interested-email") {
    let person;
    try {
      person = personFromQuery(url);
    } catch (err) {
      return json(400, { error: err.message });
    }
    try {
      return json(200, composeInterestedEmail({ personId: person.id }));
    } catch (err) {
      return json(400, { error: err.message });
    }
  }

  if (method === "GET" && url.pathname === "/api/interested-email/preview") {
    let email;
    try {
      email = composeInterestedEmail({ personId: personFromQuery(url).id });
    } catch (err) {
      const msg = String(err.message).replace(/</g, "&lt;");
      return new Response(`<!doctype html><meta charset="utf-8"><body style="font-family:Segoe UI,Arial,sans-serif;padding:40px;"><h2>Can't build the email</h2><p>${msg}</p></body>`, {
        status: 400,
        headers: { "Content-Type": "text/html; charset=utf-8" },
      });
    }
    return new Response(previewPage(email), { headers: { "Content-Type": "text/html; charset=utf-8" } });
  }

  if (method === "GET" && url.pathname === "/api/stats") {
    const p = url.searchParams.get("person");
    return json(200, { ...getStats({ personId: p ? Number(p) : undefined }), statuses: STATUSES, levels: LEVELS });
  }

  if (method === "GET" && url.pathname === "/api/analytics") {
    const p = url.searchParams.get("person");
    return json(200, { jobs: analyticsJobs({ personId: p ? Number(p) : undefined }) });
  }

  if (method === "POST" && url.pathname === "/api/jobs") {
    const body = await readBody(req);
    const jobs = Array.isArray(body) ? body : [body];
    for (const job of jobs) {
      if (!job.title || !job.company || !job.url) return json(400, { error: "Each job requires title, company, and url" });
    }
    try {
      const needsDefault = jobs.some((job) => job.person_id == null);
      const result = addJobs(jobs, needsDefault ? personFromQuery(url).id : undefined);
      if (result.jobs.length === 1) {
        const [job] = result.jobs;
        if (getCompany(job.company).job_count === 1) {
          void findNewCompanyLogo(job.company, /^https?:/.test(job.url) ? job.url.split(/[?#]/)[0] : "");
        }
      }
      return json(201, { ...result, jobs: withLimitNotes(result.jobs) });
    } catch (err) {
      return json(400, { error: err.message });
    }
  }

  if (method === "POST" && parts[0] === "api" && parts[1] === "jobs" && parts.length === 4 && parts[3] === "generate") {
    const id = Number(parts[2]);
    if (!Number.isInteger(id)) return json(400, { error: "Invalid job id" });
    try {
      const body = await readBody(req);
      const instructions = typeof body.instructions === "string" ? body.instructions : "";
      return json(200, await generateJobDocuments({ id, instructions }));
    } catch (err) {
      return json(err.message === "Job not found" ? 404 : 500, { error: err.message });
    }
  }

  // The Apply tab, before it hands over the prompt. Looks at the posting only when a check is due.
  if (method === "POST" && parts[0] === "api" && parts[1] === "jobs" && parts.length === 4 && parts[3] === "availability") {
    const job = getJob({ id: Number(parts[2]) });
    if (!job) return json(404, { error: "Job not found" });
    try {
      return json(200, await checkAvailability(job));
    } catch (err) {
      return json(500, { error: err.message });
    }
  }

  // The job's Summarize button: reads the posting and saves what it says.
  if (method === "POST" && parts[0] === "api" && parts[1] === "jobs" && parts.length === 4 && parts[3] === "summarize") {
    const id = Number(parts[2]);
    if (!Number.isInteger(id)) return json(400, { error: "Invalid job id" });
    try {
      return json(200, await summarizeJob(id));
    } catch (err) {
      return json(err.message === "Job not found" ? 404 : 500, { error: err.message });
    }
  }

  if (method === "POST" && parts[0] === "api" && parts[1] === "jobs" && parts.length === 4 && parts[3] === "document") {
    const id = Number(parts[2]);
    if (!Number.isInteger(id)) return json(400, { error: "Invalid job id" });
    const job = getJob({ id });
    if (!job) return json(404, { error: "Job not found" });
    const kind = url.searchParams.get("kind");
    if (kind !== "resume" && kind !== "cover_letter") return json(400, { error: 'kind must be "resume" or "cover_letter"' });
    let body: Buffer;
    try {
      body = await readRaw(req);
    } catch (err) {
      return json(413, { error: err.message });
    }
    if (!body.length) return json(400, { error: "The uploaded file is empty" });
    try {
      return json(200, await saveUploadedDocument(job, kind, path.basename(url.searchParams.get("name") || ""), body));
    } catch (err) {
      return json(400, { error: err.message });
    }
  }

  if (method === "DELETE" && parts[0] === "api" && parts[1] === "jobs" && parts.length === 4 && parts[3] === "documents") {
    const id = Number(parts[2]);
    if (!Number.isInteger(id)) return json(400, { error: "Invalid job id" });
    const job = getJob({ id });
    if (!job) return json(404, { error: "Job not found" });
    const kind = url.searchParams.get("kind") || undefined;
    if (kind && kind !== "resume" && kind !== "cover_letter") return json(400, { error: 'kind must be "resume" or "cover_letter"' });
    try {
      return json(200, { deleted: await deleteJobDocumentFiles(job, kind) });
    } catch (err) {
      return json(400, { error: err.message });
    }
  }

  if (url.pathname === "/api/contacts") {
    if (method === "GET") {
      return json(200, listContacts({ company: url.searchParams.get("company") || undefined, q: url.searchParams.get("q") || undefined }));
    }
    if (method === "POST") {
      try {
        return json(201, addContact(await readBody(req)));
      } catch (err) {
        return json(/already exists/.test(err.message) ? 409 : 400, { error: err.message });
      }
    }
  }
  if (parts[0] === "api" && parts[1] === "contacts" && parts[3] === "photo" && parts.length === 4 && method === "GET") {
    const photo = getContactPhoto(Number(parts[2]));
    if (!photo) return json(404, { error: "No photo" });
    return new Response(photo.data, { headers: { "Content-Type": photo.mime, "Cache-Control": "private, max-age=31536000, immutable" } });
  }
  if (parts[0] === "api" && parts[1] === "contacts" && parts.length === 3) {
    const id = Number(parts[2]);
    if (!Number.isInteger(id)) return json(400, { error: "Invalid contact id" });
    if (method === "GET") {
      const contact = getContact(id);
      return contact ? json(200, contact) : json(404, { error: "Not found" });
    }
    if (method === "PATCH") {
      try {
        const contact = updateContact(id, await readBody(req));
        return contact ? json(200, contact) : json(404, { error: "Not found" });
      } catch (err) {
        return json(400, { error: err.message });
      }
    }
    if (method === "DELETE") return deleteContact(id) ? json(200, { deleted: true }) : json(404, { error: "Not found" });
  }

  if (parts[0] === "api" && parts[1] === "jobs" && parts.length === 4 && parts[3] === "interviews") {
    const id = Number(parts[2]);
    if (!Number.isInteger(id)) return json(400, { error: "Invalid job id" });
    const job = getJob({ id });
    if (!job) return json(404, { error: "Job not found" });
    if (method === "GET") {
      const resumePath = getPerson(job.person_id)?.resume_path;
      return json(200, {
        job: { ...job, doc_kinds: jobDocKinds(id) },
        company: getCompany(job.company),
        interviews: listInterviews(id),
        types: INTERVIEW_TYPES,
        standard_resume: Boolean(resumePath) && existsSync(path.resolve(resumePath)),
      });
    }
    if (method === "POST") {
      try {
        return json(201, addInterview(id, await readBody(req)));
      } catch (err) {
        return json(400, { error: err.message });
      }
    }
  }

  if (parts[0] === "api" && parts[1] === "interviews" && parts.length >= 3) {
    const iid = Number(parts[2]);
    if (!Number.isInteger(iid)) return json(400, { error: "Invalid interview id" });
    const interview = getInterview(iid);
    const job = interview ? getJob({ id: interview.job_id }) : null;
    if (!interview || !job) return json(404, { error: "Interview not found" });
    const sub = parts[3];
    try {
      if (parts.length === 3) {
        if (method === "GET") return json(200, interview);
        if (method === "PATCH") return json(200, updateInterview(iid, await readBody(req)));
        if (method === "DELETE") {
          deleteInterview(iid);
          return json(200, { deleted: true });
        }
      }
      if (sub === "jobs" && parts.length === 4 && method === "POST") {
        const body = await readBody(req);
        const jid = Number(body.job_id);
        const extraJob = Number.isInteger(jid) ? getJob({ id: jid }) : null;
        if (!extraJob) return json(404, { error: "Job not found" });
        return json(200, linkInterviewJob(iid, jid));
      }
      if (sub === "jobs" && parts.length === 5 && method === "DELETE") return json(200, unlinkInterviewJob(iid, Number(parts[4])));
      if (sub === "generate" && parts.length === 4 && method === "POST") return json(200, await generateInterviewQuestions(iid));
      if (sub === "attendees" && parts.length === 4 && method === "POST") {
        const body = await readBody(req);
        let contactId = body.contact_id;
        if (contactId == null && body.contact) contactId = addContact({ company: job.company, ...body.contact }).id;
        if (!Number.isInteger(Number(contactId))) return json(400, { error: "contact_id (or a contact to create) is required" });
        return json(200, addInterviewAttendee(iid, Number(contactId)));
      }
      if (sub === "attendees" && parts.length === 5 && method === "DELETE") return json(200, removeInterviewAttendee(iid, Number(parts[4])));
      if (sub === "questions" && parts.length === 4) {
        const body = await readBody(req);
        if (method === "POST") {
          if (!Array.isArray(body.questions) && typeof body.questions !== "string") {
            return json(400, { error: "questions (an array, or newline-delimited text) is required" });
          }
          return json(201, { added: addInterviewQuestions(iid, body.questions, { source: body.source }), questions: getInterview(iid).questions });
        }
        if (method === "PATCH") {
          if (!Array.isArray(body.order)) return json(400, { error: "order (an array of question ids) is required" });
          return json(200, { questions: reorderInterviewQuestions(iid, body.order.map(Number)) });
        }
      }
      if (sub === "questions" && parts.length === 5) {
        const qid = Number(parts[4]);
        const question = Number.isInteger(qid) ? getInterviewQuestion(qid) : null;
        if (!question || question.interview_id !== iid) return json(404, { error: "Question not found" });
        if (method === "PATCH") return json(200, updateInterviewQuestion(qid, await readBody(req)));
        if (method === "DELETE") {
          deleteInterviewQuestion(qid);
          return json(200, { deleted: true });
        }
      }
    } catch (err) {
      return json(/already exists/.test(err.message) ? 409 : 400, { error: err.message });
    }
    return json(404, { error: "Unknown API route" });
  }

  if (parts[0] === "api" && parts[1] === "jobs" && parts.length === 3) {
    const id = Number(parts[2]);
    if (!Number.isInteger(id)) return json(400, { error: "Invalid job id" });
    if (method === "GET") {
      const job = getJob({ id });
      return job ? json(200, { ...withLimitNotes([job])[0], doc_kinds: jobDocKinds(job.id) }) : json(404, { error: "Not found" });
    }
    if (method === "PATCH") {
      const body = await readBody(req);
      try {
        const job = updateJob({ id }, body);
        return job ? json(200, { ...withLimitNotes([job])[0], doc_kinds: jobDocKinds(job.id) }) : json(404, { error: "Not found" });
      } catch (err) {
        return json(400, { error: err.message });
      }
    }
    if (method === "DELETE") return deleteJob({ id }) ? json(200, { deleted: true }) : json(404, { error: "Not found" });
  }

  return json(404, { error: "Unknown API route" });
}

