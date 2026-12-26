import { db, getCompany, getJob, recordAvailability } from './db.js';
import { applyUrl } from './application.js';
import { generateDocument, loadSkill } from './generate.js';
import { aiReady } from '../providers/index.js';

// Whether a job's posting is still open, checked before documents are written for it or an
// application is started. jobs.availability_checked_at says when that was last known: when the job
// was added, a search confirmed it (confirm_jobs_open), or a check here got a clear answer. It
// isn't checked again for 12 hours.
//
// A clear "closed" sets the job to No Longer Available and stops the work. When the check can't
// tell (the site blocks automated reading, no network) the work goes on, the reason is kept on the
// job, and the next start checks again.

export const RECHECK_HOURS = 12;

const SKILL = 'check-availability';
const CLOSED_STATUS = 'No Longer Available';
// Past these the person has already applied or passed on the job, so its posting no longer matters.
const OPEN_STATUSES = ['new', 'Interested'];
const HTTP_TIMEOUT_MS = 20_000;

export interface Availability {
  status: 'open' | 'closed' | 'unknown';
  note: string;
}

export class JobClosedError extends Error {
  constructor(readonly reason: string) {
    super(`This job is no longer available${reason ? `: ${reason.replace(/\.$/, '')}` : ''}. If it is still open, set its status back to Interested and try again.`);
  }
}

/** Whether the job's form is already being filled in, which a check must not interrupt. */
const formStarted = (jobId: number) =>
  Boolean(db.prepare("SELECT 1 FROM application_queue WHERE job_id = ? AND status IN ('in_progress', 'ready')").get(jobId));

export function checkDue(job, now = Date.now()): boolean {
  if (!OPEN_STATUSES.includes(job.status) || formStarted(job.id)) return false;
  const last = Date.parse(job.availability_checked_at);
  return !(now - last <= RECHECK_HOURS * 3_600_000); // also when it was never checked
}

/** The page's HTTP status and visible text; status 0 when it couldn't be reached. */
async function readPage(url: string): Promise<{ status: number; text: string }> {
  try {
    const res = await fetch(url, { headers: { 'User-Agent': 'Mozilla/5.0', Accept: 'text/html,*/*' }, signal: AbortSignal.timeout(HTTP_TIMEOUT_MS) });
    const html = (await res.text()).slice(0, 2_000_000);
    const text = html.replace(/<(script|style|template|noscript)\b[\s\S]*?<\/\1>/gi, ' ').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');
    return { status: res.status, text };
  } catch {
    return { status: 0, text: '' };
  }
}

const CLOSED_TEXT = /no longer accepting applications|(job|position|posting|role|opening)( you are looking for)? (is|has been|has) (no longer (available|open|active)|closed|filled|expired)/i;

/** What the page alone shows, for when no AI provider can read it. */
export function pageVerdict(page: { status: number; text: string }, title: string): Availability {
  if (page.status === 404 || page.status === 410) return { status: 'closed', note: `The posting's page is gone (HTTP ${page.status}).` };
  if (!page.status) return { status: 'unknown', note: "The posting's page couldn't be reached." };
  if (page.status >= 400) return { status: 'unknown', note: `The site didn't let JobTracker read the posting (HTTP ${page.status}).` };
  const closed = page.text.match(CLOSED_TEXT);
  if (closed) return { status: 'closed', note: `The posting's page says "${closed[0]}".` };
  if (page.text.toLowerCase().includes(title.trim().toLowerCase())) return { status: 'open', note: '' };
  return { status: 'unknown', note: "The posting's page doesn't show whether the job is open." };
}

/** The model's reply; one that isn't in the expected form settles nothing. */
export function parseVerdict(text: string): Availability {
  const str = (v) => (typeof v === 'string' ? v.replace(/<\/?cite\b[^>]*>/g, '').replace(/\s+/g, ' ').trim() : '');
  try {
    const parsed = JSON.parse(text.slice(text.indexOf('{'), text.lastIndexOf('}') + 1));
    if (['open', 'closed', 'unknown'].includes(parsed.status)) return { status: parsed.status, note: str(parsed.reason).slice(0, 300) };
  } catch { /* fall through */ }
  return { status: 'unknown', note: "The check didn't give a clear answer." };
}

async function askModel(job, url: string, httpStatus: number): Promise<Availability> {
  const skill = await loadSkill(SKILL);
  const website = getCompany(job.company).website;
  const text = await generateDocument({
    contextBlocks: [],
    tools: [
      { type: 'web_search_20260209', name: 'web_search', max_uses: 3 },
      { type: 'web_fetch_20260209', name: 'web_fetch', max_uses: 4 }
    ],
    model: skill.model,
    system: skill.instructions,
    instruction: [
      `Today's date: ${new Date().toISOString().slice(0, 10)}`,
      `Title: ${job.title}`,
      `Company: ${job.company}`,
      `Posting URL: ${url}`,
      website && `Company website: ${website}`,
      `A plain request for the posting URL ${httpStatus ? `returned HTTP ${httpStatus}` : 'got no answer'}.`
    ].filter(Boolean).join('\n'),
    what: 'to check whether this job is still open'
  });
  return parseVerdict(text);
}

async function look(job): Promise<Availability> {
  const url = applyUrl(job.url);
  if (!url) return { status: 'unknown', note: "The posting is a saved file, so JobTracker can't check whether it is still open." };
  const page = await readPage(url);
  if (await aiReady()) {
    try {
      return await askModel(job, url, page.status);
    } catch (err) {
      console.error(`[availability] job ${job.id}: ${err.message}`);
    }
  }
  return pageVerdict(page, job.title);
}

// One check per job at a time: writing its documents and starting its application can overlap.
const checking = new Map<number, Promise<Availability>>();

/** Checks the job's posting if that is due, and records what was found. */
export async function checkAvailability(job): Promise<Availability> {
  if (job.status === CLOSED_STATUS) return { status: 'closed', note: job.availability_note || `It is marked ${CLOSED_STATUS}` };
  if (!checkDue(job)) return { status: 'open', note: '' };
  let check = checking.get(job.id);
  if (!check) {
    check = look(job).then((found) => {
      // The check takes a while: one whose job was changed meanwhile is about something else.
      const now = getJob({ id: job.id });
      if (now && now.url === job.url && OPEN_STATUSES.includes(now.status)) recordAvailability(job.id, found);
      return found;
    }).finally(() => checking.delete(job.id));
    checking.set(job.id, check);
  }
  return check;
}

/** Throws JobClosedError when the job's posting has closed. Call before writing documents or starting an application. */
export async function ensureAvailable(job): Promise<void> {
  const { status, note } = await checkAvailability(job);
  if (status === 'closed') throw new JobClosedError(note);
}
