import { db, getJob, getPerson, updateJob } from './db.js';
import { applyUrl, applicationProfile } from './application.js';
import { loadSkill } from './generate.js';

// The application queue: the jobs a person chose to apply to in one go. The app fills it (the
// jobs list's "Start applying"); a Claude session that has both JobTracker's MCP tools and Chrome
// works through it with next_application and finish_application. It lives in the database, so a
// new session carries on where the last one stopped.
//
// queued → in_progress → ready → applied | skipped | needs_you. A ready job is filled in and waits
// in its own tab for the person to submit, while Claude fills in the next one; the person's
// apply_max_open caps how many are open like that. A needs_you job waits for the person (a
// sign-in, an unanswered question), doesn't count against the cap and never blocks the jobs after it.

export type QueueStatus = 'queued' | 'in_progress' | 'ready' | 'needs_you' | 'applied' | 'skipped';

// Jobs that can still be applied to. The rest are either applied for already or closed.
const OPEN_STATUSES = ['new', 'Interested'];
const APPLIED_STATUSES = ['Applied', 'No Response', 'Interviewing', 'Offer', 'Accepted', 'Declined Offer', 'Rejected', 'Withdrew'];

const now = () => new Date().toISOString();

function setStatus(jobId: number, status: QueueStatus, note = '') {
  db.prepare('UPDATE application_queue SET status = ?, note = ?, updated_at = ? WHERE job_id = ?').run(status, note, now(), jobId);
}

// A job whose status was changed elsewhere (marked Applied by hand, closed) leaves the queue's
// waiting part, so it is never applied to twice.
function settle(personId: number) {
  const rows = db.prepare(`
    SELECT q.job_id, j.status FROM application_queue q JOIN jobs j ON j.id = q.job_id AND j.person_id = q.person_id
    WHERE q.person_id = ? AND q.status IN ('queued', 'in_progress', 'ready', 'needs_you')
  `).all(personId);
  for (const r of rows) {
    if (OPEN_STATUSES.includes(r.status)) continue;
    if (APPLIED_STATUSES.includes(r.status)) setStatus(r.job_id, 'applied');
    else setStatus(r.job_id, 'skipped', `The job is marked ${r.status}`);
  }
}

/** One person's queue, in order. */
export function listQueue(personId: number) {
  settle(personId);
  return db.prepare(`
    SELECT q.job_id, q.status, q.note, q.updated_at, j.title, j.company, j.url
    FROM application_queue q JOIN jobs j ON j.id = q.job_id AND j.person_id = q.person_id
    WHERE q.person_id = ? ORDER BY q.position
  `).all(personId);
}

function counts(personId: number) {
  const n = { queued: 0, in_progress: 0, ready: 0, needs_you: 0, applied: 0, skipped: 0 };
  for (const r of listQueue(personId)) n[r.status as QueueStatus]++;
  return n;
}

/**
 * Adds jobs to a person's queue, ahead of any still waiting from before: these are the ones the
 * person just picked. The last run's finished rows are cleared first. A job in progress or ready
 * is left alone; one that needed the person is tried again. Jobs that
 * can't be applied to are returned with the reason.
 */
