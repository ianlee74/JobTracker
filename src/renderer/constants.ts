import { apiUrl } from './desktop.js';
// Pipeline (stage) order — also the order of every status drop-down and picker.
export const STATUSES = ['new', 'Interested', 'Not Interested', 'Applied', 'No Response', 'Interviewing', 'Offer', 'Accepted', 'Declined Offer', 'Rejected', 'Withdrew', 'Not Moving Forward', 'No Longer Available', 'Duplicate'];

// Statuses that end a job's pipeline without it going anywhere.
export const CLOSED_STATUSES = ['Not Interested', 'Declined Offer', 'Rejected', 'Withdrew', 'Not Moving Forward', 'No Longer Available', 'Duplicate'];

// Statuses hidden from the job list unless picked in the status filter.
export const HIDDEN_STATUSES = ['Duplicate'];

// Statuses at or past "Applied" — the application details belong to these.
export const APPLIED_STATUSES = ['Applied', 'No Response', 'Interviewing', 'Offer', 'Accepted', 'Declined Offer', 'Rejected', 'Withdrew'];

// An "Applied" job with no status change for this long is flagged as a
// likely "No Response".
export const STALE_APPLIED_DAYS = 21;

export const REJECTION_REASONS = ['Not Qualified', 'Over Qualified', 'Low Salary', 'Missing Benefits', 'Not Full-Time / Contract', 'Not Remote', 'Location Restricted', 'Location / Commute', 'Too Much Travel', 'Not Interested in Company', 'Already Applied / Cooldown', 'Not a Job Posting', 'Other'];

// The <datalist> of free-text reasons already used, rendered once by App and
// offered on every "Other" reason box so the same idea gets the same words.
export const CUSTOM_REASONS_LIST_ID = 'custom-rejection-reasons';

// Missing skills for a "Not Qualified" rejection are stored comma-delimited;
// parse trims, drops blanks and dedupes case-insensitively (first casing wins).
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

// A company's referrals (who has referred the candidate to its jobs) are
// stored the same way, so they share the parser.
export const parseNames = parseSkills;

export const LEVELS = ['Senior', 'Staff', 'Principal', 'Lead', 'Manager', 'Senior Manager', 'Director', 'Senior Director', 'VP', 'Executive', 'Other'];

export const COMPANY_TYPES = ['Startup', 'Small Company', 'Mid-size Company', 'Enterprise', 'Agency / Consultancy', 'Non-profit', 'Government', 'Other'];

export const EMPLOYEE_COUNTS = ['1-10', '11-50', '51-200', '201-500', '501-1,000', '1,001-5,000', '5,001-10,000', '10,000+'];

// A company's interview questions are stored one per line.
export function parseQuestions(text) {
  return String(text || '').split(/\r?\n/).map(q => q.trim()).filter(Boolean);
}

// A company's job boards are stored one URL per line, like its questions.
export const parseJobBoards = parseQuestions;

// A short name for a job-board URL: the site, plus the search terms when the
// URL is a search ("linkedin.com · The Home Depot").
export function jobBoardLabel(url) {
  try {
    const u = new URL(url);
    const site = u.hostname.replace(/^www\./, '');
    const terms = u.searchParams.get('keywords') || u.searchParams.get('q') || u.searchParams.get('company');
    if (terms) return `${site} · ${terms}`;
    const path = decodeURIComponent(u.pathname).replace(/\/+$/, '');
    return path ? `${site}${path}` : site;
  } catch {
    return url;
  }
}

// Fidelity's research dashboard for a stock ticker symbol.
export function tickerHref(ticker) {
  return `https://digital.fidelity.com/prgw/digital/research/quote/dashboard/summary?symbol=${encodeURIComponent(ticker)}`;
}

// Whole-dollar amount as "$200,000".
export function formatDollars(n) {
  return '$' + Number(n).toLocaleString('en-US');
}

// Compact display of a job's parsed salary range ("$200K – $250K"), or null
// when nothing was parsed so the caller can fall back to the raw salary string.
export function formatSalaryRange({ salary_min: min, salary_max: max }: any) {
  if (min == null && max == null) return null;
  // Use the compact "K" style only when every shown endpoint stays clean in it.
  const compact = [min, max].filter(n => n != null).every(n => n >= 1000 && n % 500 === 0);
  const money = (n) => (compact ? `$${(n / 1000).toLocaleString()}K` : `$${n.toLocaleString()}`);
  if (min == null) return `Up to ${money(max)}`;
  if (max == null) return `${money(min)}+`;
  if (min === max) return money(min);
  return `${money(min)} – ${money(max)}`;
}

