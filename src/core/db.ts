import { faviconUrl, logoUrl } from './company-logos.js';
import { DatabaseSync } from 'node:sqlite';
import { mkdirSync } from 'node:fs';
import { randomBytes } from 'node:crypto';
import path from 'node:path';
import { dataDir, files } from './paths.js';
import { prepareHome } from './private-copy.js';
import { parseSalary } from '../shared/salary.js';
import { serializeCriteria } from '../shared/search-criteria.js';
import { backupDatabase } from './import.js';
import { DUPLICATE_REASON, OPEN_APPLICATION_STATUSES, STATUSES, canonicalStatus, joinReasons, parseReasons } from '../shared/statuses.js';

prepareHome();
const DATA_DIR = dataDir();
export const DB_PATH = files.db();

// Pipeline order (also the UI's sort order). "Not Interested" is the
// candidate passing on a job, with any reasons in rejection_reason;
// "Rejected" is the employer passing on them;
// "Withdrew" is the candidate dropping out after applying. "No Response" is an
// application that has gone quiet. "Duplicate" is a second copy of a job
// already tracked (another URL for the same req); it is kept rather than
// deleted so the daily search's URL dedupe keeps skipping it.
export { STATUSES, REJECTION_REASONS } from '../shared/statuses.js';

// The status and reasons a job ends up with. Reasons only go with "Not Interested", and a duplicate
// post given as the reason makes the job a "Duplicate".
function passedOn(status, reason) {
  status = canonicalStatus(status);
  if (status !== 'Not Interested') return { status, reasons: [] as string[] };
  const reasons = parseReasons(reason);
  return reasons.includes(DUPLICATE_REASON) ? { status: 'Duplicate', reasons: [] as string[] } : { status, reasons };
}

// Skills a "Not Qualified" job asked for that the candidate lacks. Stored as a
// comma-delimited string; these helpers keep it tidy (trimmed, deduped
// case-insensitively, joined with ", ") so the UI's suggestion list stays clean.
export function parseSkills(text) {
  const seen = new Set();
  const out: any[] = [];
  for (const raw of String(text || '').split(',')) {
    const skill = raw.trim();
    const key = skill.toLowerCase();
    if (!skill || seen.has(key)) continue;
    seen.add(key);
    out.push(skill);
  }
  return out;
}

export function normalizeSkills(text) {
  return parseSkills(text).join(', ');
}

// Referral names (companies.referrals) are stored the same way — a
// comma-delimited, case-insensitively deduped list — so they share the helpers.
export const parseNames = parseSkills;
export const normalizeNames = normalizeSkills;

// Interview questions (companies.interview_questions) are stored one per
// line. Accepts an array or newline-delimited text; trims, drops blanks and
// list markers ("- ", "1. "), and dedupes case-insensitively.
export function parseQuestions(value) {
  const lines = Array.isArray(value) ? value : String(value || '').split(/\r?\n/);
  const seen = new Set();
  const out: any[] = [];
  for (const raw of lines) {
    const q = String(raw ?? '').trim().replace(/^(?:[-*•]|\d+[.)])\s+/, '').trim();
    const key = q.toLowerCase();
    if (!q || seen.has(key)) continue;
    seen.add(key);
    out.push(q);
  }
  return out;
}

export function normalizeQuestions(value) {
  return parseQuestions(value).join('\n');
}

// Where a job is done (jobs.work_mode); '' = the posting doesn't say, or nobody has looked yet.
export const WORK_MODES = ['Remote', 'Hybrid', 'On-site'];

export function normalizeWorkMode(value) {
  const key = (v) => String(v ?? '').toLowerCase().replace(/[^a-z]/g, '');
  return WORK_MODES.find(m => key(m) === key(value)) ?? '';
}

// Skills a posting asks for (jobs.posting_skills), one per line, required ones first. known: skills
// already used, whose spelling is kept. A comma would split one in missing_skills, so it becomes a slash.
const MAX_POSTING_SKILLS = 15;
export function normalizePostingSkills(value, known: string[] = []) {
  const list = Array.isArray(value) ? value : String(value ?? '').split(/[\n,]/);
  const spelling = new Map(known.map(k => [k.toLowerCase(), k]));
  return parseQuestions(list.map(v => String(v ?? '').replace(/\s*[,\n]\s*/g, '/'))).slice(0, MAX_POSTING_SKILLS)
    .map(k => spelling.get(k.toLowerCase()) ?? k).join('\n');
}

// Job boards (companies.job_boards) are the places a company's openings are
// listed, filtered to that company — its careers site, its Greenhouse/Lever/
// Ashby/Workday board, a LinkedIn or Indeed search for its name — stored one
// URL per line. Never individual postings: those are jobs, and a link to one
// goes stale when the req closes. Accepts an array or newline-delimited text;
// keeps only http(s) URLs, drops anything that looks like a single posting,
// strips job-selection parameters from search URLs, and dedupes (ignoring
// the host's case and a trailing slash).
const POSTING_PARAMS = ['currentJobId', 'gh_jid', 'jk', 'vjk'];

export function isJobPostingUrl(value) {
  let u;
  try { u = new URL(String(value)); } catch { return false; }
  const host = u.hostname.toLowerCase();
  const path = u.pathname.toLowerCase();
  if (host.endsWith('linkedin.com')) return /^\/jobs\/view\//.test(path);
  if (host.endsWith('indeed.com')) return /^\/(viewjob|rc\/clk|pagead)/.test(path);
  if (host.endsWith('greenhouse.io')) return /\/jobs\/\d+/.test(path);
  if (host.endsWith('lever.co') || host.endsWith('ashbyhq.com')) return /^\/[^/]+\/[0-9a-f-]{20,}/.test(path);
  if (host.endsWith('smartrecruiters.com')) return /^\/[^/]+\/\d+/.test(path);
  if (host.endsWith('myworkdayjobs.com')) return /\/job\//.test(path);
  // Anything else: a /job/<slug> page or a /jobs/<numeric id> page.
  return /\/job\/[^/]+/.test(path) || /\/jobs?\/(?:[^/]+\/)?\d{4,}(?:[/-]|$)/.test(path);
}

export function parseJobBoards(value) {
  const lines = Array.isArray(value) ? value : String(value || '').split(/\r?\n/);
  const seen = new Set();
  const out: any[] = [];
  for (const raw of lines) {
    const text = String(raw ?? '').trim().replace(/^(?:[-*•]|\d+[.)])\s+/, '').trim();
    let u;
    try { u = new URL(text); } catch { continue; }
    if (!/^https?:$/.test(u.protocol) || isJobPostingUrl(u.href)) continue;
    // Deleting re-encodes the query ("%20" → "+"), so only when needed.
    for (const p of POSTING_PARAMS) if (u.searchParams.has(p)) u.searchParams.delete(p);
    const key = `${u.host.toLowerCase()}${u.pathname.replace(/\/+$/, '')}${u.search}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(u.href);
  }
  return out;
}

export function normalizeJobBoards(value) {
  return parseJobBoards(value).join('\n');
}

// The company-filtered board a posting URL came from, when its ATS is
// recognizable (a Greenhouse/Lever/Ashby/SmartRecruiters board, a Workday
// site, or a LinkedIn search for the company's name); null otherwise.
export function jobBoardFromPostingUrl(value, company) {
  let u;
  try { u = new URL(String(value)); } catch { return null; }
  const host = u.hostname.toLowerCase();
  const [first, second] = u.pathname.split('/').filter(Boolean);
  if (/(^|\.)greenhouse\.io$/.test(host) && first && first !== 'embed') return `https://job-boards.greenhouse.io/${first}`;
  if (host === 'jobs.lever.co' && first) return `https://jobs.lever.co/${first}`;
  if (host === 'jobs.ashbyhq.com' && first) return `https://jobs.ashbyhq.com/${first}`;
  if (host === 'jobs.smartrecruiters.com' && first) return `https://jobs.smartrecruiters.com/${first}`;
  if (host.endsWith('myworkdayjobs.com') && first) {
    // https://tenant.wd5.myworkdayjobs.com/[en-US/]Site/job/...
    const site = /^[a-z]{2}-[a-z]{2}$/i.test(first) ? second : first;
    if (site && site !== 'job') return `${u.origin}/${site}`;
  }
  if (host.endsWith('linkedin.com') && /^\/jobs\//.test(u.pathname) && company) {
    return `https://www.linkedin.com/jobs/search-results/?keywords=${encodeURIComponent(company)}`;
  }
  return null;
}

// Stock ticker symbols are stored upper-case without exchange prefixes or
// decoration ("nasdaq: msft" → "MSFT"); anything that isn't a plausible symbol
// is dropped rather than saved.
export function normalizeTicker(value) {
  const raw = String(value || '').trim().toUpperCase().replace(/^\$/, '');
  const symbol = raw.includes(':') ? raw.slice(raw.lastIndexOf(':') + 1).trim() : raw;
  return /^[A-Z0-9]{1,6}(?:[.-][A-Z0-9]{1,3})?$/.test(symbol) ? symbol : '';
}

export const LEVELS = ['Senior', 'Staff', 'Principal', 'Lead', 'Manager', 'Senior Manager', 'Director', 'Senior Director', 'VP', 'Executive', 'Other'];

export const COMPANY_TYPES = ['Startup', 'Small Company', 'Mid-size Company', 'Enterprise', 'Agency / Consultancy', 'Non-profit', 'Government', 'Other'];

// LinkedIn-style headcount buckets, since that's how companies usually self-report.
export const EMPLOYEE_COUNTS = ['1-10', '11-50', '51-200', '201-500', '501-1,000', '1,001-5,000', '5,001-10,000', '10,000+'];

// Ordered most-specific first: "Senior Engineering Manager" must classify as
// Senior Manager (not Senior), "Senior/Staff Engineer" as Staff (the higher band).
const LEVEL_PATTERNS = [
  ['Executive', /\bchief\b|\bc[eit]o\b|\bciso\b/i],
  ['VP', /\bvp\b|vice president/i],
  ['Senior Director', /\b(senior|sr\.?)\s+director\b/i],
  ['Director', /\bdirector\b/i],
  ['Senior Manager', /\b(senior|sr\.?)\s+(\w+\s+)?manager\b/i],
  ['Manager', /\bmanager\b/i],
  ['Principal', /\bprincipal\b/i],
  ['Staff', /\bstaff\b/i],
  ['Lead', /\blead\b/i],
  ['Senior', /\b(senior|sr)\b\.?/i]
];

export function classifyLevel(text) {
  for (const [level, re] of LEVEL_PATTERNS) {
    if ((re as RegExp).test(text || '')) return level;
  }
  return 'Other';
}

// Canonicalize a caller-supplied level ("sr. manager" -> "Senior Manager");
// values that don't map to a known level are kept as given.
function normalizeLevel(level) {
  const exact = LEVELS.find(l => l.toLowerCase() === level.trim().toLowerCase());
  if (exact) return exact;
  const classified = classifyLevel(level);
  return classified !== 'Other' ? classified : level.trim();
}

mkdirSync(DATA_DIR, { recursive: true });

// node:sqlite types every column as SQLOutputValue; the domain code reads rows by
// column name, so rows are typed loosely here and checked by the code that uses them.
type Row = Record<string, any>;
interface Statement {
  run(...params: any[]): { changes: number | bigint; lastInsertRowid: number | bigint };
  get(...params: any[]): any;
  all(...params: any[]): any[];
}
interface Database {
  exec(sql: string): void;
  prepare(sql: string): Statement;
  close(): void;
}
export const db: Database = new DatabaseSync(DB_PATH) as unknown as Database;
// The window, the MCP server and headless searches share this file: wait for a writer
// instead of failing with SQLITE_BUSY.
db.exec("PRAGMA busy_timeout = 5000");
db.exec(`
  PRAGMA journal_mode = WAL;
  CREATE TABLE IF NOT EXISTS jobs (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    person_id INTEGER NOT NULL DEFAULT 1,
    date_found TEXT NOT NULL,
    title TEXT NOT NULL,
    company TEXT NOT NULL,
    url TEXT NOT NULL,
    category TEXT DEFAULT '',
    salary TEXT DEFAULT '',
    salary_confidence TEXT DEFAULT 'ok',
    fit TEXT DEFAULT '',
    status TEXT NOT NULL DEFAULT 'new',
    note TEXT DEFAULT '',
    created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
    updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
  );
  CREATE INDEX IF NOT EXISTS idx_jobs_status ON jobs(status);
  CREATE INDEX IF NOT EXISTS idx_jobs_date_found ON jobs(date_found);
`);

// Migration: add the level column and classify any rows that predate it.
{
  const cols = db.prepare('PRAGMA table_info(jobs)').all().map(c => c.name);
  if (!cols.includes('level')) {
    db.exec("ALTER TABLE jobs ADD COLUMN level TEXT NOT NULL DEFAULT ''");
  }
  const unleveled = db.prepare("SELECT id, title FROM jobs WHERE level = ''").all();
  const setLevel = db.prepare('UPDATE jobs SET level = ? WHERE id = ?');
  for (const row of unleveled) setLevel.run(classifyLevel(row.title), row.id);
}

// Migration: add the rejection_reason column (why a job is "Not Moving Forward").
{
  const cols = db.prepare('PRAGMA table_info(jobs)').all().map(c => c.name);
  if (!cols.includes('rejection_reason')) {
    db.exec("ALTER TABLE jobs ADD COLUMN rejection_reason TEXT NOT NULL DEFAULT ''");
  }
}

// Migration: companies table — per-company notes/info. (Its original global
// "not interested" flag, and the later "favorite" one, moved to the per-person
// company_flags table below.)
db.exec(`
  CREATE TABLE IF NOT EXISTS companies (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL UNIQUE,
    website TEXT DEFAULT '',
    note TEXT DEFAULT '',
    created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
    updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
  );
`);

// Migration: add company_type and employee_count to companies.
{
  const cols = db.prepare('PRAGMA table_info(companies)').all().map(c => c.name);
  if (!cols.includes('company_type')) {
    db.exec("ALTER TABLE companies ADD COLUMN company_type TEXT NOT NULL DEFAULT ''");
  }
  if (!cols.includes('employee_count')) {
    db.exec("ALTER TABLE companies ADD COLUMN employee_count TEXT NOT NULL DEFAULT ''");
  }
}