export function enqueueApplications(personId: number, jobIds: number[]) {
  settle(personId);
  const rejected: { job_id: number; reason: string }[] = [];
  db.exec('BEGIN');
  try {
    db.prepare("DELETE FROM application_queue WHERE person_id = ? AND status IN ('applied', 'skipped')").run(personId);
    const ids = [...new Set(jobIds)];
    const { first } = db.prepare('SELECT COALESCE(MIN(position), 1) AS first FROM application_queue WHERE person_id = ?').get(personId);
    for (const [i, id] of ids.entries()) {
      const job = getJob({ id });
      const reason = !job || job.person_id !== personId ? 'No such job for this person'
        : !OPEN_STATUSES.includes(job.status) ? `The job is marked ${job.status}`
        : !applyUrl(job.url) ? 'The job has no web address to apply at' : '';
      if (reason) { rejected.push({ job_id: id, reason }); continue; }
      db.prepare(`
        INSERT INTO application_queue (job_id, person_id, position, updated_at) VALUES (?, ?, ?, ?)
        ON CONFLICT(job_id) DO UPDATE SET status = 'queued', note = '', position = excluded.position, updated_at = excluded.updated_at
        WHERE application_queue.status IN ('needs_you', 'queued')
      `).run(id, personId, first - ids.length + i, now());
    }
    db.exec('COMMIT');
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
  return { queue: listQueue(personId), rejected };
}

/** Empties a person's queue. The jobs themselves are not changed. */
export function clearQueue(personId: number) {
  db.prepare('DELETE FROM application_queue WHERE person_id = ?').run(personId);
}

/**
 * The next job to apply to, with everything needed to fill in its form, or done: true. A job left
 * in progress (the session stopped) comes back first with resumed: true, since it may have been
 * submitted already. wait: true means nothing more can be started until the person submits one of
 * the `ready` jobs. jobId picks one job, such as one that needed the person; it ignores the cap.
 */
export async function nextApplication(personId: number, jobId?: number) {
  const queue = listQueue(personId);
  const row = jobId != null
    ? queue.find(r => r.job_id === jobId)
    : queue.find(r => r.status === 'in_progress') ?? queue.find(r => r.status === 'queued');
  if (jobId != null && !row) throw new Error(`Job ${jobId} is not in this person's application queue`);
  if (jobId != null && ['applied', 'skipped'].includes(row.status)) throw new Error(`Job ${jobId} is already finished in the queue (${row.status})`);
  const ready = queue.filter(r => r.status === 'ready').map(({ job_id, title, company, url }) => ({ job_id, title, company, url }));
  const max_open = getPerson(personId).apply_max_open;
  const full = jobId == null && row?.status === 'queued' && ready.length >= max_open;
  if (!row && !ready.length) return { done: true, counts: counts(personId), queue };
  const skill = await loadSkill('job-application-filler');
  if (!row || full) return { done: false, wait: true, ready, max_open, instructions: skill.instructions, counts: counts(personId) };
  const job = getJob({ id: row.job_id });
  const profile = await applicationProfile(job);
  setStatus(row.job_id, 'in_progress');
  return {
    done: false, resumed: ['in_progress', 'ready'].includes(row.status), ...profile,
    ready: ready.filter(r => r.job_id !== row.job_id), max_open, instructions: skill.instructions, counts: counts(personId)
  };
}

/**
 * Records how one queued application stands. `ready` means it is filled in and waiting for the
 * person to submit; the other results end it. `applied` also sets the job to Applied; `closed` (the
 * posting is gone) sets it to No Longer Available and shows as skipped in the queue.
 */
export function finishApplication(jobId: number, result: 'ready' | 'applied' | 'skipped' | 'closed' | 'needs_you', { note = '', proposed_salary, application_notes }: { note?: string; proposed_salary?: number; application_notes?: string } = {}) {
  const row = db.prepare('SELECT * FROM application_queue WHERE job_id = ?').get(jobId);
  if (!row) throw new Error(`Job ${jobId} is not in the application queue; use update_job to change its status`);
  if (!['applied', 'ready'].includes(result) && !note.trim()) throw new Error(`Give a note saying why the application is ${result === 'needs_you' ? 'waiting for the person' : result}`);
  const job = getJob({ id: jobId });
  if (result !== 'applied' && (row.status === 'applied' || APPLIED_STATUSES.includes(job.status))) {
    throw new Error(`Job ${jobId} is already recorded as applied`);
  }
  if (result === 'applied') {
    // A job that has moved past Applied since (Interviewing, ...) keeps its status.
    const status = APPLIED_STATUSES.includes(job.status) ? undefined : 'Applied';
    const fields = Object.entries({ status, proposed_salary, application_notes }).filter(([, v]) => v !== undefined);
    if (fields.length) updateJob({ id: jobId }, Object.fromEntries(fields));
  }
  if (result === 'closed') updateJob({ id: jobId }, { status: 'No Longer Available' });
  setStatus(jobId, result === 'closed' ? 'skipped' : result, note.trim());
  return { job_id: jobId, result, counts: counts(row.person_id) };
}

/** The one command that starts (or resumes) a person's queue in a Claude session. */
export function queueCommand(personId: number) {
  const person = getPerson(personId);
  return `Work through my JobTracker application queue in Chrome. If you have no Claude in Chrome tools, say so and stop before taking a job. Call JobTracker's next_application tool for person "${person.name}" and follow the instructions it returns, recording each result with finish_application, until it says done. You may enter my standard answers and attach the files it lists on these application forms. I'll sign in and click the final Submit myself.`;
}
