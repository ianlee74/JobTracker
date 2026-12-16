import { companyLogo } from './company-logos.js';
import http from 'node:http';
import { readFile, stat, writeFile, mkdir, rm } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { fileURLToPath, pathToFileURL } from 'node:url';
import path from 'node:path';
import { listJobs, getJob, isUrlTracked, personTracksUrl, addJobs, updateJob, deleteJob, getStats, listMissingSkills, listCompanies, getCompany, addCompany, upsertCompany, listPeople, getPerson, addPerson, updatePerson, deletePerson, onlyPerson, getJobDocument, jobDocKinds, listUsers, addUser, updateUser, deleteUser, getUser, listContacts, getContact, getContactPhoto, addContact, updateContact, deleteContact, listInterviews, getInterview, addInterview, updateInterview, deleteInterview, linkInterviewJob, unlinkInterviewJob, addInterviewAttendee, removeInterviewAttendee, getInterviewQuestion, addInterviewQuestions, updateInterviewQuestion, deleteInterviewQuestion, reorderInterviewQuestions, USER_EDITABLE_JOB_FIELDS, COMPANY_FLAGS, STATUSES, LEVELS, INTERVIEW_TYPES, DB_PATH } from './db.js';
import { generateJobDocuments, saveUploadedDocument, deleteJobDocumentFiles, documentsDir, hasApiCredentials } from './generate.js';
import { composeInterestedEmail, defaultBaseUrl } from './email.js';
import { researchCompany, researchJob, findNewCompanyLogo } from './research.js';
import { generateInterviewQuestions } from './interview.js';
import { handleRespond } from './respond.js';
import { handleAuth, requestUser, authEnabled, checkMcpToken, mcpTokenConfigured } from './auth.js';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import { createMcpServer } from './mcp-tools.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DIST_DIR = path.join(__dirname, '..', 'dist');
const PORT = Number(process.env.JOBTRACKER_PORT || process.env.PORT) || 7080;
// Local-only by default. Set JOBTRACKER_HOST=0.0.0.0 (and JOBTRACKER_BASE_URL
// to this machine's LAN address) so digest-email feedback links work from a
// candidate's own device on the local network.
const HOST = process.env.JOBTRACKER_HOST || '127.0.0.1';

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.json': 'application/json; charset=utf-8',
  '.pdf': 'application/pdf',
  '.htm': 'text/html; charset=utf-8',
  '.txt': 'text/plain; charset=utf-8',
  '.md': 'text/plain; charset=utf-8',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.docx': 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
};

// Where files dragged onto the UI are stored (a copy survives the original
// being moved or deleted).
const POSTINGS_DIR = path.join(path.dirname(DB_PATH), 'postings');

function readRawBody(req, limit) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    req.on('data', chunk => {
      size += chunk.length;
      if (size > limit) {
        reject(new Error('File too large (max 50 MB)'));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => resolve(Buffer.concat(chunks)));
    req.on('error', reject);
  });
}

// Document-generation settings live on the person; ?person=<id> selects whose
// (optional only while a single person exists).
function personFromQuery(url) {
  const p = url.searchParams.get('person');
  if (p) {
    const person = getPerson(Number(p));
    if (!person) throw new Error(`No person with id "${p}"`);
    return person;
  }
  const only = onlyPerson();
  if (only) return only;
  throw new Error('The "person" query parameter is required when multiple people are tracked');
}

async function settingsPayload(person) {
  const rp = person.resume_path ? path.resolve(person.resume_path) : '';
  const dataDir = path.resolve(path.dirname(DB_PATH));
  return {
    person_id: person.id,
    person_name: person.name,
    preferred_name: person.preferred_name,
    email: person.email,
    search_instructions: person.search_instructions,
    resume_path: person.resume_path,
    documents_dir: person.documents_dir,
    documents_dir_effective: documentsDir(person),
    resume_exists: Boolean(rp) && existsSync(rp),
    // An old-style dropped copy under data/postings — frozen, never refreshed.
    resume_is_snapshot: Boolean(rp) && rp.toLowerCase().startsWith(path.resolve(POSTINGS_DIR).toLowerCase() + path.sep),
    // The managed snapshot (data/standard-resume-<person>.*, or the legacy
    // data/standard-resume.*) — the UI keeps it in sync with the person's
    // original when it holds a file handle to it.
    resume_is_managed: Boolean(rp)
      && path.dirname(rp).toLowerCase() === dataDir.toLowerCase()
      && path.basename(rp).toLowerCase().startsWith('standard-resume'),
    api_credentials_found: await hasApiCredentials()
  };
}

function json(res, code, body) {
  res.writeHead(code, { 'Content-Type': 'application/json; charset=utf-8' });
  res.end(JSON.stringify(body));
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    let data = '';
    req.on('data', chunk => { data += chunk; });
    req.on('end', () => {
      try { resolve(data ? JSON.parse(data) : {}); }
      catch { reject(new Error('Invalid JSON body')); }
    });
    req.on('error', reject);
  });
}

function forbidden(res, msg = 'Not allowed for your role') {
  return json(res, 403, { error: msg });
}