// Migration: add parsed salary range columns, backfilled from the salary strings.
{
  const cols = db.prepare('PRAGMA table_info(jobs)').all().map(c => c.name);
  if (!cols.includes('salary_min')) {
    db.exec('ALTER TABLE jobs ADD COLUMN salary_min INTEGER; ALTER TABLE jobs ADD COLUMN salary_max INTEGER;');
    const rows = db.prepare("SELECT id, salary FROM jobs WHERE salary != ''").all();
    const setRange = db.prepare('UPDATE jobs SET salary_min = ?, salary_max = ? WHERE id = ?');
    for (const row of rows) {
      const { min, max } = parseSalary(row.salary);
      if (min != null || max != null) setRange.run(min, max, row.id);
    }
  }
}

// Migration: app settings (key/value) and generated job documents. Documents
// live on disk in a per-job folder; rows hold paths relative to the documents
// base directory so the whole tree can be moved by changing one setting.
db.exec(`
  CREATE TABLE IF NOT EXISTS settings (
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL DEFAULT ''
  );
  CREATE TABLE IF NOT EXISTS job_documents (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    job_id INTEGER NOT NULL,
    kind TEXT NOT NULL,
    path TEXT NOT NULL,
    created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
    updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
    UNIQUE(job_id, kind)
  );
`);

// Migration: people. Each person has their own set of jobs and their own
// document-generation config (resume_path: their standard resume, the source
// of truth for generated documents; documents_dir: base folder for per-job
// document folders, empty = <data dir>/documents).
db.exec(`
  CREATE TABLE IF NOT EXISTS people (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL UNIQUE,
    resume_path TEXT NOT NULL DEFAULT '',
    documents_dir TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
    updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
  );
`);

// Migration: the person's email address — where their Interested-jobs digest
// email is sent.
{
  const cols = db.prepare('PRAGMA table_info(people)').all().map(c => c.name);
  if (!cols.includes('email')) {
    db.exec("ALTER TABLE people ADD COLUMN email TEXT NOT NULL DEFAULT ''");
  }
}

// Migration: per-person job-search instructions — free-form guidance for the
// AI that hunts for this person's jobs (target roles, locations, salary floor,
// preferred sources, deal-breakers). Stored here so the instructions travel
// with the database instead of living in some assistant's own memory.
{
  const cols = db.prepare('PRAGMA table_info(people)').all().map(c => c.name);
  if (!cols.includes('search_instructions')) {
    db.exec("ALTER TABLE people ADD COLUMN search_instructions TEXT NOT NULL DEFAULT ''");
  }
}

// Migration: the name the person signs generated cover letters with (e.g.
// "Ian Lee" when the resume says "Richard Ian Lee"). Empty = sign with the
// name on the resume.
{
  const cols = db.prepare('PRAGMA table_info(people)').all().map(c => c.name);
  if (!cols.includes('preferred_name')) {
    db.exec("ALTER TABLE people ADD COLUMN preferred_name TEXT NOT NULL DEFAULT ''");
  }
}

// Migration: per-job feedback token. Minted when a job first goes into a
// digest email; its /respond/<token> links let the candidate report back
// without authentication, so the token must be unguessable.
{
  const cols = db.prepare('PRAGMA table_info(jobs)').all().map(c => c.name);
  if (!cols.includes('feedback_token')) {
    db.exec("ALTER TABLE jobs ADD COLUMN feedback_token TEXT NOT NULL DEFAULT ''");
  }
  db.exec("CREATE UNIQUE INDEX IF NOT EXISTS idx_jobs_feedback_token ON jobs(feedback_token) WHERE feedback_token != ''");
}

// Migration: the candidate's own note on a job. The original `note` column is
// the admin's note; `user_note` belongs to the signed-in user tracking the job.
{
  const cols = db.prepare('PRAGMA table_info(jobs)').all().map(c => c.name);
  if (!cols.includes('user_note')) {
    db.exec("ALTER TABLE jobs ADD COLUMN user_note TEXT NOT NULL DEFAULT ''");
  }
}

// Migration: web accounts and their sessions. A user signs in with Google;
// the email is the identity. role is 'admin' or 'user'; person_id links a
// 'user' account to the person whose jobs they see.
db.exec(`
  CREATE TABLE IF NOT EXISTS users (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    email TEXT NOT NULL UNIQUE COLLATE NOCASE,
    name TEXT NOT NULL DEFAULT '',
    picture TEXT NOT NULL DEFAULT '',
    role TEXT NOT NULL DEFAULT 'user',
    person_id INTEGER,
    created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
    last_login_at TEXT NOT NULL DEFAULT ''
  );
  CREATE TABLE IF NOT EXISTS sessions (
    token TEXT PRIMARY KEY,
    user_id INTEGER NOT NULL,
    created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
    expires_at TEXT NOT NULL
  );
`);

// Seed the first person, inheriting the legacy global settings (settings-table
// rows from single-person databases; empty on a fresh database).
if (!db.prepare('SELECT 1 FROM people LIMIT 1').get()) {
  const legacy = Object.fromEntries(db.prepare('SELECT key, value FROM settings').all().map(r => [r.key, r.value]));
  db.prepare('INSERT INTO people (name, resume_path, documents_dir) VALUES (?, ?, ?)')
    .run('Default', legacy.resume_path || '', legacy.documents_dir || '');
}

// Migration: single-person jobs tables (no person_id, globally-unique url)
// are rebuilt with a person_id owned by the seeded person, and URL uniqueness
// becomes per-person so two people can track the same posting independently.
{
  const cols = db.prepare('PRAGMA table_info(jobs)').all().map(c => c.name);
  if (!cols.includes('person_id')) {
    const firstPerson = db.prepare('SELECT MIN(id) AS id FROM people').get().id;
    const copyCols = cols.join(', ');
    db.exec(`
      CREATE TABLE jobs_migrated (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        person_id INTEGER NOT NULL DEFAULT ${firstPerson},
        date_found TEXT NOT NULL,
        title TEXT NOT NULL,
        company TEXT NOT NULL,
        url TEXT NOT NULL,
        category TEXT DEFAULT '',
        salary TEXT DEFAULT '',
        salary_min INTEGER,
        salary_max INTEGER,
        salary_confidence TEXT DEFAULT 'ok',
        fit TEXT DEFAULT '',
        status TEXT NOT NULL DEFAULT 'new',
        note TEXT DEFAULT '',
        level TEXT NOT NULL DEFAULT '',
        rejection_reason TEXT NOT NULL DEFAULT '',
        created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
        updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
      );
      INSERT INTO jobs_migrated (${copyCols}) SELECT ${copyCols} FROM jobs;
      DROP TABLE jobs;
      ALTER TABLE jobs_migrated RENAME TO jobs;
      CREATE INDEX IF NOT EXISTS idx_jobs_status ON jobs(status);
      CREATE INDEX IF NOT EXISTS idx_jobs_date_found ON jobs(date_found);
    `);
  }
  // Backs the per-person duplicate skip in addJobs (ON CONFLICT(person_id, url)).
  db.exec('CREATE UNIQUE INDEX IF NOT EXISTS idx_jobs_person_url ON jobs(person_id, url)');
}

// Migration: add the missing_skills column (what a "Not Qualified" job wanted
// that the candidate lacks). Runs after the person_id rebuild so a legacy
// single-person table isn't rebuilt with a column it doesn't yet know about.
{
  const cols = db.prepare('PRAGMA table_info(jobs)').all().map(c => c.name);
  if (!cols.includes('missing_skills')) {
    db.exec("ALTER TABLE jobs ADD COLUMN missing_skills TEXT NOT NULL DEFAULT ''");
  }
}

// Migration: what the candidate put in the application itself. proposed_salary
// is the minimum annual salary they asked for (if the application asked);
// application_notes is anything about the application process worth
// remembering in an interview. Both are prompted for when a job is set to
// "Applied", but unlike rejection_reason they are NOT cleared when the status
// moves on — they matter most at Interviewing/Offer.
{
  const cols = db.prepare('PRAGMA table_info(jobs)').all().map(c => c.name);
  if (!cols.includes('proposed_salary')) {
    db.exec('ALTER TABLE jobs ADD COLUMN proposed_salary INTEGER');
  }
  if (!cols.includes('application_notes')) {
    db.exec("ALTER TABLE jobs ADD COLUMN application_notes TEXT NOT NULL DEFAULT ''");
  }
}

// Migration: referrals. jobs.referred_by is who referred the candidate to the
// job, if anyone; companies.referrals is the comma-delimited list of everyone
// who has ever referred them to that company's jobs. The list is maintained
// automatically — setting referred_by on a job adds the name to its company's
// list — so the UI can offer it as a drop-down on the company's other jobs.
{
  const jobCols = db.prepare('PRAGMA table_info(jobs)').all().map(c => c.name);
  if (!jobCols.includes('referred_by')) {
    db.exec("ALTER TABLE jobs ADD COLUMN referred_by TEXT NOT NULL DEFAULT ''");
  }
  const companyCols = db.prepare('PRAGMA table_info(companies)').all().map(c => c.name);
  if (!companyCols.includes('referrals')) {
    db.exec("ALTER TABLE companies ADD COLUMN referrals TEXT NOT NULL DEFAULT ''");
  }
}

// Migration: jobs.via_recruiter — 1 when a recruiter is handling this job for the
// candidate, so they must not apply for it themselves. Such a job can't be ticked
// in the jobs list, and the application queue and prompts refuse it (see
// applyRefusal in application.ts).
{
  const cols = db.prepare('PRAGMA table_info(jobs)').all().map(c => c.name);
  if (!cols.includes('via_recruiter')) {
    db.exec('ALTER TABLE jobs ADD COLUMN via_recruiter INTEGER NOT NULL DEFAULT 0');
  }
}

// Migration: what the posting says, in short, written by the search that adds a job or by
// summary.ts. summary is a sentence or two; expectations is a newline-delimited list of what is
// unusual or doesn't match the person; work_mode is one of WORK_MODES; travel is short free text.
{
  const cols = db.prepare('PRAGMA table_info(jobs)').all().map(c => c.name);
  for (const col of ['summary', 'expectations', 'work_mode', 'travel']) {
    if (!cols.includes(col)) db.exec(`ALTER TABLE jobs ADD COLUMN ${col} TEXT NOT NULL DEFAULT ''`);
  }
}

// Migration: posting_skills, the skills the posting asks for, one per line; '' = not known.
if (!db.prepare('PRAGMA table_info(jobs)').all().some(c => c.name === 'posting_skills')) {
  db.exec("ALTER TABLE jobs ADD COLUMN posting_skills TEXT NOT NULL DEFAULT ''");
}

// Migration: more company profile fields. ticker is the stock symbol of a
// publicly traded company (the UI links it to Fidelity's research page);
// gross_revenue is free text ("$245.1B (FY2024)") since sources report it in
// every shape; interview_questions is a newline-delimited list of questions
// to ask the company in an interview. All three are filled by company research.
{
  const cols = db.prepare('PRAGMA table_info(companies)').all().map(c => c.name);
  if (!cols.includes('ticker')) {
    db.exec("ALTER TABLE companies ADD COLUMN ticker TEXT NOT NULL DEFAULT ''");
  }
  if (!cols.includes('logo_url')) {
    db.exec("ALTER TABLE companies ADD COLUMN logo_url TEXT NOT NULL DEFAULT ''");
  }
  if (!cols.includes('gross_revenue')) {
    db.exec("ALTER TABLE companies ADD COLUMN gross_revenue TEXT NOT NULL DEFAULT ''");
  }
  if (!cols.includes('interview_questions')) {
    db.exec("ALTER TABLE companies ADD COLUMN interview_questions TEXT NOT NULL DEFAULT ''");
  }
}

// Migration: job_boards — newline-delimited URLs of the sites listing the
// company's openings, filtered to the company (see parseJobBoards). Added to
// by hand, by company research, by job-search runs, and automatically when a
// job is added from a recognizable ATS board.
{
  const cols = db.prepare('PRAGMA table_info(companies)').all().map(c => c.name);
  if (!cols.includes('job_boards')) {
    db.exec("ALTER TABLE companies ADD COLUMN job_boards TEXT NOT NULL DEFAULT ''");
    // Backfill from the postings already tracked.
    const boards = new Map();
    for (const { company, url } of db.prepare('SELECT company, url FROM jobs ORDER BY id').all()) {
      const board = jobBoardFromPostingUrl(url, company);
      if (board) boards.set(company, [...(boards.get(company) || []), board]);
    }
    const insert = db.prepare('INSERT OR IGNORE INTO companies (name) VALUES (?)');
    const update = db.prepare('UPDATE companies SET job_boards = ? WHERE name = ?');
    for (const [company, urls] of boards) {
      insert.run(company);
      update.run(normalizeJobBoards(urls), company);
    }
  }
}

// Migration: the favorite and not-interested flags are per person, not per
// company — Gabe may pass on an airline Ian is keen on. They live in
// company_flags, one row per (company, person); a company's profile stays
// shared. Flags that were global are handed to every person who tracks a job
// at that company (the people who could have set them); a flagged company
// nobody tracks keeps its flags for everyone. The old columns are dropped so
// nothing can read the stale global values by accident.
db.exec(`
  CREATE TABLE IF NOT EXISTS company_flags (
    company TEXT NOT NULL,
    person_id INTEGER NOT NULL,
    favorite INTEGER NOT NULL DEFAULT 0,
    not_interested INTEGER NOT NULL DEFAULT 0,
    updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
    PRIMARY KEY (company, person_id)
  );
`);
{
  const cols = db.prepare('PRAGMA table_info(companies)').all().map(c => c.name);
  const old = ['favorite', 'not_interested'].filter(c => cols.includes(c));
  if (old.length) {
    const flagged = db.prepare(`SELECT name, ${old.join(', ')} FROM companies WHERE ${old.map(c => `${c} = 1`).join(' OR ')}`).all();
    const everyone = db.prepare('SELECT id FROM people').all().map(p => p.id);
    const trackers = db.prepare('SELECT DISTINCT person_id FROM jobs WHERE company = ?');
    const insert = db.prepare('INSERT OR REPLACE INTO company_flags (company, person_id, favorite, not_interested) VALUES (?, ?, ?, ?)');
    for (const row of flagged) {
      const owners = trackers.all(row.name).map(r => r.person_id);
      for (const personId of owners.length ? owners : everyone) insert.run(row.name, personId, row.favorite ?? 0, row.not_interested ?? 0);
    }
    for (const col of old) db.exec(`ALTER TABLE companies DROP COLUMN ${col}`);
  }
  // The two flags contradict each other (see setCompanyFlags), but rows
  // written before that rule — or by the global-flag migration above — could
  // carry both. "Not interested" is the deliberate one (it hides jobs), so it
  // wins and the stale favorite is dropped. Idempotent.
  db.prepare('UPDATE company_flags SET favorite = 0 WHERE favorite = 1 AND not_interested = 1').run();
}