// Browsers block file:// links from http pages, so local postings are served
// through the server instead. A posting saved without a scheme
// ("www.acme.com/job/1") gets https://, or it would resolve as an app page.
// A colon followed by a digit is a port, not a scheme.
const HAS_SCHEME = /^[a-z][a-z0-9+.-]*:(?!\d)/i;
const HOST_LIKE = /^(localhost|[\w-]+(\.[\w-]+)+)(:\d+)?(\/|$)/i;

export function jobHref(url) {
  const u = url || '';
  if (u.startsWith('file:')) return apiUrl(`/api/local-file?url=${encodeURIComponent(u)}`);
  if (!HAS_SCHEME.test(u) && HOST_LIKE.test(u)) return `https://${u}`;
  return u;
}

// Preset interview kinds (mirrors INTERVIEW_TYPES in src/core/db.ts); a custom
// free-text type is also allowed.
export const INTERVIEW_TYPES = ['Recruiter', 'Hiring Manager', 'Technical', 'System Design', 'Behavioral', 'Panel', 'Executive', 'Team Fit', 'Final', 'Other'];

// An interview's scheduled_at ("2026-09-22T14:00" local, or a bare date) as
// "Tue, Sep 22 · 2:00 PM" / "Tue, Sep 22"; '' when unset or unparseable.
export function formatWhen(value) {
  if (!value) return '';
  const m = String(value).match(/^(\d{4})-(\d{2})-(\d{2})(?:T(\d{2}):(\d{2}))?/);
  if (!m) return String(value);
  const d = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]), Number(m[4] ?? 0), Number(m[5] ?? 0));
  if (Number.isNaN(d.getTime())) return String(value);
  const sameYear = d.getFullYear() === new Date().getFullYear();
  const day = d.toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric', ...(sameYear ? {} : { year: 'numeric' }) });
  if (!m[4]) return day;
  return `${day} · ${d.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' })}`;
}

// A job's date_found ("2026-12-14", or an ISO string starting with one) as
// "Dec 14", or "Dec 14, 2025" outside the current year. Parsed as a local date
// (like formatWhen) so there's no off-by-one from UTC. '' when empty; the input
// unchanged when it can't be parsed.
export function formatShortDate(value) {
  if (!value) return '';
  const m = String(value).match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (!m) return String(value);
  const d = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
  if (Number.isNaN(d.getTime())) return String(value);
  const sameYear = d.getFullYear() === new Date().getFullYear();
  return d.toLocaleDateString('en-US', { month: 'short', day: 'numeric', ...(sameYear ? {} : { year: 'numeric' }) });
}

// Jobs inserted less than this long ago get the "Just added" badge.
export const RECENT_JOB_HOURS = 24;

// Whether the job was inserted (created_at, a UTC ISO timestamp) less than
// RECENT_JOB_HOURS ago. A created_at in the future (clock skew) counts as
// recent; a missing or unparseable one doesn't.
export function isRecentlyAdded(job, now = Date.now()) {
  const created = Date.parse(job?.created_at ?? '');
  if (Number.isNaN(created)) return false;
  return now - created < RECENT_JOB_HOURS * 3600 * 1000;
}

// Tooltip for the "Just added" badge: "Added Dec 16, 9:05 AM" in local time.
export function addedTitle(job) {
  return 'Added ' + new Date(job.created_at).toLocaleString('en-US', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
}

// Every document kind a job can have; a job with all of them is "ready".
export const DOC_KINDS = ['resume', 'cover_letter'];

// A job's document kinds (stored comma-delimited in doc_kinds), trimmed and
// without blanks.
export function docKindsOf(job) {
  return (job?.doc_kinds || '').split(',').map(s => s.trim()).filter(Boolean);
}

// Whether the job has every kind in DOC_KINDS.
export function docsReady(job) {
  const kinds = docKindsOf(job);
  return DOC_KINDS.every(kind => kinds.includes(kind));
}

// Statuses whose list rows get the "Docs ready" badge: jobs not yet applied
// to or closed, where ready documents mean it's time to apply.
export const READY_BADGE_STATUSES = ['new', 'Interested'];

// Each status colour is a CSS variable (--status-<name> in styles.css), so it follows the theme.
const COLORED_STATUSES = [
  "new", "Interested", "Not Interested", "Applied", "No Response", "Interviewing", "Offer", "Accepted",
  "Declined Offer", "Rejected", "Withdrew", "Not Moving Forward", "No Longer Available", "Duplicate",
];
export const statusVar = (status: string) => `--status-${status.toLowerCase().replace(/ /g, "-")}`;
export const STATUS_COLORS: Record<string, string> = Object.fromEntries(
  COLORED_STATUSES.map(s => [s, `var(${statusVar(s)})`]),
);