// Remote MCP endpoint (/mcp): the same tools as the stdio server, over the
// Streamable HTTP transport, guarded by an admin bearer token. Stateless —
// each request gets a fresh server + transport, so no session bookkeeping.
async function handleMcp(req, res) {
  if (!mcpTokenConfigured()) {
    return json(res, 503, { error: 'Remote MCP is disabled — set JOBTRACKER_MCP_TOKEN on the server to enable it' });
  }
  if (!checkMcpToken(req)) {
    res.setHeader('WWW-Authenticate', 'Bearer');
    return json(res, 401, { error: 'Missing or invalid MCP bearer token' });
  }
  if (req.method !== 'POST') {
    return json(res, 405, { error: 'Method not allowed — this MCP endpoint is stateless and accepts POST only' });
  }
  const server = createMcpServer();
  const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined });
  res.on('close', () => { transport.close(); server.close(); });
  await server.connect(transport);
  await transport.handleRequest(req, res, await readBody(req));
}

async function handleApi(req, res, url, user) {
  const parts = url.pathname.split('/').filter(Boolean); // ['api', ...]
  const isAdmin = user.role === 'admin';
  // A user account that isn't linked to a person yet has nothing to look at
  // or change; fail every call with the reason instead of empty results.
  if (!isAdmin && user.person_id == null) {
    return forbidden(res, 'Your account is not linked to a person yet — ask the administrator to link it.');
  }

  if (req.method === 'GET' && url.pathname === '/api/jobs') {
    const p = url.searchParams;
    return json(res, 200, listJobs({
      // Non-admins only ever see their own person's jobs, whatever they ask for.
      personId: isAdmin ? (p.get('person') ? Number(p.get('person')) : undefined) : user.person_id,
      // ?status=A&status=B (or ?status=A,B) matches any of the listed statuses.
      status: p.getAll('status').flatMap((v) => v.split(',')).map((v) => v.trim()).filter(Boolean),
      company: p.get('company') || undefined,
      level: p.get('level') || undefined,
      q: p.get('q') || undefined,
      since: p.get('since') || undefined,
      limit: p.get('limit') ? Number(p.get('limit')) : undefined
    }));
  }

  // Every skill previously recorded as missing on a "Not Qualified" job, for
  // the UI's suggestion list. Non-admins only see their own person's.
  if (req.method === 'GET' && url.pathname === '/api/missing-skills') {
    return json(res, 200, listMissingSkills({ personId: isAdmin ? undefined : user.person_id }));
  }

  // Stores a file dragged onto the UI (raw body, filename in the query) and
  // returns the stored copy's file:// URL.
  if (req.method === 'POST' && url.pathname === '/api/upload-posting') {
    if (!isAdmin) return forbidden(res);
    const rawName = url.searchParams.get('name') || 'posting';
    const name = path.basename(rawName).replace(/[<>:"\/\\|?*\u0000-\u001f]/g, '_') || 'posting';
    let body;
    try {
      body = await readRawBody(req, 50 * 1024 * 1024);
    } catch (err) {
      return json(res, 413, { error: err.message });
    }
    if (!body.length) return json(res, 400, { error: 'The dropped file is empty' });
    await mkdir(POSTINGS_DIR, { recursive: true });
    const ext = path.extname(name);
    const stem = name.slice(0, name.length - ext.length);
    let target = path.join(POSTINGS_DIR, name);
    for (let i = 2; existsSync(target); i++) {
      target = path.join(POSTINGS_DIR, `${stem} (${i})${ext}`);
    }
    await writeFile(target, body);
    // can_parse: whether the UI may offer to fill the form from the posting
    // with Claude (needs Anthropic API credentials).
    return json(res, 201, { path: target, url: pathToFileURL(target).href, can_parse: await hasApiCredentials() });
  }

  // Browsers refuse to open file:// links from an http page, so tracked local
  // postings are served through here instead.
  if (req.method === 'GET' && url.pathname === '/api/local-file') {
    const fileUrl = url.searchParams.get('url') || '';
    if (!fileUrl.startsWith('file:')) return json(res, 400, { error: 'Expected a file:// URL' });
    // Only serve files that are actually some tracked job's posting URL —
    // and for non-admins, one of *their own* jobs' URLs.
    const tracked = isAdmin ? isUrlTracked(fileUrl) : personTracksUrl(fileUrl, user.person_id);
    if (!tracked) return json(res, 404, { error: 'No tracked job has this file URL' });
    let filePath;
    try { filePath = fileURLToPath(fileUrl); }
    catch { return json(res, 400, { error: 'Invalid file URL' }); }
    try {
      const content = await readFile(filePath);
      res.writeHead(200, { 'Content-Type': MIME[path.extname(filePath).toLowerCase()] || 'application/octet-stream' });
      return res.end(content);
    } catch {
      return json(res, 404, { error: `File not found: ${filePath}` });
    }
  }

  // A company's favorite / not-interested flags belong to a person: a user's
  // own; for an admin, the ?person= query (the UI's selected person). Without
  // one, flags read as unset and setting one is rejected.
  const flagsPersonId = isAdmin
    ? (url.searchParams.get('person') ? Number(url.searchParams.get('person')) : undefined)
    : user.person_id;

  if (req.method === 'GET' && url.pathname === '/api/company-logo') {
    const company = getCompany(url.searchParams.get('name') || '');
    if (!company.logo_url) return json(res, 404, { error: 'No logo' });
    const icon = await companyLogo(path.join(path.dirname(DB_PATH), 'company-logos'), company.logo_url);
    if (!icon) return json(res, 404, { error: 'No cached logo' });
    res.writeHead(200, {
      'Content-Type': icon.type,
      'Cache-Control': 'private, max-age=86400',
      'Content-Security-Policy': "default-src 'none'; sandbox",
      'X-Content-Type-Options': 'nosniff'
    });
    return res.end(icon.bytes);
  }

  if (url.pathname === '/api/companies') {
    if (req.method === 'GET') return json(res, 200, listCompanies({ personId: flagsPersonId }));
    // Create a company before any of its jobs are tracked; body: { name,
    // ...profile fields }. 409 when the name (case-insensitively) exists.
    if (req.method === 'POST') {
      if (!isAdmin) return forbidden(res);
      const { name, ...fields } = await readBody(req);
      try {
        const company = addCompany(name, fields, { personId: flagsPersonId });
        if (!('logo_url' in fields)) void findNewCompanyLogo(company.name);
        return json(res, 201, company);
      } catch (err) {
        return json(res, /already exists/.test(err.message) ? 409 : 400, { error: err.message });
      }
    }
  }

  // People: the candidates whose jobs are tracked. Each carries their own
  // document-generation settings (resume_path, documents_dir).
  if (url.pathname === '/api/people') {
    // A non-admin sees only the person their account is linked to.
    if (req.method === 'GET') {
      const people = listPeople();
      return json(res, 200, isAdmin ? people : people.filter(p => p.id === user.person_id));
    }
    if (req.method === 'POST') {
      if (!isAdmin) return forbidden(res);
      const body = await readBody(req);
      try {
        return json(res, 201, addPerson(body.name));
      } catch (err) {
        return json(res, 400, { error: err.message });
      }
    }
  }

  if (parts[0] === 'api' && parts[1] === 'people' && parts.length === 3) {
    if (!isAdmin) return forbidden(res);
    const id = Number(parts[2]);
    if (!Number.isInteger(id)) return json(res, 400, { error: 'Invalid person id' });
    if (req.method === 'GET') {
      const person = getPerson(id);
      return person ? json(res, 200, person) : json(res, 404, { error: 'Not found' });
    }
    if (req.method === 'PATCH') {
      const body = await readBody(req);
      try {
        const person = updatePerson(id, body);
        return person ? json(res, 200, person) : json(res, 404, { error: 'Not found' });
      } catch (err) {
        return json(res, 400, { error: err.message });
      }
    }
    if (req.method === 'DELETE') {
      try {
        return deletePerson(id) ? json(res, 200, { deleted: true }) : json(res, 404, { error: 'Not found' });
      } catch (err) {
        return json(res, 400, { error: err.message });
      }
    }
  }

  // Single company info; PATCH upserts, so saving notes for a company that has
  // no saved row yet just works.
  if (url.pathname === '/api/company') {
    const name = url.searchParams.get('name') || '';
    if (!name.trim()) return json(res, 400, { error: 'name query parameter is required' });
    if (req.method === 'GET') return json(res, 200, getCompany(name, { personId: flagsPersonId }));
    if (req.method === 'PATCH') {
      const body = await readBody(req);
      // Users may only set their own favorite / not-interested flags; the
      // shared profile is admin's.
      if (!isAdmin && Object.keys(body).some(k => !COMPANY_FLAGS.includes(k))) {
        return forbidden(res, 'Your role can only change the favorite and not-interested flags on a company');
      }
      try {
        return json(res, 200, upsertCompany(name, body, { personId: flagsPersonId }));
      } catch (err) {
        return json(res, 400, { error: err.message });
      }
    }
  }

  // Have Claude research a company on the web (Anthropic API; slow — one to
  // two minutes). Returns proposed field values + a briefing without saving
  // anything, unless the body says { apply: true }.
  if (req.method === 'POST' && url.pathname === '/api/company/research') {
    if (!isAdmin) return forbidden(res);
    const name = url.searchParams.get('name') || '';
    if (!name.trim()) return json(res, 400, { error: 'name query parameter is required' });
    const body = await readBody(req);
    try {
      return json(res, 200, await researchCompany(name, { apply: body.apply === true }));
    } catch (err) {
      return json(res, 400, { error: err.message });
    }
  }

  // Have Claude read a job posting — body { url }: a stored/local file:// URL
  // or an http(s) page — and propose the add-job form's fields (research-job
  // skill). Slow (tens of seconds). A company the posting names that isn't
  // tracked yet is added and researched in the background. ?person=<id>
  // scopes the category suggestions.
  if (req.method === 'POST' && url.pathname === '/api/job/research') {
    if (!isAdmin) return forbidden(res);
    const body = await readBody(req);
    if (typeof body.url !== 'string' || !body.url.trim()) return json(res, 400, { error: 'url is required' });
    const person = Number(url.searchParams.get('person'));
    try {
      return json(res, 200, await researchJob(body.url, { personId: Number.isInteger(person) && person > 0 ? person : undefined }));
    } catch (err) {
      return json(res, 400, { error: err.message });
    }
  }

  // Whether the server has Anthropic API credentials, so the UI can show the
  // Claude-backed actions (parse a posting) only when they can work.
  if (req.method === 'GET' && url.pathname === '/api/ai-status') {
    return json(res, 200, { api_credentials_found: await hasApiCredentials() });
  }

  // Per-person document-generation settings (?person=<id>). The Anthropic API
  // key is never stored here — the server picks it up from the environment
  // (ANTHROPIC_API_KEY or an `ant auth login` profile); the response only
  // reports whether one was found.
  if (url.pathname === '/api/settings') {
    if (!isAdmin) return forbidden(res);
    let person;
    try {
      person = personFromQuery(url);
    } catch (err) {
      return json(res, 400, { error: err.message });
    }
    if (req.method === 'PATCH') {
      const body = await readBody(req);
      try {
        person = updatePerson(person.id, body);
      } catch (err) {
        return json(res, 400, { error: err.message });
      }
    }
    if (req.method === 'GET' || req.method === 'PATCH') {
      return json(res, 200, await settingsPayload(person));
    }
  }

  // Stores/overwrites the person's managed snapshot of their standard resume
  // and points their resume_path at it. The UI uploads through here both when
  // the resume is first chosen/dropped and on every re-sync from the original
  // file it holds a browser file handle to — that keeps the snapshot current.
  if (req.method === 'POST' && url.pathname === '/api/settings/resume-file') {
    if (!isAdmin) return forbidden(res);
    let person;
    try {
      person = personFromQuery(url);
    } catch (err) {
      return json(res, 400, { error: err.message });
    }
    const rawName = path.basename(url.searchParams.get('name') || 'resume');
    const ext = (path.extname(rawName) || '.docx').toLowerCase().replace(/[^.a-z0-9]/g, '');
    let body;
    try {
      body = await readRawBody(req, 50 * 1024 * 1024);
    } catch (err) {
      return json(res, 413, { error: err.message });
    }
    if (!body.length) return json(res, 400, { error: 'The uploaded resume is empty' });
    const dataDir = path.dirname(DB_PATH);
    const target = path.join(dataDir, `standard-resume-${person.id}${ext}`);
    await writeFile(target, body);
    // The previous snapshot may live elsewhere — a format switch (.pdf ->
    // .docx) or the legacy single-person standard-resume.* name — tidy it.
    const old = person.resume_path ? path.resolve(person.resume_path) : '';
    if (old && old !== path.resolve(target)
      && path.dirname(old).toLowerCase() === path.resolve(dataDir).toLowerCase()
      && path.basename(old).toLowerCase().startsWith('standard-resume')) {
      await rm(old, { force: true });
    }
    person = updatePerson(person.id, { resume_path: target });
    return json(res, 200, { path: target, original_name: rawName, ...(await settingsPayload(person)) });
  }

  // Serves a generated document inline (Markdown renders as plain text) or as
  // a download with a friendly filename. With &standard=1, a job that has no
  // tailored resume gets the person's standard resume instead — the one that
  // was sent with the application.
  if (req.method === 'GET' && url.pathname === '/api/document') {
    const jobId = Number(url.searchParams.get('job'));
    const kind = url.searchParams.get('kind') || '';
    const job = Number.isInteger(jobId) ? getJob({ id: jobId }) : null;
    // 404 (not 403) so another person's document ids aren't confirmed to exist.
    if (!job || (!isAdmin && job.person_id !== user.person_id)) return json(res, 404, { error: 'No such document' });
    const doc = getJobDocument(jobId, kind);
    const standard = !doc && kind === 'resume' && url.searchParams.get('standard') ? getPerson(job.person_id).resume_path : '';
    if (!doc && !standard) return json(res, 404, { error: 'No such document' });
    let filePath;
    if (doc) {
      const base = documentsDir(getPerson(job.person_id));
      filePath = path.resolve(base, doc.path);
      if (!filePath.startsWith(path.resolve(base))) return json(res, 403, { error: 'Forbidden' });
    } else {
      filePath = path.resolve(standard);
    }
    let content;
    try {
      content = await readFile(filePath);
    } catch {
      return json(res, 404, { error: `Document file missing on disk: ${filePath}` });
    }
    const ext = path.extname(filePath).toLowerCase();
    const label = kind === 'resume' ? 'Resume' : 'Cover Letter';
    const name = `${label} - ${job.company} - ${job.title}${ext}`.replace(/[<>:"\/\\|?*]/g, '_');
    // Header values must be Latin-1 (an en dash in a job title would make
    // writeHead throw), so send an ASCII fallback filename plus the exact
    // name RFC 5987-encoded — browsers prefer the filename* form.
    const ascii = name.replace(/[^\x20-\x7e]/g, '_');
    const encoded = encodeURIComponent(name).replace(/['()*!]/g, c => '%' + c.charCodeAt(0).toString(16).toUpperCase());
    res.writeHead(200, {
      'Content-Type': MIME[ext] || 'application/octet-stream',
      // The URL stays the same when a document is regenerated or replaced by
      // an upload, so it must never be served from the browser cache.
      'Cache-Control': 'no-store',
      // inline: Markdown displays in the browser; .docx downloads either way,
      // and the filename here makes that download friendly too.
      'Content-Disposition': `${url.searchParams.get('download') ? 'attachment' : 'inline'}; filename="${ascii}"; filename*=UTF-8''${encoded}`
    });
    return res.end(content);
  }

  // Compose the Interested-jobs digest email for one person: recipient (their
  // saved email), subject, and HTML/plain-text bodies with per-job feedback
  // links. Composing only — sending is up to the caller.
  if (req.method === 'POST' && url.pathname === '/api/interested-email') {
    if (!isAdmin) return forbidden(res);
    let person;
    try {
      person = personFromQuery(url);
    } catch (err) {
      return json(res, 400, { error: err.message });
    }
    const body = await readBody(req);
    try {
      return json(res, 200, composeInterestedEmail({ personId: person.id, baseUrl: body.base_url }));
    } catch (err) {
      return json(res, 400, { error: err.message });
    }
  }

  // Human-friendly preview of that email: the rendered message plus a toolbar
  // to copy it (rich text for pasting into a compose window, or raw HTML).
  if (req.method === 'GET' && url.pathname === '/api/interested-email/preview') {
    if (!isAdmin) return forbidden(res);
    let email;
    try {
      email = composeInterestedEmail({ personId: personFromQuery(url).id });
    } catch (err) {
      res.writeHead(400, { 'Content-Type': 'text/html; charset=utf-8' });
      return res.end(`<!doctype html><meta charset="utf-8"><body style="font-family:Segoe UI,Arial,sans-serif;padding:40px;"><h2>Can't build the email</h2><p>${err.message.replace(/</g, '&lt;')}</p></body>`);
    }
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    return res.end(`<!doctype html>
<html><head><meta charset="utf-8"><title>Email preview — ${email.person_name}</title>
<style>
  body { margin: 0; font-family: 'Segoe UI', Arial, sans-serif; background: #f5f6f8; }
  .bar { position: sticky; top: 0; background: #1f2733; color: #fff; padding: 12px 20px; display: flex; gap: 16px; align-items: center; flex-wrap: wrap; }
  .bar .meta { font-size: 13px; line-height: 1.5; }
  .bar button { padding: 6px 14px; border: none; border-radius: 6px; cursor: pointer; font-size: 13px; }
  .mail { background: #fff; max-width: 720px; margin: 24px auto; padding: 28px 36px; border-radius: 10px; border: 1px solid #ddd; }
  #copied { color: #8f8; font-size: 13px; }
</style></head>
<body>
  <div class="bar">
    <div class="meta"><strong>To:</strong> ${email.to.replace(/</g, '&lt;')}<br><strong>Subject:</strong> ${email.subject.replace(/</g, '&lt;')}</div>
    <button onclick="copyRich()">Copy email (paste into compose window)</button>
    <button onclick="copyRaw()">Copy raw HTML</button>
    <span id="copied"></span>
  </div>
  <div class="mail" id="mail"></div>
  <script id="payload" type="application/json">${JSON.stringify({ html: email.html, text: email.text }).replace(/</g, '\\u003c')}</script>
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
</body></html>`);
  }

  if (req.method === 'GET' && url.pathname === '/api/stats') {
    const p = url.searchParams.get('person');
    const personId = isAdmin ? (p ? Number(p) : undefined) : user.person_id;
    return json(res, 200, { ...getStats({ personId }), statuses: STATUSES, levels: LEVELS });
  }

  if (req.method === 'POST' && url.pathname === '/api/jobs') {
    const body = await readBody(req);
    const jobs = Array.isArray(body) ? body : [body];
    for (const job of jobs) {
      if (!job.title || !job.company || !job.url) {
        return json(res, 400, { error: 'Each job requires title, company, and url' });
      }
      // Users can only add jobs to their own list.
      if (!isAdmin) job.person_id = user.person_id;
    }
    // Jobs without their own person_id go to ?person=<id> (or the only person).
    try {
      const needsDefault = jobs.some(job => job.person_id == null);
      const result = addJobs(jobs, needsDefault ? personFromQuery(url).id : undefined);
      // Single manual job entry. Bulk searches use the job-search skill.
      if (isAdmin && result.jobs.length === 1) {
        const [job] = result.jobs;
        if (getCompany(job.company).job_count === 1) {
          void findNewCompanyLogo(job.company, /^https?:/.test(job.url) ? job.url.split(/[?#]/)[0] : '');
        }
      }
      return json(res, 201, result);
    } catch (err) {
      return json(res, 400, { error: err.message });
    }
  }

  // Generate the tailored resume + cover letter for one job. Slow (two model
  // calls happen server-side before this responds). The optional JSON body
  // carries { instructions }: the candidate's special guidance for this
  // application, folded into the generation prompt.
  if (req.method === 'POST' && parts[0] === 'api' && parts[1] === 'jobs' && parts.length === 4 && parts[3] === 'generate') {
    const id = Number(parts[2]);
    if (!Number.isInteger(id)) return json(res, 400, { error: 'Invalid job id' });
    if (!isAdmin) {
      const job = getJob({ id });
      if (!job || job.person_id !== user.person_id) return json(res, 404, { error: 'Job not found' });
    }
    try {
      const body = await readBody(req);
      const instructions = typeof body.instructions === 'string' ? body.instructions : '';
      return json(res, 200, await generateJobDocuments({ id, instructions }));
    } catch (err) {
      return json(res, err.message === 'Job not found' ? 404 : 500, { error: err.message });
    }
  }

  // Upload a hand-customized resume or cover letter for one job (raw body,
  // filename in ?name=), replacing the generated document of that kind.
  if (req.method === 'POST' && parts[0] === 'api' && parts[1] === 'jobs' && parts.length === 4 && parts[3] === 'document') {
    const id = Number(parts[2]);
    if (!Number.isInteger(id)) return json(res, 400, { error: 'Invalid job id' });
    const job = getJob({ id });
    // 404 (not 403) so other people's job ids aren't confirmed to exist.
    if (!job || (!isAdmin && job.person_id !== user.person_id)) return json(res, 404, { error: 'Job not found' });
    const kind = url.searchParams.get('kind');
    if (kind !== 'resume' && kind !== 'cover_letter') {
      return json(res, 400, { error: 'kind must be "resume" or "cover_letter"' });
    }
    let body;
    try {
      body = await readRawBody(req, 50 * 1024 * 1024);
    } catch (err) {
      return json(res, 413, { error: err.message });
    }
    if (!body.length) return json(res, 400, { error: 'The uploaded file is empty' });
    try {
      return json(res, 200, await saveUploadedDocument(job, kind, path.basename(url.searchParams.get('name') || ''), body));
    } catch (err) {
      return json(res, 400, { error: err.message });
    }
  }

  // Delete a job's documents (files + DB rows) — one kind via ?kind=, or both
  // without it. The required step before regenerating, so existing documents
  // are never silently overwritten.
  if (req.method === 'DELETE' && parts[0] === 'api' && parts[1] === 'jobs' && parts.length === 4 && parts[3] === 'documents') {
    const id = Number(parts[2]);
    if (!Number.isInteger(id)) return json(res, 400, { error: 'Invalid job id' });
    const job = getJob({ id });
    // 404 (not 403) so other people's job ids aren't confirmed to exist.
    if (!job || (!isAdmin && job.person_id !== user.person_id)) return json(res, 404, { error: 'Job not found' });
    const kind = url.searchParams.get('kind') || undefined;
    if (kind && kind !== 'resume' && kind !== 'cover_letter') {
      return json(res, 400, { error: 'kind must be "resume" or "cover_letter"' });
    }
    try {
      return json(res, 200, { deleted: await deleteJobDocumentFiles(job, kind) });
    } catch (err) {
      return json(res, 400, { error: err.message });
    }
  }

  // Contacts: the recruiters, hiring managers and interviewers the candidate
  // meets, shared like companies. Anyone signed in can list, add and edit
  // them (a user records their own interviewers); deleting is admin's.
  if (url.pathname === '/api/contacts') {
    if (req.method === 'GET') {
      return json(res, 200, listContacts({ company: url.searchParams.get('company') || undefined, q: url.searchParams.get('q') || undefined }));
    }
    if (req.method === 'POST') {
      try {
        return json(res, 201, addContact(await readBody(req)));
      } catch (err) {
        return json(res, /already exists/.test(err.message) ? 409 : 400, { error: err.message });
      }
    }
  }
  // A contact's photo (set or removed through the contact's `photo` field).
  // The UI appends ?v=<photo_updated_at>, so a URL's image never changes.
  if (parts[0] === 'api' && parts[1] === 'contacts' && parts[3] === 'photo' && parts.length === 4 && req.method === 'GET') {
    const photo = getContactPhoto(Number(parts[2]));
    if (!photo) return json(res, 404, { error: 'No photo' });
    res.writeHead(200, { 'Content-Type': photo.mime, 'Content-Length': photo.data.length, 'Cache-Control': 'private, max-age=31536000, immutable' });
    return res.end(photo.data);
  }
  if (parts[0] === 'api' && parts[1] === 'contacts' && parts.length === 3) {
    const id = Number(parts[2]);
    if (!Number.isInteger(id)) return json(res, 400, { error: 'Invalid contact id' });
    if (req.method === 'GET') {
      const contact = getContact(id);
      return contact ? json(res, 200, contact) : json(res, 404, { error: 'Not found' });
    }
    if (req.method === 'PATCH') {
      try {
        const contact = updateContact(id, await readBody(req));
        return contact ? json(res, 200, contact) : json(res, 404, { error: 'Not found' });
      } catch (err) {
        return json(res, 400, { error: err.message });
      }
    }
    if (req.method === 'DELETE') {
      if (!isAdmin) return forbidden(res);
      return deleteContact(id) ? json(res, 200, { deleted: true }) : json(res, 404, { error: 'Not found' });
    }
  }

  // The Interviews page for one job: GET /api/jobs/:id/interviews is the
  // page's data (job, its company, every interview with attendees and Q&A,
  // the preset interview types); POST adds an interview. A non-admin only
  // reaches their own jobs (404 otherwise, so other people's job ids aren't
  // confirmed to exist).
  if (parts[0] === 'api' && parts[1] === 'jobs' && parts.length === 4 && parts[3] === 'interviews') {
    const id = Number(parts[2]);
    if (!Number.isInteger(id)) return json(res, 400, { error: 'Invalid job id' });
    const job = getJob({ id });
    if (!job || (!isAdmin && job.person_id !== user.person_id)) return json(res, 404, { error: 'Job not found' });
    if (req.method === 'GET') {
      // standard_resume: whether the person's standard resume exists, so the
      // page can link it for jobs that weren't sent a tailored one.
      const resumePath = getPerson(job.person_id)?.resume_path;
      return json(res, 200, {
        job: { ...job, doc_kinds: jobDocKinds(id) },
        company: getCompany(job.company),
        interviews: listInterviews(id),
        types: INTERVIEW_TYPES,
        standard_resume: Boolean(resumePath) && existsSync(path.resolve(resumePath))
      });
    }
    if (req.method === 'POST') {
      try {
        return json(res, 201, addInterview(id, await readBody(req)));
      } catch (err) {
        return json(res, 400, { error: err.message });
      }
    }
  }

  // One interview: /api/interviews/:iid (GET, PATCH { type, scheduled_at,
  // notes }, DELETE); .../jobs (POST { job_id } links another job the
  // interview covers) and .../jobs/:jid (DELETE unlinks; the last job can't
  // be); .../attendees (POST { contact_id } or { contact: {...} } to
  // create-and-add) and .../attendees/:cid (DELETE); .../questions (POST
  // { questions, source? } appends, PATCH { order: [ids] } reorders) and
  // .../questions/:qid (PATCH { question, answer }, DELETE); .../generate
  // has Claude propose questions (slow — a minute or so).
  if (parts[0] === 'api' && parts[1] === 'interviews' && parts.length >= 3) {
    const iid = Number(parts[2]);
    if (!Number.isInteger(iid)) return json(res, 400, { error: 'Invalid interview id' });
    const interview = getInterview(iid);
    const job = interview ? getJob({ id: interview.job_id }) : null;
    if (!interview || !job || (!isAdmin && job.person_id !== user.person_id)) return json(res, 404, { error: 'Interview not found' });
    const sub = parts[3];

    try {
      if (parts.length === 3) {
        if (req.method === 'GET') return json(res, 200, interview);
        if (req.method === 'PATCH') return json(res, 200, updateInterview(iid, await readBody(req)));
        if (req.method === 'DELETE') { deleteInterview(iid); return json(res, 200, { deleted: true }); }
      }
      if (sub === 'jobs' && parts.length === 4 && req.method === 'POST') {
        const body = await readBody(req);
        const jid = Number(body.job_id);
        const extra = Number.isInteger(jid) ? getJob({ id: jid }) : null;
        // Same 404 as for any job the caller may not reach.
        if (!extra || (!isAdmin && extra.person_id !== user.person_id)) return json(res, 404, { error: 'Job not found' });
        return json(res, 200, linkInterviewJob(iid, jid));
      }
      if (sub === 'jobs' && parts.length === 5 && req.method === 'DELETE') {
        return json(res, 200, unlinkInterviewJob(iid, Number(parts[4])));
      }
      if (sub === 'generate' && parts.length === 4 && req.method === 'POST') {
        return json(res, 200, await generateInterviewQuestions(iid));
      }
      if (sub === 'attendees' && parts.length === 4 && req.method === 'POST') {
        const body = await readBody(req);
        let contactId = body.contact_id;
        if (contactId == null && body.contact) {
          // Create the contact first; default its company to the job's.
          contactId = addContact({ company: job.company, ...body.contact }).id;
        }
        if (!Number.isInteger(Number(contactId))) return json(res, 400, { error: 'contact_id (or a contact to create) is required' });
        return json(res, 200, addInterviewAttendee(iid, Number(contactId)));
      }
      if (sub === 'attendees' && parts.length === 5 && req.method === 'DELETE') {
        return json(res, 200, removeInterviewAttendee(iid, Number(parts[4])));
      }
      if (sub === 'questions' && parts.length === 4) {
        const body = await readBody(req);
        if (req.method === 'POST') {
          if (!Array.isArray(body.questions) && typeof body.questions !== 'string') return json(res, 400, { error: 'questions (an array, or newline-delimited text) is required' });
          return json(res, 201, { added: addInterviewQuestions(iid, body.questions, { source: body.source }), questions: getInterview(iid).questions });
        }
        if (req.method === 'PATCH') {
          if (!Array.isArray(body.order)) return json(res, 400, { error: 'order (an array of question ids) is required' });
          return json(res, 200, { questions: reorderInterviewQuestions(iid, body.order.map(Number)) });
        }
      }
      if (sub === 'questions' && parts.length === 5) {
        const qid = Number(parts[4]);
        const question = Number.isInteger(qid) ? getInterviewQuestion(qid) : null;
        if (!question || question.interview_id !== iid) return json(res, 404, { error: 'Question not found' });
        if (req.method === 'PATCH') return json(res, 200, updateInterviewQuestion(qid, await readBody(req)));
        if (req.method === 'DELETE') { deleteInterviewQuestion(qid); return json(res, 200, { deleted: true }); }
      }
    } catch (err) {
      return json(res, /already exists/.test(err.message) ? 409 : 400, { error: err.message });
    }
    return json(res, 404, { error: 'Unknown API route' });
  }

  if (parts[0] === 'api' && parts[1] === 'jobs' && parts.length === 3) {
    const id = Number(parts[2]);
    if (!Number.isInteger(id)) return json(res, 400, { error: 'Invalid job id' });
    // Non-admins can only see or touch their own jobs; 404 (not 403) so other
    // people's job ids aren't confirmed to exist.
    if (!isAdmin) {
      const job = getJob({ id });
      if (!job || job.person_id !== user.person_id) return json(res, 404, { error: 'Not found' });
    }

    if (req.method === 'GET') {
      const job = getJob({ id });
      return job ? json(res, 200, job) : json(res, 404, { error: 'Not found' });
    }
    if (req.method === 'PATCH') {
      const body = await readBody(req);
      if (!isAdmin) {
        const blocked = Object.keys(body).filter(k => !USER_EDITABLE_JOB_FIELDS.includes(k));
        if (blocked.length) {
          return forbidden(res, `Your role can only change: ${USER_EDITABLE_JOB_FIELDS.join(', ')}`);
        }
      }
      try {
        const job = updateJob({ id }, body);
        return job ? json(res, 200, job) : json(res, 404, { error: 'Not found' });
      } catch (err) {
        return json(res, 400, { error: err.message });
      }
    }
    if (req.method === 'DELETE') {
      if (!isAdmin) return forbidden(res);
      return deleteJob({ id }) ? json(res, 200, { deleted: true }) : json(res, 404, { error: 'Not found' });
    }
  }

  // User management (invitations, roles, person links) — admin only.
  if (url.pathname === '/api/users') {
    if (!isAdmin) return forbidden(res);
    if (req.method === 'GET') return json(res, 200, listUsers());
    if (req.method === 'POST') {
      const body = await readBody(req);
      try {
        return json(res, 201, addUser(body));
      } catch (err) {
        return json(res, 400, { error: err.message });
      }
    }
  }

  if (parts[0] === 'api' && parts[1] === 'users' && parts.length === 3) {
    if (!isAdmin) return forbidden(res);
    const id = Number(parts[2]);
    if (!Number.isInteger(id)) return json(res, 400, { error: 'Invalid user id' });
    // Admins can't demote or delete their own signed-in account — prevents
    // locking every admin out of the deployment.
    const self = authEnabled() && id === user.id;
    if (req.method === 'PATCH') {
      const body = await readBody(req);
      if (self && body.role !== undefined && body.role !== 'admin') {
        return json(res, 400, { error: 'You cannot remove your own admin role' });
      }
      try {
        const updated = updateUser(id, body);
        return updated ? json(res, 200, updated) : json(res, 404, { error: 'Not found' });
      } catch (err) {
        return json(res, 400, { error: err.message });
      }
    }
    if (req.method === 'DELETE') {
      if (self) return json(res, 400, { error: 'You cannot delete your own account' });
      return deleteUser(id) ? json(res, 200, { deleted: true }) : json(res, 404, { error: 'Not found' });
    }
    if (req.method === 'GET') {
      const found = getUser(id);
      return found ? json(res, 200, found) : json(res, 404, { error: 'Not found' });
    }
  }

  return json(res, 404, { error: 'Unknown API route' });
}

async function serveStatic(res, pathname) {
  let filePath = path.join(DIST_DIR, pathname === '/' ? 'index.html' : pathname);
  if (!filePath.startsWith(DIST_DIR)) {
    res.writeHead(403); return res.end('Forbidden');
  }
  try {
    await stat(filePath);
  } catch {
    filePath = path.join(DIST_DIR, 'index.html'); // SPA fallback
  }
  try {
    const content = await readFile(filePath);
    res.writeHead(200, { 'Content-Type': MIME[path.extname(filePath)] || 'application/octet-stream' });
    res.end(content);
  } catch {
    res.writeHead(500, { 'Content-Type': 'text/plain' });
    res.end('UI not built yet. Run: npm run build');
  }
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, `http://localhost:${PORT}`);
  try {
    // Order matters: /mcp has its own bearer-token auth; /api/auth/* and
    // /respond/* work without a session (sign-in itself, and the tokenized
    // candidate-feedback links); every other /api route needs a signed-in
    // user. Static files stay public — the SPA shell *is* the sign-in page.
    if (url.pathname === '/mcp') return await handleMcp(req, res);
    if (url.pathname.startsWith('/api/auth/') || url.pathname === '/api/me') {
      return await handleAuth(req, res, url, { json, readBody });
    }
    if (await handleRespond(req, res, url)) return;
    if (url.pathname.startsWith('/api/')) {
      const user = requestUser(req);
      if (!user) return json(res, 401, { error: 'Sign in required' });
      return await handleApi(req, res, url, user);
    }
    return await serveStatic(res, url.pathname);
  } catch (err) {
    return json(res, 500, { error: err.message });
  }
});

// Document generation can hold a request open for several minutes; Node's
// default 300s request timeout would kill the socket mid-generation.
server.requestTimeout = 0;

server.listen(PORT, HOST, () => {
  console.log(`JobTracker running at http://localhost:${PORT}`);
  if (HOST !== '127.0.0.1') console.log(`Listening on ${HOST}; email feedback links use ${defaultBaseUrl()}`);
  console.log(`Database: ${DB_PATH}`);
});