// Migration: how many applications a company lets one candidate have open at once (NULL = no limit
// known). The limit is the company's; other_applications, the open ones JobTracker doesn't track,
// is each person's. See docs/decisions/application-limits.md.
if (!db.prepare('PRAGMA table_info(companies)').all().some(c => c.name === 'max_open_applications')) {
  db.exec('ALTER TABLE companies ADD COLUMN max_open_applications INTEGER');
}
if (!db.prepare('PRAGMA table_info(company_flags)').all().some(c => c.name === 'other_applications')) {
  db.exec('ALTER TABLE company_flags ADD COLUMN other_applications INTEGER NOT NULL DEFAULT 0');
}

// Migration: interviews and contacts. A job can have several interviews
// (interviews: type, when, the candidate's Markdown notes), each attended by
// contacts (contacts: the recruiters, hiring managers and interviewers the
// candidate meets, kept once and reused; interview_attendees links them) and
// carrying its own Q&A (interview_questions: the questions the candidate
// plans to ask, in display order, with the answer they got; source records
// whether a question was typed, proposed by Claude, or copied from the
// company's list).
db.exec(`
  CREATE TABLE IF NOT EXISTS contacts (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL,
    title TEXT NOT NULL DEFAULT '',
    company TEXT NOT NULL DEFAULT '',
    email TEXT NOT NULL DEFAULT '',
    phone TEXT NOT NULL DEFAULT '',
    linkedin TEXT NOT NULL DEFAULT '',
    note TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
    updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
  );
  CREATE INDEX IF NOT EXISTS idx_contacts_company ON contacts(company);
  CREATE TABLE IF NOT EXISTS interviews (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    job_id INTEGER NOT NULL,
    type TEXT NOT NULL DEFAULT '',
    scheduled_at TEXT NOT NULL DEFAULT '',
    notes TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
    updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
  );
  CREATE INDEX IF NOT EXISTS idx_interviews_job ON interviews(job_id);
  CREATE TABLE IF NOT EXISTS interview_attendees (
    interview_id INTEGER NOT NULL,
    contact_id INTEGER NOT NULL,
    PRIMARY KEY (interview_id, contact_id)
  );
  CREATE TABLE IF NOT EXISTS interview_questions (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    interview_id INTEGER NOT NULL,
    question TEXT NOT NULL,
    answer TEXT NOT NULL DEFAULT '',
    source TEXT NOT NULL DEFAULT 'user',
    position INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
    updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
  );
  CREATE INDEX IF NOT EXISTS idx_interview_questions_interview ON interview_questions(interview_id, position);
`);

// Migration: one interview can cover several jobs (two openings on the same
// team discussed in one call). interview_jobs links them; interviews.job_id
// stays as the interview's first/primary job (and the one the interview is
// reached through when a caller only knows one). Existing rows are linked
// to their job_id.
db.exec(`
  CREATE TABLE IF NOT EXISTS interview_jobs (
    interview_id INTEGER NOT NULL,
    job_id INTEGER NOT NULL,
    PRIMARY KEY (interview_id, job_id)
  );
  CREATE INDEX IF NOT EXISTS idx_interview_jobs_job ON interview_jobs(job_id);
  INSERT OR IGNORE INTO interview_jobs (interview_id, job_id) SELECT id, job_id FROM interviews;
`);

// Migration: a contact can have a photo (a headshot, often a screenshot of
// their LinkedIn picture). Kept in its own table so contact lists don't
// carry the image bytes; contacts expose photo_updated_at instead, which the
// UI uses to show and cache-bust /api/contacts/:id/photo.
db.exec(`
  CREATE TABLE IF NOT EXISTS contact_photos (
    contact_id INTEGER PRIMARY KEY,
    mime TEXT NOT NULL,
    data BLOB NOT NULL,
    updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
  );
`);

// proposed_salary is stored as whole dollars or NULL. Accepts a number or a
// numeric string (with $ and commas); anything else is an error, and an empty
// value clears it.
export function normalizeProposedSalary(value) {
  if (value == null || value === '') return null;
  const n = typeof value === 'number' ? value : Number(String(value).replace(/[$,\s]/g, ''));
  if (!Number.isFinite(n) || n < 0) {
    throw new Error(`Invalid proposed_salary "${value}" — expected a non-negative dollar amount (or null to clear)`);
  }
  return Math.round(n);
}

// Migration: status_changed_at — when the job last changed status, so a stale
// "Applied" can be spotted. Rows that predate it are backfilled with their
// last update (or creation, for jobs still "new").
{
  const cols = db.prepare('PRAGMA table_info(jobs)').all().map(c => c.name);
  if (!cols.includes('status_changed_at')) {
    db.exec("ALTER TABLE jobs ADD COLUMN status_changed_at TEXT NOT NULL DEFAULT ''");
    db.exec("UPDATE jobs SET status_changed_at = CASE WHEN status = 'new' THEN created_at ELSE updated_at END");
  }
}

// Migration: the second set of statuses and rejection reasons. Free-text
// "Other" reasons that a new status or preset now covers are moved onto it,
// and the retired "Not Interested in Location" becomes "Location / Commute".
// Text that said more than its new preset is kept in the candidate's note.
// Runs once (tracked in settings); updated_at and status_changed_at are left
// alone so the rows keep their history.
{
  const done = db.prepare("SELECT 1 FROM settings WHERE key = 'migration.status_options_v2'").get();
  if (!done) {
    const jobBoard = { reason: 'Not a Job Posting' };
    const moves = {
      'rejected': { status: 'Rejected' },
      'job was filled': { status: 'No Longer Available' },
      'this is a job board. not an individual job.': jobBoard,
      'this is a job board, not an individual job.': jobBoard,
      'this is a job search board. not an individual job.': jobBoard,
      'link is to a jobs board not an individual job.': jobBoard,
      'posting too vague. link is to a job board, not a specific job.': jobBoard,
      'contract position. require ft w/ benefits.': { reason: 'Not Full-Time / Contract' },
      'appears to be a contract position.': { reason: 'Not Full-Time / Contract' },
      'too much travel': { reason: 'Too Much Travel' },
      'too much travel.': { reason: 'Too Much Travel' },
      'too long a commute': { reason: 'Location / Commute' },
      'not interested in location': { reason: 'Location / Commute' },
      'not available in tn.': { reason: 'Location Restricted', keepNote: true },
      'must be in pacific or mountain timezone.': { reason: 'Location Restricted', keepNote: true },
      'already applied for similar job.': { reason: 'Already Applied / Cooldown', keepNote: true },
      "recently interviewed. can't apply again for 6 months.": { reason: 'Already Applied / Cooldown', keepNote: true },
      'requires strong python.': { reason: 'Not Qualified', skills: 'Python' },
      'stack is misaligned': { reason: 'Not Qualified', keepNote: true }
    };
    const rows = db.prepare("SELECT id, rejection_reason, missing_skills, user_note FROM jobs WHERE status = 'Not Moving Forward' AND rejection_reason != ''").all();
    const update = db.prepare('UPDATE jobs SET status = ?, rejection_reason = ?, missing_skills = ?, user_note = ? WHERE id = ?');
    db.exec('BEGIN');
    try {
      for (const row of rows) {
        const move = moves[row.rejection_reason.trim().toLowerCase()];
        if (!move) continue;
        const status = move.status ?? 'Not Moving Forward';
        const reason = move.status ? '' : move.reason;
        const skills = reason === 'Not Qualified' ? normalizeSkills([row.missing_skills, move.skills].filter(Boolean).join(',')) : '';
        const note = move.keepNote
          ? [row.user_note, row.rejection_reason.trim()].filter(Boolean).join('\n')
          : row.user_note;
        update.run(status, reason, skills, note, row.id);
      }
      db.prepare("INSERT INTO settings (key, value) VALUES ('migration.status_options_v2', ?)").run(new Date().toISOString());
      db.exec('COMMIT');
    } catch (err) {
      db.exec('ROLLBACK');
      throw err;
    }
  }
}

// Migration: "Not Interested" moved from a "Not Moving Forward" reason to a
// status of its own. Runs once (tracked in settings); updated_at and
// status_changed_at are left alone so the rows keep their history.
{
  const done = db.prepare("SELECT 1 FROM settings WHERE key = 'migration.not_interested_status'").get();
  if (!done) {
    db.exec('BEGIN');
    try {
      db.prepare("UPDATE jobs SET status = 'Not Interested', rejection_reason = '', missing_skills = '' WHERE status = 'Not Moving Forward' AND lower(trim(rejection_reason)) = 'not interested'").run();
      db.prepare("INSERT INTO settings (key, value) VALUES ('migration.not_interested_status', ?)").run(new Date().toISOString());
      db.exec('COMMIT');
    } catch (err) {
      db.exec('ROLLBACK');
      throw err;
    }
  }
}

// Migration: when the job's posting was last known to be open, and what the last check found
// (core/availability.ts). Rows that predate it were last seen open when they were added.
{
  const cols = db.prepare('PRAGMA table_info(jobs)').all().map(c => c.name);
  if (!cols.includes('availability_checked_at')) {
    db.exec("ALTER TABLE jobs ADD COLUMN availability_checked_at TEXT NOT NULL DEFAULT ''");
    db.exec('UPDATE jobs SET availability_checked_at = created_at');
  }
  if (!cols.includes('availability_note')) {
    db.exec("ALTER TABLE jobs ADD COLUMN availability_note TEXT NOT NULL DEFAULT ''");
  }
}

function touch(fields) {
  return { ...fields, updated_at: new Date().toISOString() };
}

export function listPeople() {
  return db.prepare(`
    SELECT people.*, (SELECT COUNT(*) FROM jobs WHERE jobs.person_id = people.id) AS job_count
    FROM people ORDER BY name COLLATE NOCASE
  `).all();
}

export function getPerson(id) {
  return db.prepare('SELECT * FROM people WHERE id = ?').get(id) ?? null;
}

export function findPersonByName(name) {
  return db.prepare('SELECT * FROM people WHERE name = ? COLLATE NOCASE').get(String(name ?? '').trim()) ?? null;
}

// The person to use when a caller doesn't name one — only unambiguous when
// exactly one person exists.
export function onlyPerson() {
  const rows = db.prepare('SELECT * FROM people ORDER BY id LIMIT 2').all();
  return rows.length === 1 ? rows[0] : null;
}

// Migration: per-person automated job search. The structured search configuration (the
// old person skills' inputs; search_instructions stays as Special instructions), the
// schedule, and the run limits. All additive with defaults.
export const SEARCH_TEXT_FIELDS = [
  'search_profile', 'search_requirements', 'search_roles', 'search_industries',
  'search_avoid', 'search_categories', 'search_report_extras', 'cover_letter_instructions'
];
{
  const cols = db.prepare('PRAGMA table_info(people)').all().map(c => c.name);
  const add = (name, def) => { if (!cols.includes(name)) db.exec(`ALTER TABLE people ADD COLUMN ${name} ${def}`); };
  for (const f of SEARCH_TEXT_FIELDS) add(f, "TEXT NOT NULL DEFAULT ''");
  // Location, pay, job type and benefits as JSON (shared/search-criteria.ts); '' = not answered.
  add('search_criteria', "TEXT NOT NULL DEFAULT ''");
  add('search_enabled', 'INTEGER NOT NULL DEFAULT 0');
  add('search_schedule', "TEXT NOT NULL DEFAULT ''");
  add('search_use_windows_task', 'INTEGER NOT NULL DEFAULT 0');
  add('search_max_jobs', 'INTEGER NOT NULL DEFAULT 10');
  add('search_max_minutes', 'INTEGER NOT NULL DEFAULT 30');
  // The person's standard answers file for job application forms (core/application.ts).
  // Empty = Job_Application_Standard_Answers.md next to their resume.
  add('answers_path', "TEXT NOT NULL DEFAULT ''");
  // How many queued applications Claude keeps open at once (core/queue.ts).
  add('apply_max_open', 'INTEGER NOT NULL DEFAULT 3');
}

// Migration: the "Companies to check" search field gave way to favorite companies, which every
// search run checks first. Companies it named are added to the tracker if they're missing and
// become the person's favorites (unless marked not interested). A line that says anything more
// than names moves to Special instructions, so nothing is lost. The
// original text stays in this migration's settings row. Runs once; the column stays, blank.
{
  const KEY = 'migration.companies_to_check';
  const done = () => db.prepare('SELECT 1 FROM settings WHERE key = ?').get(KEY);
  if (!done()) {
    db.exec('BEGIN IMMEDIATE');
    try {
      // Another process may have migrated while this one waited for the lock.
      if (!done()) {
        const hasColumn = db.prepare('PRAGMA table_info(people)').all().some(c => c.name === 'search_companies');
        const people = hasColumn ? db.prepare("SELECT id, search_companies, search_instructions FROM people WHERE trim(search_companies) != ''").all() : [];
        const known = new Map<string, string>(db.prepare('SELECT company AS name FROM jobs UNION SELECT name FROM companies').all().map(r => [r.name.trim().toLowerCase(), r.name]));
        const addCompanyRow = db.prepare('INSERT OR IGNORE INTO companies (name) VALUES (?)');
        // An existing row is already a favorite or not interested; both stay as they are.
        const addFavorite = db.prepare('INSERT OR IGNORE INTO company_flags (company, person_id, favorite) VALUES (?, ?, 1)');
        for (const p of people) {
          const { names, rest } = splitCompaniesToCheck(p.search_companies, known);
          for (const name of names) {
            addCompanyRow.run(name);
            addFavorite.run(name, p.id);
            known.set(name.toLowerCase(), name); // one spelling for the next person too
          }
          const moved = rest.length ? `Notes on companies (moved from the old "Companies to check" setting):\n${rest.map(l => `- ${l}`).join('\n')}` : '';
          db.prepare("UPDATE people SET search_companies = '', search_instructions = ? WHERE id = ?").run([p.search_instructions, moved].filter(Boolean).join('\n\n'), p.id);
        }
        db.prepare('INSERT INTO settings (key, value) VALUES (?, ?)').run(KEY, JSON.stringify(people.map(p => ({ person_id: p.id, text: p.search_companies }))));
      }
      db.exec('COMMIT');
    } catch (err) {
      db.exec('ROLLBACK');
      throw err;
    }
  }
}

// The companies a "Companies to check" text names, and the lines that say more than that.
// `known` maps lower-cased names to their tracked spelling. An untracked name counts when it
// reads as one: a few capitalized words, no sentence.
export function splitCompaniesToCheck(text, known: Map<string, string>) {
  const names = new Map<string, string>();
  const rest: string[] = [];
  const NOT_A_NAME = /\b(?:check|also|any|all|other|others|etc|see|look|try|prefer|avoid|focus|company|companies|employers?|startups?|remote|careers?|jobs?|local|large|small|similar|none|every|top)\b|^n\/a$/i;
  const nameOf = (value): string | null => {
    const v = value.trim().replace(/^and\s+/i, '').replace(/[\s:–—-]+$/, '');
    const tracked = known.get(v.toLowerCase()) ?? known.get(v.replace(/\.$/, '').toLowerCase());
    if (tracked) return tracked;
    const words = v.split(/\s+/);
    if (!v || v.length > 50 || words.length > 5 || NOT_A_NAME.test(v) || /[:;,()!?"]/.test(v)) return null;
    if (!/[A-Z]/.test(v) || !words.every(w => /[A-Z0-9&]/.test(w) || /^(?:of|the|for|de)$/.test(w))) return null;
    return /(?:Inc|Co|Corp|Ltd)\.$/.test(v) ? v : v.replace(/\.$/, '');
  };
  const add = (n) => { if (n && !names.has(n.toLowerCase())) names.set(n.toLowerCase(), n); };
  // "Acme, Inc." is one name, not two.
  const items = (value) => value.replace(/,\s+(?=(?:Inc|LLC|Ltd|Corp|Co)\b)/gi, ' ').split(/[,;]/).filter(p => p.trim());
  for (const raw of String(text || '').split(/\r?\n/)) {
    const line = raw.trim().replace(/^(?:[-*•]|\d+[.)])\s+/, '').trim();
    if (!line) continue;
    const whole = known.get(line.toLowerCase());
    if (whole) { add(whole); continue; }
    // Read the names without Markdown and links; a line that has them is kept as well.
    const plain = line.replace(/\[([^\]]*)\]\([^)]*\)/g, '$1').replace(/https?:\/\/\S+/g, '').replace(/\*\*|__|`/g, '').trim();
    const parts = items(plain);
    const found = parts.map(nameOf);
    if (found.length && found.every(Boolean) && !plain.endsWith(':')) {
      found.forEach(add);
      if (/https?:\/\//.test(line)) rest.push(line);
      continue;
    }
    rest.push(line);
    const colon = plain.indexOf(':');
    const after = colon < 0 ? [] : items(plain.slice(colon + 1)).map(nameOf);
    const lead = plain.split(/:|\(|\s[-–—]\s/)[0]!;
    if (known.has(lead.trim().toLowerCase())) add(nameOf(lead)); // "Acme: remote roles only"
    else if (after.length && after.every(Boolean)) after.forEach(add); // "Airlines: Delta, Southwest"
    else if (lead !== plain && !plain.endsWith(':')) add(nameOf(lead)); // "Acme (remote only)"
    else if (found.length > 1 && found[0]) found.forEach(add); // "Delta, Southwest, any other airline"
  }
  return { names: [...names.values()], rest };
}

// Migration: automated job search runs, one row per run. The running row's heartbeat is
// the cross-process lock: one run per person at a time (core/search/runs.ts).
db.exec(`
  CREATE TABLE IF NOT EXISTS search_runs (
    id INTEGER PRIMARY KEY,
    person_id INTEGER NOT NULL REFERENCES people(id),
    triggered_by TEXT NOT NULL,
    provider TEXT NOT NULL,
    model TEXT NOT NULL DEFAULT '',
    status TEXT NOT NULL,
    started_at TEXT NOT NULL,
    finished_at TEXT,
    heartbeat_at TEXT,
    pid INTEGER,
    jobs_added INTEGER NOT NULL DEFAULT 0,
    jobs_skipped INTEGER NOT NULL DEFAULT 0,
    report TEXT NOT NULL DEFAULT '',
    error TEXT NOT NULL DEFAULT '',
    transcript_path TEXT NOT NULL DEFAULT ''
  );
  CREATE INDEX IF NOT EXISTS idx_search_runs_person ON search_runs(person_id, started_at);
`);
// Migration: the one company a run searched; '' = a full search.
if (!db.prepare('PRAGMA table_info(search_runs)').all().some(c => c.name === 'company')) {
  db.exec("ALTER TABLE search_runs ADD COLUMN company TEXT NOT NULL DEFAULT ''");
}

// Migration: the application queue, one row per job waiting to be applied to (core/queue.ts).
db.exec(`
  CREATE TABLE IF NOT EXISTS application_queue (
    job_id INTEGER PRIMARY KEY,
    person_id INTEGER NOT NULL,
    position INTEGER NOT NULL,
    status TEXT NOT NULL DEFAULT 'queued',
    note TEXT NOT NULL DEFAULT '',
    updated_at TEXT NOT NULL
  );
`);

// Migration: the salary entered on a filled-in form, kept until the application is submitted.
if (!db.prepare('PRAGMA table_info(application_queue)').all().some(c => c.name === 'proposed_salary')) {
  db.exec('ALTER TABLE application_queue ADD COLUMN proposed_salary INTEGER');
}

// Migration: email monitoring (core/job-emails.ts). email_accounts are the mailboxes read for a
// person; cursor is how far each has been read, and passwords and tokens are in secrets.json.
// job_emails is the history of what employers wrote. job_id is NULL until the person says which
// job it is; review is none, pending, verified or dismissed; status_before and status_after are
// what the email changed on its job, so a wrong one can be taken back.
db.exec(`
  CREATE TABLE IF NOT EXISTS email_accounts (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    person_id INTEGER NOT NULL,
    provider TEXT NOT NULL,
    address TEXT NOT NULL,
    cursor TEXT NOT NULL DEFAULT '',
    last_checked_at TEXT NOT NULL DEFAULT '',
    last_error TEXT NOT NULL DEFAULT '',
    needs_sign_in INTEGER NOT NULL DEFAULT 0,
    UNIQUE(person_id, provider, address)
  );
  CREATE TABLE IF NOT EXISTS job_emails (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    person_id INTEGER NOT NULL,
    account_id INTEGER NOT NULL,
    job_id INTEGER,
    message_id TEXT NOT NULL,
    thread_id TEXT NOT NULL DEFAULT '',
    from_name TEXT NOT NULL DEFAULT '',
    from_address TEXT NOT NULL DEFAULT '',
    to_address TEXT NOT NULL DEFAULT '',
    subject TEXT NOT NULL DEFAULT '',
    received_at TEXT NOT NULL,
    link TEXT NOT NULL DEFAULT '',
    body TEXT NOT NULL DEFAULT '',
    kind TEXT NOT NULL,
    reason TEXT NOT NULL DEFAULT '',
    sorted_by TEXT NOT NULL DEFAULT '',
    review TEXT NOT NULL DEFAULT 'none',
    verified_at TEXT NOT NULL DEFAULT '',
    status_before TEXT NOT NULL DEFAULT '',
    status_after TEXT NOT NULL DEFAULT '',
    UNIQUE(person_id, message_id)
  );
  CREATE INDEX IF NOT EXISTS idx_job_emails_job ON job_emails(job_id, received_at);
`);

// Migration: job_status_history — every status a job has had, for the Analytics page. Triggers write
// it, so no way of changing a job can miss it. Jobs that predate it get what can be worked out: an
// employer's confirmation email dates the application; otherwise the day is a guess (estimated = 1),
// the day its documents were written or else its last status change.
if (!db.prepare("SELECT 1 FROM settings WHERE key = 'migration.status_history'").get()) {
  db.exec('BEGIN IMMEDIATE');
  try {
    // Another process may have done it while this one waited.
    if (!db.prepare("SELECT 1 FROM settings WHERE key = 'migration.status_history'").get()) {
      db.exec(`
        CREATE TABLE IF NOT EXISTS job_status_history (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          job_id INTEGER NOT NULL,
          status TEXT NOT NULL,
          changed_at TEXT NOT NULL,
          estimated INTEGER NOT NULL DEFAULT 0
        );
        CREATE INDEX IF NOT EXISTS idx_job_status_history_job ON job_status_history(job_id, changed_at);
        CREATE TRIGGER IF NOT EXISTS job_status_added AFTER INSERT ON jobs BEGIN
          INSERT INTO job_status_history (job_id, status, changed_at) VALUES (NEW.id, NEW.status, strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
        END;
        CREATE TRIGGER IF NOT EXISTS job_status_changed AFTER UPDATE OF status ON jobs WHEN OLD.status != NEW.status BEGIN
          INSERT INTO job_status_history (job_id, status, changed_at) VALUES (NEW.id, NEW.status, strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
        END;
        CREATE TRIGGER IF NOT EXISTS job_status_removed AFTER DELETE ON jobs BEGIN
          DELETE FROM job_status_history WHERE job_id = OLD.id;
        END;
      `);
      const add = db.prepare('INSERT INTO job_status_history (job_id, status, changed_at, estimated) VALUES (?, ?, ?, ?)');
      const time = (v) => { const d = new Date(v || NaN); return Number.isNaN(d.getTime()) ? null : d.toISOString(); };
      const rows = db.prepare(`
        SELECT id, status, created_at, status_changed_at,
          (SELECT MIN(received_at) FROM job_emails e WHERE e.job_id = jobs.id AND e.kind = 'received' AND e.review != 'dismissed') AS confirmed_at,
          (SELECT MIN(created_at) FROM job_documents d WHERE d.job_id = jobs.id) AS documents_at,
          (SELECT MIN(CASE WHEN i.scheduled_at != '' THEN i.scheduled_at ELSE i.created_at END)
            FROM interviews i JOIN interview_jobs l ON l.interview_id = i.id WHERE l.job_id = jobs.id) AS interview_at
        FROM jobs`).all();
      const APPLIED = ['Applied', 'No Response', 'Interviewing', 'Offer', 'Accepted', 'Declined Offer', 'Rejected', 'Withdrew'];
      for (const row of rows) {
        const last = time(row.status_changed_at) ?? time(row.created_at) ?? new Date().toISOString();
        const upTo = (t) => (t && t < last ? t : last);
        const confirmed = time(row.confirmed_at);
        const open = ['new', 'Interested'].includes(row.status);
        if (row.status !== 'Applied' && !open && (confirmed || row.interview_at || APPLIED.includes(row.status))) {
          const applied = upTo(confirmed ?? time(row.documents_at));
          add.run(row.id, 'Applied', applied, confirmed ? 0 : 1);
          if (row.interview_at) {
            const interview = upTo(time(row.interview_at));
            add.run(row.id, 'Interviewing', interview > applied ? interview : applied, 1);
          }
        }
        add.run(row.id, row.status, last, 0);
      }
      db.prepare("INSERT INTO settings (key, value) VALUES ('migration.status_history', ?)").run(new Date().toISOString());
    }
    db.exec('COMMIT');
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
}

// Migration: "Not Moving Forward" became part of "Not Interested". Not once but whenever such jobs
// exist: an older copy of the app or its MCP server can still write to this file. The rename keeps
// every reason, note and date, and the rows the status trigger adds for it are taken out again.
{
  const isOld = "status = 'Not Moving Forward'";
  const count = (where) => db.prepare(`SELECT COUNT(*) AS n FROM jobs WHERE ${where}`).get().n;
  if (count(isOld)) {
    try {
      backupDatabase(DB_PATH, path.join(DATA_DIR, 'backups'));
    } catch (err) {
      // The change below is all or nothing, so a full disk needn't keep the app from starting.
      console.error(`[db] no backup before merging statuses: ${err.message}`);
    }
    db.exec('BEGIN IMMEDIATE');
    try {
      const [total, old, passed] = [count('1'), count(isOld), count("status = 'Not Interested'")];
      const lastRow = db.prepare('SELECT COALESCE(MAX(id), 0) AS id FROM job_status_history').get().id;
      const rows = db.prepare(`SELECT id, rejection_reason FROM jobs WHERE ${isOld}`).all();
      const rename = db.prepare("UPDATE jobs SET status = 'Not Interested', rejection_reason = ? WHERE id = ?");
      for (const row of rows) rename.run(joinReasons(row.rejection_reason), row.id);
      db.prepare('DELETE FROM job_status_history WHERE id > ?').run(lastRow);
      db.exec(`UPDATE job_status_history SET status = 'Not Interested' WHERE ${isOld};
        UPDATE job_emails SET status_before = 'Not Interested' WHERE status_before = 'Not Moving Forward';
        UPDATE job_emails SET status_after = 'Not Interested' WHERE status_after = 'Not Moving Forward';`);
      if (count('1') !== total || count(isOld) || count("status = 'Not Interested'") !== old + passed) {
        throw new Error('Merging "Not Moving Forward" into "Not Interested" did not add up, so nothing was changed.');
      }
      db.exec('COMMIT');
    } catch (err) {
      db.exec('ROLLBACK');
      throw err;
    }
  }
}

export function addPerson(name) {
  name = String(name ?? '').trim();
  if (!name) throw new Error('Person name is required');
  if (findPersonByName(name)) throw new Error(`A person named "${name}" already exists`);
  const info = db.prepare('INSERT INTO people (name) VALUES (?)').run(name);
  return getPerson(info.lastInsertRowid);
}

const PERSON_FIELDS = ['name', 'preferred_name', 'resume_path', 'documents_dir', 'answers_path', 'email', 'search_instructions', ...SEARCH_TEXT_FIELDS, 'search_criteria', 'search_schedule'];
// Settings stored as integers: on/off flags, and limits with a floor of 1.
const PERSON_FLAGS = ['search_enabled', 'search_use_windows_task'];
const PERSON_LIMITS = { search_max_jobs: [1, 100], search_max_minutes: [1, 240], apply_max_open: [1, 10] };

function personValue(k, v) {
  if (PERSON_FLAGS.includes(k)) return v === true || v === 1 || v === '1' || v === 'true' ? 1 : 0;
  if (PERSON_LIMITS[k]) {
    const n = Math.round(Number(v));
    if (!Number.isFinite(n)) throw new Error(`${k} must be a number`);
    return Math.min(PERSON_LIMITS[k][1], Math.max(PERSON_LIMITS[k][0], n));
  }
  if (k === 'search_criteria') return serializeCriteria(v);
  if (k === 'search_schedule' && typeof v === 'object' && v) return JSON.stringify(v);
  return String(v ?? '').trim();
}

export function updatePerson(id, fields) {
  const person = getPerson(id);
  if (!person) return null;
  if (fields.name !== undefined) {
    const name = String(fields.name).trim();
    if (!name) throw new Error('Person name cannot be empty');
    const existing = findPersonByName(name);
    if (existing && existing.id !== person.id) throw new Error(`A person named "${name}" already exists`);
  }
  const updates = Object.entries(fields)
    .filter(([k, v]) => v !== undefined && (PERSON_FIELDS.includes(k) || PERSON_FLAGS.includes(k) || k in PERSON_LIMITS))
    .map(([k, v]) => [k, personValue(k, v)]);
  if (!updates.length) return person;
  const sql = `UPDATE people SET ${updates.map(([k]) => `${k} = ?`).join(', ')}, updated_at = ? WHERE id = ?`;
  db.prepare(sql).run(...updates.map(([, v]) => v), new Date().toISOString(), person.id);
  return getPerson(person.id);
}

/** Why this person can't be removed now, or null. */
export function removalBlocker(person) {
  if (!db.prepare('SELECT 1 FROM people WHERE id != ? LIMIT 1').get(person.id)) {
    return `${person.name} is the only person here. Add another person first.`;
  }
  // The run would go on writing to a person who is gone.
  if (db.prepare("SELECT 1 FROM search_runs WHERE person_id = ? AND status = 'running' LIMIT 1").get(person.id)) {
    return `A job search for ${person.name} is running. Stop it in Searches, or wait until it finishes.`;
  }
  return null;
}

/** Removes a person with everything that is only theirs, all or nothing. Files on disk stay, as they do for a deleted job. */
export function deletePerson(id) {
  db.exec('BEGIN IMMEDIATE');
  try {
    const person = getPerson(id);
    const blocker = person && removalBlocker(person);
    if (blocker) throw new Error(blocker);
    if (person) {
      for (const job of db.prepare('SELECT id FROM jobs WHERE person_id = ?').all(person.id)) deleteJob({ id: job.id });
      for (const table of ['application_queue', 'company_flags', 'search_runs', 'job_emails', 'email_accounts']) {
        db.prepare(`DELETE FROM ${table} WHERE person_id = ?`).run(person.id);
      }
      // Last: search_runs refers to it.
      db.prepare('DELETE FROM people WHERE id = ?').run(person.id);
    }
    db.exec('COMMIT');
    return Boolean(person);
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
}

export function listJobDocuments(jobId) {
  return db.prepare('SELECT * FROM job_documents WHERE job_id = ? ORDER BY kind').all(jobId);
}

export function getJobDocument(jobId, kind) {
  return db.prepare('SELECT * FROM job_documents WHERE job_id = ? AND kind = ?').get(jobId, kind) ?? null;
}

// Comma-joined kinds of a job's documents, like listJobs' doc_kinds column.
export function jobDocKinds(jobId) {
  return db.prepare('SELECT GROUP_CONCAT(kind) AS kinds FROM job_documents WHERE job_id = ?').get(jobId).kinds ?? '';
}

export function upsertJobDocument(jobId, kind, relPath) {
  db.prepare(`
    INSERT INTO job_documents (job_id, kind, path) VALUES (?, ?, ?)
    ON CONFLICT(job_id, kind) DO UPDATE SET path = excluded.path, updated_at = ?
  `).run(jobId, kind, relPath, new Date().toISOString());
  return getJobDocument(jobId, kind);
}

export function deleteJobDocuments(jobId, kind) {
  if (kind) db.prepare('DELETE FROM job_documents WHERE job_id = ? AND kind = ?').run(jobId, kind);
  else db.prepare('DELETE FROM job_documents WHERE job_id = ?').run(jobId);
}

export function listJobs({ personId, status, company, level, q, since, until, limit, offset, excludeNotInterestedCompanies }: any = {}) {
  const where: any[] = [];
  const params: any[] = [];
  // Flags are per person, so each job is judged against its own owner's flags.
  if (excludeNotInterestedCompanies) {
    where.push('NOT EXISTS (SELECT 1 FROM company_flags f WHERE f.company = jobs.company AND f.person_id = jobs.person_id AND f.not_interested = 1)');
  }
  if (personId != null) { where.push('person_id = ?'); params.push(personId); }
  // status accepts one value or an array (any-of match).
  const statuses = [...new Set((Array.isArray(status) ? status : [status]).filter(Boolean).map(canonicalStatus))];
  if (statuses.length) { where.push(`status IN (${statuses.map(() => '?').join(', ')})`); params.push(...statuses); }
  if (company) { where.push('company LIKE ?'); params.push(`%${company}%`); }
  if (level) { where.push('level = ?'); params.push(level); }
  if (since) { where.push('date_found >= ?'); params.push(since); }
  if (until) { where.push('date_found <= ?'); params.push(until); }
  if (q) {
    where.push('(title LIKE ? OR company LIKE ? OR category LIKE ? OR fit LIKE ? OR note LIKE ? OR user_note LIKE ? OR salary LIKE ? OR rejection_reason LIKE ? OR missing_skills LIKE ? OR application_notes LIKE ? OR referred_by LIKE ? OR summary LIKE ? OR expectations LIKE ? OR work_mode LIKE ? OR travel LIKE ?)');
    const like = `%${q}%`;
    params.push(...Array(15).fill(like));
  }
  // doc_kinds: comma-joined kinds of generated documents ("resume,cover_letter")
  // so callers know what exists without a second query. person_name saves a
  // lookup when listing across people.
  // interview_count lets the UI offer the Interviews page on a job that has
  // moved past Interviewing but still has its interview records.
  // email_kind and email_review: what the employer's latest telling email says and whether it
  // has been verified (core/job-emails.ts). emails_to_verify also counts those behind a later one.
  const telling = (col) => `(SELECT ${col} FROM job_emails e WHERE e.job_id = jobs.id AND e.review != 'dismissed' AND e.kind != 'sent' ORDER BY e.kind = 'other', e.received_at DESC, e.id DESC LIMIT 1)`;
  let sql = `SELECT jobs.*,
    ${telling('e.kind')} AS email_kind,
    ${telling('e.review')} AS email_review,
    (SELECT COUNT(*) FROM job_emails e WHERE e.job_id = jobs.id AND e.review != 'dismissed') AS email_count,
    (SELECT COUNT(*) FROM job_emails e WHERE e.job_id = jobs.id AND e.review = 'pending') AS emails_to_verify,
    (SELECT GROUP_CONCAT(kind) FROM job_documents d WHERE d.job_id = jobs.id) AS doc_kinds,
    (SELECT COUNT(*) FROM interview_jobs i WHERE i.job_id = jobs.id) AS interview_count,
    (SELECT name FROM people WHERE people.id = jobs.person_id) AS person_name
    FROM jobs`;
  if (where.length) sql += ' WHERE ' + where.join(' AND ');
  // Newest first; the owner's favorite companies win ties within a date.
  sql += ' ORDER BY date_found DESC, EXISTS (SELECT 1 FROM company_flags f WHERE f.company = jobs.company AND f.person_id = jobs.person_id AND f.favorite = 1) DESC, company ASC, id ASC';
  // SQLite needs a LIMIT before an OFFSET; -1 means no limit.
  if (limit || offset) { sql += ' LIMIT ?'; params.push(limit || -1); }
  if (offset) { sql += ' OFFSET ?'; params.push(offset); }
  return db.prepare(sql).all(...params);
}

export function getJob({ id, url, personId }: any) {
  if (id != null) return db.prepare('SELECT * FROM jobs WHERE id = ?').get(id) ?? null;
  if (url && personId != null) return db.prepare('SELECT * FROM jobs WHERE url = ? AND person_id = ?').get(url, personId) ?? null;
  if (url) {
    // URL uniqueness is per-person, so a bare URL lookup can be ambiguous.
    const rows = db.prepare('SELECT * FROM jobs WHERE url = ? ORDER BY id LIMIT 2').all(url);
    if (rows.length > 1) throw new Error('Multiple people track this posting URL — identify the job by id or specify the person');
    return rows[0] ?? null;
  }
  return null;
}

// The job's stable feedback token, minting one on first use. Digest emails
// embed it in /respond/<token> links so the candidate can report back.
export function ensureFeedbackToken(jobId) {
  const job = db.prepare('SELECT id, feedback_token FROM jobs WHERE id = ?').get(jobId);
  if (!job) throw new Error(`No job with id ${jobId}`);
  if (job.feedback_token) return job.feedback_token;
  const token = randomBytes(16).toString('base64url');
  db.prepare('UPDATE jobs SET feedback_token = ? WHERE id = ?').run(token, jobId);
  return token;
}

export function getJobByFeedbackToken(token) {
  if (!token) return null;
  return db.prepare('SELECT * FROM jobs WHERE feedback_token = ?').get(String(token)) ?? null;
}

export function isUrlTracked(url) {
  return Boolean(db.prepare('SELECT 1 FROM jobs WHERE url = ? LIMIT 1').get(url));
}

// Folds a job title or company name to a comparison key, so "Sr. Engineer – Platform"
// and "sr engineer platform" match: lower-case, punctuation runs become one space.
function matchKey(text) {
  return String(text ?? '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
}

// Adds jobs, skipping any whose URL that person already tracks (so a daily run
// can safely re-send an old suggestion without clobbering its status/note).
// Each job may carry its own person_id; defaultPersonId covers the rest.
// With skipPreviouslyRejected, a job is also skipped when the person already has
// the same title at the same company marked "Not Interested" — job boards
// repost the same role under new URLs, and a search run shouldn't resurface it.
// With skipAtLimit, a job still to be applied for is skipped when the person already has as many
// open applications at its company as the company allows.
export function addJobs(jobs, defaultPersonId, { skipPreviouslyRejected = false, skipAtLimit = false }: any = {}) {
  const limitedKeys = new Map(); // personId -> company key -> the company at its limit
  const limitedFor = (personId) => {
    if (!limitedKeys.has(personId)) limitedKeys.set(personId, new Map(companiesAtLimit(personId).map(c => [matchKey(c.name), c])));
    return limitedKeys.get(personId);
  };
  const rejectedKeys = new Map(); // personId -> Set of "company|title" keys
  const rejectedFor = (personId) => {
    if (!rejectedKeys.has(personId)) {
      const rows = db.prepare(`SELECT company, title FROM jobs WHERE person_id = ? AND status = 'Not Interested'`).all(personId);
      rejectedKeys.set(personId, new Set(rows.map(r => `${matchKey(r.company)}|${matchKey(r.title)}`)));
    }
    return rejectedKeys.get(personId);
  };
  const insert = db.prepare(`
    INSERT INTO jobs (person_id, date_found, title, company, url, category, salary, salary_min, salary_max, salary_confidence, fit, status, note, level, rejection_reason, missing_skills, proposed_salary, application_notes, referred_by, via_recruiter, summary, expectations, work_mode, travel, posting_skills, availability_checked_at, status_changed_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
    ON CONFLICT(person_id, url) DO NOTHING
  `);
  const results: any = { added: 0, skipped: 0, skippedRejected: [], skippedAtLimit: [], jobs: [] };
  for (const job of jobs) {
    const personId = job.person_id ?? defaultPersonId;
    if (personId == null || !getPerson(personId)) {
      throw new Error(`Unknown person id "${personId}" — every job needs a valid person`);
    }
    if (skipPreviouslyRejected && rejectedFor(personId).has(`${matchKey(job.company)}|${matchKey(job.title)}`)) {
      results.skippedRejected.push({ title: job.title, company: job.company, url: job.url });
      continue;
    }
    const asked = canonicalStatus(job.status);
    const limited = skipAtLimit && ['new', 'Interested'].includes(asked || 'new') && limitedFor(personId).get(matchKey(job.company));
    if (limited && !getJob({ url: job.url, personId })) {
      results.skippedAtLimit.push({ title: job.title, company: job.company, url: job.url, open_applications: limited.open_applications, max_open_applications: limited.max_open_applications });
      continue;
    }
    const { status, reasons } = passedOn(STATUSES.includes(asked) ? asked : 'new', job.rejection_reason);
    const level = job.level ? normalizeLevel(job.level) : classifyLevel(job.title);
    // An explicitly supplied range wins; otherwise parse it from the salary string.
    const range = job.salary_min != null || job.salary_max != null
      ? { min: job.salary_min ?? null, max: job.salary_max ?? null }
      : parseSalary(job.salary);
    const referredBy = String(job.referred_by ?? '').trim();
    const info = insert.run(
      personId,
      job.date_found || new Date().toISOString().slice(0, 10),
      job.title,
      job.company,
      job.url,
      job.category || '',
      job.salary || '',
      range.min,
      range.max,
      job.salary_confidence || 'ok',
      job.fit || '',
      status,
      job.note || '',
      level,
      reasons.join('\n'),
      reasons.includes('Not Qualified') ? normalizeSkills(job.missing_skills) : '',
      normalizeProposedSalary(job.proposed_salary),
      job.application_notes || '',
      referredBy,
      job.via_recruiter ? 1 : 0,
      String(job.summary ?? '').trim(),
      normalizeQuestions(job.expectations),
      normalizeWorkMode(job.work_mode),
      String(job.travel ?? '').trim(),
      normalizePostingSkills(job.posting_skills, listMissingSkills()),
      // Whoever adds a job has just seen its posting, unless they say it was found earlier.
      !job.date_found || job.date_found >= new Date().toLocaleDateString('en-CA') ? new Date().toISOString() : ''
    );
    if (info.changes > 0) {
      results.added++;
      if (referredBy) addCompanyReferrals(job.company, [referredBy]);
      // The board the posting came from goes on the company's job-board list.
      const board = jobBoardFromPostingUrl(job.url, job.company);
      if (board) addCompanyJobBoards(job.company, [board]);
      results.jobs.push(getJob({ id: info.lastInsertRowid }));
    } else {
      results.skipped++;
    }
  }
  return results;
}

const EDITABLE_FIELDS = ['person_id', 'date_found', 'title', 'company', 'url', 'category', 'salary', 'salary_min', 'salary_max', 'salary_confidence', 'fit', 'status', 'note', 'user_note', 'level', 'rejection_reason', 'missing_skills', 'proposed_salary', 'application_notes', 'referred_by', 'via_recruiter', 'summary', 'expectations', 'work_mode', 'travel', 'posting_skills'];

// The subset of job fields a non-admin user may change on their own jobs.
// The application details and the referral belong to the candidate — they're
// the one applying, and the one who knows who referred them.
export const USER_EDITABLE_JOB_FIELDS = ['status', 'rejection_reason', 'missing_skills', 'user_note', 'proposed_salary', 'application_notes', 'referred_by', 'via_recruiter'];

export function updateJob({ id, url, personId }: any, fields) {
  const job = getJob({ id, url, personId });
  if (!job) return null;
  if (fields.status) fields = { ...fields, status: canonicalStatus(fields.status) };
  if (fields.status && !STATUSES.includes(fields.status)) {
    throw new Error(`Invalid status "${fields.status}". Valid statuses: ${STATUSES.join(', ')}`);
  }
  if (fields.person_id != null && !getPerson(fields.person_id)) {
    throw new Error(`Unknown person id "${fields.person_id}"`);
  }
  // Keep the parsed range in sync: an explicit min/max wins; otherwise a new
  // salary string is re-parsed (clearing the range if nothing parses).
  if ('salary' in fields && fields.salary_min === undefined && fields.salary_max === undefined) {
    const { min, max } = parseSalary(fields.salary);
    fields = { ...fields, salary_min: min, salary_max: max };
  }
  if (fields.level) fields = { ...fields, level: normalizeLevel(fields.level) };
  // Reasons only go with "Not Interested": any other status clears them, and the missing skills
  // go when "Not Qualified" isn't one of the reasons.
  const { status, reasons } = passedOn(fields.status || job.status, 'rejection_reason' in fields ? fields.rejection_reason : job.rejection_reason);
  if (fields.status || status !== job.status) fields = { ...fields, status };
  fields = { ...fields, rejection_reason: reasons.join('\n') };
  if (!reasons.includes('Not Qualified')) fields = { ...fields, missing_skills: '' };
  else if ('missing_skills' in fields) fields = { ...fields, missing_skills: normalizeSkills(fields.missing_skills) };
  if (fields.status && fields.status !== job.status) {
    fields = { ...fields, status_changed_at: new Date().toISOString() };
    // Reopening a closed job says that it is open after all, so it isn't checked again right away.
    if (job.status === 'No Longer Available') fields = { ...fields, availability_checked_at: fields.status_changed_at, availability_note: '' };
  }
  if (fields.url && fields.url !== job.url) fields = { ...fields, availability_checked_at: '', availability_note: '' };
  // Application details are deliberately kept across status changes (see the
  // migration comment); only their shape is normalized here.
  if ('proposed_salary' in fields) {
    fields = { ...fields, proposed_salary: normalizeProposedSalary(fields.proposed_salary) };
  }
  if ('application_notes' in fields) {
    fields = { ...fields, application_notes: String(fields.application_notes ?? '') };
  }
  if ('referred_by' in fields) {
    fields = { ...fields, referred_by: String(fields.referred_by ?? '').trim() };
  }
  if ('via_recruiter' in fields) {
    fields = { ...fields, via_recruiter: fields.via_recruiter ? 1 : 0 };
  }
  if ('expectations' in fields) fields = { ...fields, expectations: normalizeQuestions(fields.expectations) };
  if ('posting_skills' in fields) fields = { ...fields, posting_skills: normalizePostingSkills(fields.posting_skills, listMissingSkills()) };
  if ('work_mode' in fields) fields = { ...fields, work_mode: normalizeWorkMode(fields.work_mode) };
  const updates = Object.entries(touch(fields)).filter(([k]) => EDITABLE_FIELDS.includes(k) || ['updated_at', 'status_changed_at', 'availability_checked_at', 'availability_note'].includes(k));
  if (!updates.length) return job;
  const sql = `UPDATE jobs SET ${updates.map(([k]) => `${k} = ?`).join(', ')} WHERE id = ?`;
  db.prepare(sql).run(...updates.map(([, v]) => v), job.id);
  const updated: any = getJob({ id: job.id });
  // A referral name is remembered on the job's company so it can be offered
  // for the company's other jobs. Clearing referred_by leaves the list alone —
  // the person still referred the candidate once.
  if (updated.referred_by && ('referred_by' in fields || 'company' in fields)) {
    addCompanyReferrals(updated.company, [updated.referred_by]);
  }
  return updated;
}

/**
 * Records what a look at the job's posting found. An unclear one keeps the time of the last clear
 * one, so the next start checks again.
 */
export function recordAvailability(jobId: number, { status, note = '' }: { status: 'open' | 'closed' | 'unknown'; note?: string }) {
  if (status === 'closed') updateJob({ id: jobId }, { status: 'No Longer Available' });
  if (status !== 'unknown') db.prepare('UPDATE jobs SET availability_checked_at = ? WHERE id = ?').run(new Date().toISOString(), jobId);
  db.prepare('UPDATE jobs SET availability_note = ? WHERE id = ?').run(status === 'open' ? '' : note, jobId);
}

// Every distinct skill ever recorded as missing (optionally for one person),
// comma-parsed and deduped case-insensitively, for the UI's suggestion list.
export function listMissingSkills({ personId }: any = {}) {
  const rows = personId != null
    ? db.prepare("SELECT missing_skills FROM jobs WHERE missing_skills != '' AND person_id = ?").all(personId)
    : db.prepare("SELECT missing_skills FROM jobs WHERE missing_skills != ''").all();
  return parseSkills(rows.map(r => r.missing_skills).join(','))
    .sort((a, b) => a.localeCompare(b, undefined, { sensitivity: 'base' }));
}

export function deleteJob({ id, url, personId }: any) {
  const job = getJob({ id, url, personId });
  if (!job) return false;
  db.prepare('DELETE FROM jobs WHERE id = ?').run(job.id);
  // Document rows go with the job; the files themselves are left on disk.
  db.prepare('DELETE FROM job_documents WHERE job_id = ?').run(job.id);
  db.prepare('DELETE FROM application_queue WHERE job_id = ?').run(job.id);
  db.prepare('DELETE FROM job_emails WHERE job_id = ?').run(job.id);
  // Interviews are unlinked; one that covered no other job goes with it.
  for (const { interview_id } of db.prepare('SELECT interview_id FROM interview_jobs WHERE job_id = ?').all(job.id)) {
    unlinkInterviewJob(interview_id, job.id, { deleteWhenEmpty: true });
  }
  return true;
}

// ---- Contacts ----
//
// People the candidate meets along the way — recruiters, hiring managers,
// interviewers — kept once and reused as the attendees of interviews.
// Contacts are shared (like companies), linked to a company by its name.

export const CONTACT_FIELDS = ['name', 'title', 'company', 'email', 'phone', 'linkedin', 'note'];

function contactFields(fields) {
  const out: any = {};
  for (const key of CONTACT_FIELDS) {
    if (key in fields) out[key] = String(fields[key] ?? '').trim();
  }
  return out;
}

// interview_count: how many interviews the contact has attended, so the
// contacts page can show who the candidate has actually met.
// photo_updated_at: when the contact's photo was set, or null without one.
const CONTACT_PHOTO_COLUMN = '(SELECT updated_at FROM contact_photos p WHERE p.contact_id = contacts.id) AS photo_updated_at';
const CONTACT_SELECT = `SELECT contacts.*,
  (SELECT COUNT(*) FROM interview_attendees a WHERE a.contact_id = contacts.id) AS interview_count,
  ${CONTACT_PHOTO_COLUMN}
  FROM contacts`;

// Photos arrive as data: URLs (the UI downscales them first). The decoded
// image is capped well above what a downscaled headshot needs.
const PHOTO_TYPES = ['image/jpeg', 'image/png', 'image/webp', 'image/gif'];
const PHOTO_MAX_BYTES = 5 * 1024 * 1024;

function parsePhoto(value) {
  const m = /^data:([\w/+.-]+);base64,([A-Za-z0-9+/=\s]+)$/.exec(String(value));
  if (!m) throw new Error('photo must be a base64 data: URL of an image');
  const mime = m[1].toLowerCase();
  if (!PHOTO_TYPES.includes(mime)) throw new Error(`Unsupported photo type "${mime}" — use JPEG, PNG, WebP or GIF`);
  const data = Buffer.from(m[2], 'base64');
  if (!data.length) throw new Error('photo is empty');
  if (data.length > PHOTO_MAX_BYTES) throw new Error('photo is too large (max 5 MB)');
  return { mime, data };
}

// photo: a data: URL sets it; null or '' removes it; absent leaves it alone.
// Validated before the contact row is written so a bad photo saves nothing.
function setContactPhoto(id, photo) {
  if (photo) {
    const { mime, data } = parsePhoto(photo);
    db.prepare('INSERT OR REPLACE INTO contact_photos (contact_id, mime, data, updated_at) VALUES (?, ?, ?, ?)')
      .run(id, mime, data, new Date().toISOString());
  } else {
    db.prepare('DELETE FROM contact_photos WHERE contact_id = ?').run(id);
  }
}

export function getContactPhoto(id) {
  return db.prepare('SELECT mime, data, updated_at FROM contact_photos WHERE contact_id = ?').get(id) ?? null;
}

export function listContacts({ company, q }: any = {}) {
  const where: any[] = [];
  const params: any[] = [];
  if (company) { where.push('company = ? COLLATE NOCASE'); params.push(company); }
  if (q) {
    where.push('(name LIKE ? OR title LIKE ? OR company LIKE ? OR email LIKE ? OR note LIKE ?)');
    const like = `%${q}%`;
    params.push(like, like, like, like, like);
  }
  return db.prepare(`${CONTACT_SELECT}${where.length ? ' WHERE ' + where.join(' AND ') : ''} ORDER BY name COLLATE NOCASE, id`).all(...params);
}

export function getContact(id) {
  return db.prepare(`${CONTACT_SELECT} WHERE id = ?`).get(id) ?? null;
}

// A contact by name (case-insensitive), preferring one at the given company;
// used to reuse an existing contact when an attendee is named.
export function findContact(name, company) {
  name = String(name ?? '').trim();
  if (!name) return null;
  const rows = db.prepare('SELECT * FROM contacts WHERE name = ? COLLATE NOCASE ORDER BY id').all(name);
  if (company) {
    const same = rows.find(r => r.company.toLowerCase() === String(company).trim().toLowerCase());
    if (same) return getContact(same.id);
  }
  return rows.length ? getContact(rows[0].id) : null;
}

export function addContact(fields) {
  const values = { title: '', company: '', email: '', phone: '', linkedin: '', note: '', ...contactFields(fields) };
  if (!values.name) throw new Error('Contact name is required');
  const dupe = db.prepare('SELECT id FROM contacts WHERE name = ? COLLATE NOCASE AND company = ? COLLATE NOCASE').get(values.name, values.company);
  if (dupe) throw new Error(`A contact named "${values.name}"${values.company ? ` at ${values.company}` : ''} already exists`);
  if (fields.photo) parsePhoto(fields.photo);
  const info = db.prepare('INSERT INTO contacts (name, title, company, email, phone, linkedin, note) VALUES (?, ?, ?, ?, ?, ?, ?)')
    .run(values.name, values.title, values.company, values.email, values.phone, values.linkedin, values.note);
  if (fields.photo) setContactPhoto(info.lastInsertRowid, fields.photo);
  return getContact(info.lastInsertRowid);
}

export function updateContact(id, fields) {
  const contact = getContact(id);
  if (!contact) return null;
  const values = contactFields(fields);
  if ('name' in values && !values.name) throw new Error('Contact name cannot be empty');
  if (fields.photo) parsePhoto(fields.photo);
  const updates = Object.entries(values);
  if (updates.length) {
    db.prepare(`UPDATE contacts SET ${updates.map(([k]) => `${k} = ?`).join(', ')}, updated_at = ? WHERE id = ?`)
      .run(...updates.map(([, v]) => v), new Date().toISOString(), id);
  }
  if ('photo' in fields) setContactPhoto(id, fields.photo);
  return getContact(id);
}

export function deleteContact(id) {
  if (!getContact(id)) return false;
  db.prepare('DELETE FROM interview_attendees WHERE contact_id = ?').run(id);
  db.prepare('DELETE FROM contact_photos WHERE contact_id = ?').run(id);
  db.prepare('DELETE FROM contacts WHERE id = ?').run(id);
  return true;
}

// ---- Interviews ----
//
// A job can have several interviews (recruiter screen, technical, hiring
// manager, ...). Each has a type, when it is scheduled, the contacts
// attending it, the candidate's free-form (Markdown) notes, and its own Q&A:
// the questions the candidate plans to ask, with the answers they got.

export const INTERVIEW_TYPES = ['Recruiter', 'Hiring Manager', 'Technical', 'System Design', 'Behavioral', 'Panel', 'Executive', 'Team Fit', 'Final', 'Other'];

// Where a question came from: typed by the candidate, proposed by Claude, or
// copied from the company's own interview-questions list.
export const QUESTION_SOURCES = ['user', 'claude', 'company'];

// Canonicalize a type against the presets (case-insensitive); other values
// are kept as given so a custom type ("Bar raiser") works too.
function normalizeInterviewType(type) {
  const raw = String(type ?? '').trim();
  return INTERVIEW_TYPES.find(t => t.toLowerCase() === raw.toLowerCase()) ?? raw;
}

// scheduled_at is free-form ISO-ish text from the UI's datetime picker
// ("2026-09-22T14:00") or a date; anything is accepted but trimmed.
function normalizeScheduledAt(value) {
  return String(value ?? '').trim();
}

// The jobs an interview covers (full job rows plus doc_kinds, the primary one
// first, then by title — the Interviews page shows each job's details and
// links its documents), its attendees,
// and its Q&A.
function interviewRow(row) {
  if (!row) return null;
  return {
    ...row,
    jobs: db.prepare(`
      SELECT j.*, (SELECT GROUP_CONCAT(kind) FROM job_documents d WHERE d.job_id = j.id) AS doc_kinds
      FROM interview_jobs ij JOIN jobs j ON j.id = ij.job_id
      WHERE ij.interview_id = ? ORDER BY (j.id = ?) DESC, j.title COLLATE NOCASE`).all(row.id, row.job_id),
    attendees: db.prepare(`SELECT contacts.*, ${CONTACT_PHOTO_COLUMN} FROM interview_attendees a JOIN contacts ON contacts.id = a.contact_id WHERE a.interview_id = ? ORDER BY contacts.name COLLATE NOCASE`).all(row.id),
    questions: listInterviewQuestions(row.id)
  };
}

// Unscheduled interviews sort last; scheduled ones in time order.
const INTERVIEW_ORDER = "ORDER BY CASE WHEN scheduled_at = '' THEN 1 ELSE 0 END, scheduled_at, id";

// Every interview linked to the job (as its primary job or as an extra one).
export function listInterviews(jobId) {
  return db.prepare(`SELECT * FROM interviews WHERE id IN (SELECT interview_id FROM interview_jobs WHERE job_id = ?) ${INTERVIEW_ORDER}`).all(jobId).map(interviewRow);
}

export function getInterview(id) {
  return interviewRow(db.prepare('SELECT * FROM interviews WHERE id = ?').get(id));
}

// Creates an interview for a job, optionally covering more jobs (job_ids).
export function addInterview(jobId, { type, scheduled_at, notes, job_ids }: any = {}) {
  if (!getJob({ id: jobId })) throw new Error(`No job with id ${jobId}`);
  const info = db.prepare('INSERT INTO interviews (job_id, type, scheduled_at, notes) VALUES (?, ?, ?, ?)')
    .run(jobId, normalizeInterviewType(type), normalizeScheduledAt(scheduled_at), String(notes ?? ''));
  db.prepare('INSERT INTO interview_jobs (interview_id, job_id) VALUES (?, ?)').run(info.lastInsertRowid, jobId);
  for (const extra of job_ids || []) linkInterviewJob(info.lastInsertRowid, Number(extra));
  return getInterview(info.lastInsertRowid);
}

// Links another job to an interview. The jobs must belong to the same person
// (an interview is one candidate's conversation). Already linked is a no-op.
export function linkInterviewJob(interviewId, jobId) {
  const interview = db.prepare('SELECT * FROM interviews WHERE id = ?').get(interviewId);
  if (!interview) throw new Error(`No interview with id ${interviewId}`);
  const job = getJob({ id: jobId });
  if (!job) throw new Error(`No job with id ${jobId}`);
  const owner = getJob({ id: interview.job_id });
  if (owner && owner.person_id !== job.person_id) throw new Error('An interview can only cover jobs of the same person');
  db.prepare('INSERT OR IGNORE INTO interview_jobs (interview_id, job_id) VALUES (?, ?)').run(interviewId, jobId);
  return getInterview(interviewId);
}

// Unlinks a job from an interview. The interview's last job cannot be
// removed (delete the interview instead) unless deleteWhenEmpty is set,
// which job deletion uses. When the primary job is removed, another linked
// job becomes primary.
export function unlinkInterviewJob(interviewId, jobId, { deleteWhenEmpty = false }: any = {}) {
  const interview = db.prepare('SELECT * FROM interviews WHERE id = ?').get(interviewId);
  if (!interview) throw new Error(`No interview with id ${interviewId}`);
  const others = db.prepare('SELECT job_id FROM interview_jobs WHERE interview_id = ? AND job_id != ?').all(interviewId, jobId).map(r => r.job_id);
  if (!others.length) {
    if (deleteWhenEmpty) { deleteInterview(interviewId); return null; }
    throw new Error('An interview must cover at least one job — delete the interview instead');
  }
  db.prepare('DELETE FROM interview_jobs WHERE interview_id = ? AND job_id = ?').run(interviewId, jobId);
  if (interview.job_id === jobId) db.prepare('UPDATE interviews SET job_id = ? WHERE id = ?').run(others[0], interviewId);
  return getInterview(interviewId);
}

export function updateInterview(id, fields) {
  const interview = getInterview(id);
  if (!interview) return null;
  const updates: any[] = [];
  if ('type' in fields) updates.push(['type', normalizeInterviewType(fields.type)]);
  if ('scheduled_at' in fields) updates.push(['scheduled_at', normalizeScheduledAt(fields.scheduled_at)]);
  if ('notes' in fields) updates.push(['notes', String(fields.notes ?? '')]);
  if (updates.length) {
    db.prepare(`UPDATE interviews SET ${updates.map(([k]) => `${k} = ?`).join(', ')}, updated_at = ? WHERE id = ?`)
      .run(...updates.map(([, v]) => v), new Date().toISOString(), id);
  }
  return getInterview(id);
}

export function deleteInterview(id) {
  if (!db.prepare('SELECT 1 FROM interviews WHERE id = ?').get(id)) return false;
  db.prepare('DELETE FROM interview_questions WHERE interview_id = ?').run(id);
  db.prepare('DELETE FROM interview_attendees WHERE interview_id = ?').run(id);
  db.prepare('DELETE FROM interview_jobs WHERE interview_id = ?').run(id);
  db.prepare('DELETE FROM interviews WHERE id = ?').run(id);
  return true;
}

// Attendees: existing contacts by id. Adding one already there is a no-op.
export function addInterviewAttendee(interviewId, contactId) {
  if (!db.prepare('SELECT 1 FROM interviews WHERE id = ?').get(interviewId)) throw new Error(`No interview with id ${interviewId}`);
  if (!getContact(contactId)) throw new Error(`No contact with id ${contactId}`);
  db.prepare('INSERT OR IGNORE INTO interview_attendees (interview_id, contact_id) VALUES (?, ?)').run(interviewId, contactId);
  return getInterview(interviewId);
}

export function removeInterviewAttendee(interviewId, contactId) {
  db.prepare('DELETE FROM interview_attendees WHERE interview_id = ? AND contact_id = ?').run(interviewId, contactId);
  return getInterview(interviewId);
}

// ---- Interview Q&A ----

export function listInterviewQuestions(interviewId) {
  return db.prepare('SELECT * FROM interview_questions WHERE interview_id = ? ORDER BY position, id').all(interviewId);
}

export function getInterviewQuestion(id) {
  return db.prepare('SELECT * FROM interview_questions WHERE id = ?').get(id) ?? null;
}

// Appends questions to an interview's list (an array of strings or of
// { question, answer? } objects, or newline-delimited text). Blank lines and
// list markers are dropped and questions already on the list are skipped,
// case-insensitively, so re-applying a proposal never duplicates. Returns
// the rows that were added.
export function addInterviewQuestions(interviewId, questions, { source = 'user' }: any = {}) {
  if (!db.prepare('SELECT 1 FROM interviews WHERE id = ?').get(interviewId)) throw new Error(`No interview with id ${interviewId}`);
  if (!QUESTION_SOURCES.includes(source)) source = 'user';
  const items = (Array.isArray(questions) ? questions : parseQuestions(questions))
    .map(q => (typeof q === 'object' && q !== null
      ? { question: parseQuestions([q.question])[0], answer: String(q.answer ?? '') }
      : { question: parseQuestions([q])[0], answer: '' }))
    .filter(q => q.question);
  const seen = new Set(listInterviewQuestions(interviewId).map(q => q.question.toLowerCase()));
  let position = db.prepare('SELECT COALESCE(MAX(position), -1) + 1 AS next FROM interview_questions WHERE interview_id = ?').get(interviewId).next;
  const insert = db.prepare('INSERT INTO interview_questions (interview_id, question, answer, source, position) VALUES (?, ?, ?, ?, ?)');
  const added: any[] = [];
  for (const item of items) {
    const key = item.question.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    const info = insert.run(interviewId, item.question, item.answer, source, position++);
    added.push(getInterviewQuestion(info.lastInsertRowid));
  }
  return added;
}

// Edits one question's text and/or answer. An emptied question is an error
// (delete it instead); the answer may be blank.
export function updateInterviewQuestion(id, fields) {
  const row = getInterviewQuestion(id);
  if (!row) return null;
  const updates: any[] = [];
  if ('question' in fields) {
    const question = parseQuestions([fields.question])[0];
    if (!question) throw new Error('A question cannot be empty — delete it instead');
    updates.push(['question', question]);
  }
  if ('answer' in fields) updates.push(['answer', String(fields.answer ?? '')]);
  if (!updates.length) return row;
  db.prepare(`UPDATE interview_questions SET ${updates.map(([k]) => `${k} = ?`).join(', ')}, updated_at = ? WHERE id = ?`)
    .run(...updates.map(([, v]) => v), new Date().toISOString(), id);
  return getInterviewQuestion(id);
}

export function deleteInterviewQuestion(id) {
  return db.prepare('DELETE FROM interview_questions WHERE id = ?').run(id).changes > 0;
}

// Sets the display order of an interview's questions from an array of their
// ids (ids not listed keep their relative order after the listed ones).
export function reorderInterviewQuestions(interviewId, ids) {
  const current = listInterviewQuestions(interviewId);
  const known = new Set(current.map(q => q.id));
  const ordered = [...ids.filter(id => known.has(id)), ...current.map(q => q.id).filter(id => !ids.includes(id))];
  const set = db.prepare('UPDATE interview_questions SET position = ? WHERE id = ? AND interview_id = ?');
  ordered.forEach((id, i) => set.run(i, id, interviewId));
  return listInterviewQuestions(interviewId);
}

// The shape of a company with no saved row yet: every profile field blank and,
// for whichever person is asking, neither flag set.
const COMPANY_DEFAULTS = { website: '', logo_url: '', note: '', company_type: '', employee_count: '', ticker: '', gross_revenue: '', interview_questions: '', job_boards: '', referrals: '', max_open_applications: null, other_applications: 0, not_interested: 0, favorite: 0 };

// The per-person flags (favorite, not_interested); everything else on a
// company is its shared profile.
export const COMPANY_FLAGS = ['favorite', 'not_interested'];

// One person's flags by company name. Without a person there are none — a
// company then reads as neither favorite nor not-interested.
function companyFlagsFor(personId) {
  if (personId == null) return new Map();
  const rows = db.prepare('SELECT company, favorite, not_interested, other_applications FROM company_flags WHERE person_id = ?').all(personId);
  return new Map(rows.map(r => [r.company, { favorite: r.favorite, not_interested: r.not_interested, other_applications: r.other_applications }]));
}

// How many open applications a person has tracked, by company name.
function trackedApplications(personId): Map<string, number> {
  if (personId == null) return new Map();
  const rows = db.prepare(`SELECT company, COUNT(*) AS n FROM jobs WHERE person_id = ? AND status IN (${OPEN_APPLICATION_STATUSES.map(() => '?').join(', ')}) GROUP BY company`).all(personId, ...OPEN_APPLICATION_STATUSES);
  return new Map(rows.map(r => [r.company, r.n]));
}

// Adds the person's open applications at a company (tracked and not), and whether they fill its limit.
function withApplications(company, tracked = 0) {
  const open_applications = tracked + company.other_applications;
  return { ...company, open_applications, at_application_limit: company.max_open_applications != null && open_applications >= company.max_open_applications };
}

// The companies where a person can't apply for anything more until an application closes.
export function companiesAtLimit(personId): any[] {
  return personId == null ? [] : listCompanies({ personId }).filter(c => c.at_application_limit);
}

// An employer refused an application because too many are open there. Saves its limit: the one it
// states, else the one already known, else what the person has open now. When JobTracker knows of
// fewer open applications than that, the rest must be ones it doesn't track, so they are counted too.
export function recordApplicationLimit(name, personId, stated?: number | null) {
  const company = getCompany(name, { personId });
  const tracked = company.open_applications - company.other_applications;
  const max = stated ?? company.max_open_applications ?? Math.max(company.open_applications, 1);
  return upsertCompany(name, { max_open_applications: max, other_applications: Math.max(company.other_applications, max - tracked, 0) }, { personId });
}

// The companies a person starred, with the job boards saved for each: what every search run
// checks before it searches anywhere else.
export function favoriteCompanies(personId): { name: string; website: string; job_boards: string[] }[] {
  if (personId == null) return [];
  return db.prepare(`
    SELECT f.company AS name, COALESCE(c.website, '') AS website, COALESCE(c.job_boards, '') AS job_boards
    FROM company_flags f LEFT JOIN companies c ON c.name = f.company
    WHERE f.person_id = ? AND f.favorite = 1 ORDER BY f.company COLLATE NOCASE
  `).all(personId).map(r => ({ ...r, job_boards: parseJobBoards(r.job_boards) }));
}

// Every company referenced by a job (with defaults when it has no saved row)
// plus any saved companies whose jobs are gone. The favorite / not_interested
// flags are the given person's.
export function listCompanies({ personId, names }: any = {}) {
  const result = allCompanies(personId);
  if (!names?.length) return result;
  const wanted = new Set(names.map((n: string) => n.trim().toLowerCase()));
  return result.filter(c => wanted.has(c.name.toLowerCase()));
}

function allCompanies(personId) {
  const saved = db.prepare('SELECT * FROM companies').all();
  const byName = new Map(saved.map(r => [r.name, r]));
  const flags = companyFlagsFor(personId);
  const tracked = trackedApplications(personId);
  const counts = db.prepare('SELECT company, COUNT(*) AS n FROM jobs GROUP BY company').all();
  const result: any[] = [];
  for (const { company, n } of counts) {
    result.push({ name: company, ...COMPANY_DEFAULTS, ...(byName.get(company) || {}), ...(flags.get(company) || {}), job_count: n });
    byName.delete(company);
  }
  for (const row of byName.values()) result.push({ ...COMPANY_DEFAULTS, ...row, ...(flags.get(row.name) || {}), job_count: 0 });
  return result.map(c => withApplications(c, tracked.get(c.name))).sort((a, b) => a.name.localeCompare(b.name));
}

export function getCompany(name, { personId }: any = {}) {
  const row = db.prepare('SELECT * FROM companies WHERE name = ?').get(name);
  const count = db.prepare('SELECT COUNT(*) AS n FROM jobs WHERE company = ?').get(name);
  const flags = personId == null
    ? null
    : db.prepare('SELECT favorite, not_interested, other_applications FROM company_flags WHERE company = ? AND person_id = ?').get(name, personId);
  return withApplications({ name, ...COMPANY_DEFAULTS, ...(row || {}), ...(flags || {}), job_count: count.n }, trackedApplications(personId).get(name));
}

const COMPANY_FIELDS = ['website', 'logo_url', 'note', 'company_type', 'employee_count', 'ticker', 'gross_revenue', 'interview_questions', 'job_boards', 'referrals', 'max_open_applications'];

// A count someone typed or an AI sent. Blank clears it, which for a limit (min 1) means none.
function wholeNumber(value, min: number, label: string): number | null {
  if (value == null || String(value).trim() === '') return null;
  const n = Number(value);
  if (!Number.isInteger(n) || n < min || n > 1000) throw new Error(`${label} must be a whole number from ${min} to 1000, or blank`);
  return n;
}

// Canonicalize a caller-supplied value against a preset list (case-insensitive);
// values that don't match any preset are kept as given.
function normalizePreset(value, presets) {
  const canon = (s) => String(s).toLowerCase().replace(/[,\s]/g, ''); // "11 - 50" and "1000+" match "11-50" and "1,000+"
  const exact = presets.find(p => canon(p) === canon(value));
  return exact ?? String(value).trim();
}

// Saves a company's shared profile fields and, when favorite / not_interested
// are among the fields, that person's flags — which need a person to belong to.
export function upsertCompany(name, fields, { personId }: any = {}) {
  name = (name || '').trim();
  if (!name) throw new Error('Company name is required');
  const flags = Object.fromEntries(Object.entries(fields).filter(([k]) => COMPANY_FLAGS.includes(k)));
  if (Object.keys(flags).length && personId == null) {
    throw new Error('favorite and not_interested are per person — specify the person they apply to');
  }
  const other = 'other_applications' in fields ? wholeNumber(fields.other_applications, 0, 'Other open applications') ?? 0 : undefined;
  if (other !== undefined && (personId == null || !getPerson(personId))) throw new Error('other_applications is per person — specify the person it applies to');
  if ('max_open_applications' in fields) fields = { ...fields, max_open_applications: wholeNumber(fields.max_open_applications, 1, 'The application limit') };
  if ('logo_url' in fields) {
    const url = logoUrl(fields.logo_url);
    if (fields.logo_url && !url) throw new Error('Use a public HTTPS image URL for the company logo.');
    fields = { ...fields, logo_url: url };
  } else if ('website' in fields) {
    const old = db.prepare('SELECT website, logo_url FROM companies WHERE name = ?').get(name);
    if (!old?.logo_url || old.logo_url === faviconUrl(old.website)) {
      fields = { ...fields, logo_url: faviconUrl(fields.website) };
    }
  }
  if (fields.company_type) fields = { ...fields, company_type: normalizePreset(fields.company_type, COMPANY_TYPES) };
  if (fields.employee_count) fields = { ...fields, employee_count: normalizePreset(fields.employee_count, EMPLOYEE_COUNTS) };
  // referrals: a comma-delimited string or an array of names; stored tidy.
  if ('referrals' in fields) {
    const raw = Array.isArray(fields.referrals) ? fields.referrals.join(',') : fields.referrals;
    fields = { ...fields, referrals: normalizeNames(raw) };
  }
  if ('ticker' in fields) fields = { ...fields, ticker: normalizeTicker(fields.ticker) };
  if ('gross_revenue' in fields) fields = { ...fields, gross_revenue: String(fields.gross_revenue ?? '').trim() };
  // interview_questions: an array or newline-delimited text; stored one per line.
  if ('interview_questions' in fields) fields = { ...fields, interview_questions: normalizeQuestions(fields.interview_questions) };
  // job_boards: an array or newline-delimited text; stored one URL per line.
  if ('job_boards' in fields) fields = { ...fields, job_boards: normalizeJobBoards(fields.job_boards) };
  const updates = Object.entries(fields).filter(([k]) => COMPANY_FIELDS.includes(k));
  if (!db.prepare('SELECT 1 FROM companies WHERE name = ?').get(name)) {
    db.prepare('INSERT INTO companies (name) VALUES (?)').run(name);
  }
  if (updates.length) {
    const sql = `UPDATE companies SET ${updates.map(([k]) => `${k} = ?`).join(', ')}, updated_at = ? WHERE name = ?`;
    db.prepare(sql).run(...updates.map(([, v]) => v), new Date().toISOString(), name);
  }
  if (Object.keys(flags).length) setCompanyFlags(name, personId, flags);
  if (other !== undefined) {
    db.prepare('INSERT INTO company_flags (company, person_id, other_applications) VALUES (?, ?, ?) ON CONFLICT(company, person_id) DO UPDATE SET other_applications = excluded.other_applications, updated_at = ?')
      .run(name, personId, other, new Date().toISOString());
    dropEmptyFlags(name, personId);
  }
  return getCompany(name, { personId });
}

function dropEmptyFlags(name, personId) {
  db.prepare('DELETE FROM company_flags WHERE company = ? AND person_id = ? AND favorite = 0 AND not_interested = 0 AND other_applications = 0').run(name, personId);
}

// Sets one person's favorite / not_interested flags on a company (either or
// both; booleans or 0/1). The two contradict each other — a company cannot be
// both a favorite and off the table for the same person — so setting one
// clears the other, and asking for both at once is an error. A row with
// nothing set is removed, so the table only holds what someone chose.
export function setCompanyFlags(name, personId, flags) {
  name = (name || '').trim();
  if (!name) throw new Error('Company name is required');
  if (personId == null || !getPerson(personId)) throw new Error(`Unknown person id "${personId}"`);
  const updates = Object.entries(flags).filter(([k]) => COMPANY_FLAGS.includes(k)).map(([k, v]) => [k, v ? 1 : 0]);
  const on = new Set(updates.filter(([, v]) => v).map(([k]) => k));
  if (on.has('favorite') && on.has('not_interested')) {
    throw new Error('A company cannot be both a favorite and not interested for the same person — set one or the other');
  }
  // Turning one flag on turns the other off.
  if (on.has('favorite') && !updates.some(([k]) => k === 'not_interested')) updates.push(['not_interested', 0]);
  if (on.has('not_interested') && !updates.some(([k]) => k === 'favorite')) updates.push(['favorite', 0]);
  if (updates.length) {
    if (!db.prepare('SELECT 1 FROM companies WHERE name = ?').get(name)) {
      db.prepare('INSERT INTO companies (name) VALUES (?)').run(name);
    }
    db.prepare('INSERT OR IGNORE INTO company_flags (company, person_id) VALUES (?, ?)').run(name, personId);
    db.prepare(`UPDATE company_flags SET ${updates.map(([k]) => `${k} = ?`).join(', ')}, updated_at = ? WHERE company = ? AND person_id = ?`)
      .run(...updates.map(([, v]) => v), new Date().toISOString(), name, personId);
    dropEmptyFlags(name, personId);
  }
  return getCompany(name, { personId });
}

// Adds names to a company's referrals list (deduped case-insensitively;
// existing entries keep their casing). Called automatically whenever a job's
// referred_by is set, and by update_company's add_referrals.
export function addCompanyReferrals(name, names) {
  const current = getCompany(name).referrals;
  const merged = normalizeNames([current, ...(names || [])].join(','));
  return merged === current ? getCompany(name) : upsertCompany(name, { referrals: merged });
}

// Appends interview questions to a company's list (deduped case-insensitively,
// existing order kept). Used by research, which adds to the list rather than
// replacing questions a person wrote themselves.
export function addCompanyInterviewQuestions(name, questions) {
  const current = getCompany(name).interview_questions;
  const merged = normalizeQuestions([...parseQuestions(current), ...parseQuestions(questions)]);
  return merged === current ? getCompany(name) : upsertCompany(name, { interview_questions: merged });
}

// Appends job boards to a company's list (deduped, existing order kept;
// individual postings are dropped — see parseJobBoards). Used by research,
// job-search runs, and addJobs.
export function addCompanyJobBoards(name, urls) {
  const current = getCompany(name).job_boards;
  const merged = normalizeJobBoards([...parseJobBoards(current), ...parseJobBoards(urls)]);
  return merged === current ? getCompany(name) : upsertCompany(name, { job_boards: merged });
}

// Creates a company that has no saved row and no tracked jobs yet, so it can
// be browsed and researched before any posting mentions it. Names are matched
// case-insensitively against saved rows and job companies, and the existing
// spelling is reported, since jobs join to companies by exact name.
export function addCompany(name, fields = {}, { personId }: any = {}) {
  name = (name || '').trim();
  if (!name) throw new Error('Company name is required');
  const existing = listCompanies().find(c => c.name.toLowerCase() === name.toLowerCase());
  if (existing) throw new Error(`Company "${existing.name}" already exists`);
  return upsertCompany(name, fields, { personId });
}

// ---- Users & sessions (web authentication) ----

export const ROLES = ['admin', 'user'];

export function listUsers() {
  return db.prepare(`
    SELECT users.*, (SELECT name FROM people WHERE people.id = users.person_id) AS person_name
    FROM users ORDER BY email COLLATE NOCASE
  `).all();
}

export function getUser(id) {
  return db.prepare('SELECT * FROM users WHERE id = ?').get(id) ?? null;
}

export function getUserByEmail(email) {
  return db.prepare('SELECT * FROM users WHERE email = ? COLLATE NOCASE').get(String(email ?? '').trim()) ?? null;
}

export function addUser({ email, role = 'user', person_id = null, name = '' }: any) {
  email = String(email ?? '').trim();
  if (!email.includes('@')) throw new Error('A valid email address is required');
  if (!ROLES.includes(role)) throw new Error(`Invalid role "${role}". Valid roles: ${ROLES.join(', ')}`);
  if (getUserByEmail(email)) throw new Error(`A user with email "${email}" already exists`);
  if (person_id != null && !getPerson(person_id)) throw new Error(`Unknown person id "${person_id}"`);
  const info = db.prepare('INSERT INTO users (email, role, person_id, name) VALUES (?, ?, ?, ?)')
    .run(email, role, person_id, String(name ?? ''));
  return getUser(info.lastInsertRowid);
}

export function updateUser(id, fields) {
  const user = getUser(id);
  if (!user) return null;
  if (fields.role !== undefined && !ROLES.includes(fields.role)) {
    throw new Error(`Invalid role "${fields.role}". Valid roles: ${ROLES.join(', ')}`);
  }
  if (fields.person_id !== undefined && fields.person_id != null && !getPerson(fields.person_id)) {
    throw new Error(`Unknown person id "${fields.person_id}"`);
  }
  const allowed = ['role', 'person_id', 'name', 'picture', 'last_login_at'];
  const updates = Object.entries(fields).filter(([k]) => allowed.includes(k));
  if (!updates.length) return user;
  const sql = `UPDATE users SET ${updates.map(([k]) => `${k} = ?`).join(', ')} WHERE id = ?`;
  db.prepare(sql).run(...updates.map(([, v]) => v), id);
  return getUser(id);
}

export function deleteUser(id) {
  const user = getUser(id);
  if (!user) return false;
  db.prepare('DELETE FROM sessions WHERE user_id = ?').run(id);
  db.prepare('DELETE FROM users WHERE id = ?').run(id);
  return true;
}

const SESSION_DAYS = 30;

export function createSession(userId) {
  const token = randomBytes(32).toString('base64url');
  const expires = new Date(Date.now() + SESSION_DAYS * 24 * 60 * 60 * 1000).toISOString();
  db.prepare('INSERT INTO sessions (token, user_id, expires_at) VALUES (?, ?, ?)').run(token, userId, expires);
  // Opportunistic cleanup so the table can't grow without bound.
  db.prepare("DELETE FROM sessions WHERE expires_at < strftime('%Y-%m-%dT%H:%M:%fZ', 'now')").run();
  return { token, expires_at: expires, max_age: SESSION_DAYS * 24 * 60 * 60 };
}

// The signed-in user for a session token, or null when the token is unknown
// or expired.
export function getSessionUser(token) {
  if (!token) return null;
  const row = db.prepare(`
    SELECT users.* FROM sessions JOIN users ON users.id = sessions.user_id
    WHERE sessions.token = ? AND sessions.expires_at > strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
  `).get(String(token));
  return row ?? null;
}

export function deleteSession(token) {
  if (token) db.prepare('DELETE FROM sessions WHERE token = ?').run(String(token));
}

// Whether this person tracks a job with this exact posting URL — used to
// authorize non-admin access to /api/local-file.
export function personTracksUrl(url, personId) {
  return Boolean(db.prepare('SELECT 1 FROM jobs WHERE url = ? AND person_id = ? LIMIT 1').get(url, personId));
}

export function getStats({ personId }: any = {}) {
  const where = personId != null ? ' WHERE person_id = ?' : '';
  const params = personId != null ? [personId] : [];
  const rows = db.prepare(`SELECT status, COUNT(*) AS n FROM jobs${where} GROUP BY status`).all(...params);
  const byStatus = Object.fromEntries(STATUSES.map(s => [s, 0]));
  let total = 0;
  for (const row of rows) {
    byStatus[row.status] = row.n;
    total += row.n;
  }
  const latest = db.prepare(`SELECT MAX(date_found) AS d FROM jobs${where}`).get(...params);
  const emails = db.prepare(`SELECT COUNT(*) AS n FROM job_emails WHERE review = 'pending'${personId != null ? ' AND person_id = ?' : ''}`).get(...params);
  return { total, byStatus, lastFound: latest?.d ?? null, emailsToVerify: emails.n };
}
