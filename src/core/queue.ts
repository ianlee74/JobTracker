import { db, getCompany, getJob, getPerson, recordApplicationLimit, recordAvailability, updateJob } from './db.js';
import { applyRefusal, applyUrl, limitRefusal, applicationProfile } from './application.js';
import { JobClosedError, ensureAvailable } from './availability.js';
import { loadSkill } from './generate.js';
import { parseSalary, salaryProblems } from '../shared/salary.js';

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
// waiting part, so it is never applied to twice. So does one a recruiter is now handling.
function settle(personId: number) {
  const rows = db.prepare(`
    SELECT q.job_id, q.proposed_salary, q.status AS queue_status, j.person_id, j.company, j.status, j.via_recruiter, j.proposed_salary AS job_salary FROM application_queue q JOIN jobs j ON j.id = q.job_id AND j.person_id = q.person_id
    WHERE q.person_id = ? AND q.status IN ('queued', 'in_progress', 'ready', 'needs_you')
  `).all(personId);
  for (const r of rows) {
    if (OPEN_STATUSES.includes(r.status)) {
      // A form that was started may have been submitted already, so a reached limit only ends it in
      // takeNext and finishApplication.
      const refusal = r.via_recruiter || r.queue_status === 'queued' ? applyRefusal(r) : '';
      if (refusal) setStatus(r.job_id, 'skipped', refusal);
      continue;
    }
    if (APPLIED_STATUSES.includes(r.status)) {
      setStatus(r.job_id, 'applied');
      if (r.proposed_salary != null && r.job_salary == null) updateJob({ id: r.job_id }, { proposed_salary: r.proposed_salary });
    }
    else setStatus(r.job_id, 'skipped', `The job is marked ${r.status}`);
  }
}

/** One person's queue, in order. */
export function listQueue(personId: number) {
  settle(personId);
  return db.prepare(`
    SELECT q.job_id, q.status, q.note, q.updated_at, q.proposed_salary, j.title, j.company, j.url, j.salary_min, j.salary_max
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
 *
 * Jobs picked together can arrive one by one, as their documents are written. earlierIds are the
 * ones of the same pick already added: they stay ahead of these, and finished rows are kept.
 */
export function enqueueApplications(personId: number, jobIds: number[], earlierIds: number[] = []) {
  settle(personId);
  const rejected: { job_id: number; reason: string }[] = [];
  db.exec('BEGIN');
  try {
    const finished = db.prepare("SELECT job_id FROM application_queue WHERE person_id = ? AND status IN ('applied', 'skipped')").all(personId);
    for (const { job_id } of finished) {
      if (!earlierIds.length || jobIds.includes(job_id)) db.prepare('DELETE FROM application_queue WHERE job_id = ?').run(job_id);
    }
    const waiting = db.prepare("SELECT job_id FROM application_queue WHERE person_id = ? AND status = 'queued'").all(personId).map(r => r.job_id);
    const ids = [...new Set([...earlierIds.filter(id => waiting.includes(id)), ...jobIds])];
    const { first } = db.prepare('SELECT COALESCE(MIN(position), 1) AS first FROM application_queue WHERE person_id = ?').get(personId);
    for (const [i, id] of ids.entries()) {
      const job = getJob({ id });
      const reason = !job || job.person_id !== personId ? 'No such job for this person'
        : !OPEN_STATUSES.includes(job.status) ? `The job is marked ${job.status}`
        : applyRefusal(job) ? applyRefusal(job)
        : !applyUrl(job.url) ? 'The job has no web address to apply at' : '';
      if (reason) { rejected.push({ job_id: id, reason }); continue; }
      db.prepare(`
        INSERT INTO application_queue (job_id, person_id, position, updated_at) VALUES (?, ?, ?, ?)
        ON CONFLICT(job_id) DO UPDATE SET status = 'queued', note = '', proposed_salary = NULL, position = excluded.position, updated_at = excluded.updated_at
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

/** Takes jobs off a person's queue whose applications they cancelled. The jobs themselves are not changed. */
export function cancelApplications(personId: number, jobIds: number[]) {
  for (const id of jobIds) db.prepare('DELETE FROM application_queue WHERE person_id = ? AND job_id = ?').run(personId, id);
}

/**
 * The next job to apply to, with everything needed to fill in its form, or done: true. A job left
 * in progress (the session stopped) comes back first with resumed: true, since it may have been
 * submitted already. wait: true means nothing more can be started until the person submits one of
 * the `ready` jobs. jobId picks one job, such as one that needed the person; it ignores the cap.
 *
 * A job whose posting turns out to have closed (availability.ts) is not handed out: it leaves the
 * queue as skipped, is listed in closed, and the one after it is taken. So does a started one at a
 * company whose limit on open applications has been reached since, listed in at_limit.
 */
export async function nextApplication(personId: number, jobId?: number) {
  const passed: Record<string, { job_id: number; title: string; company: string; reason: string }[]> = {};
  for (;;) {
    const next: any = await takeNext(personId, jobId);
    if (!next.passed) return { ...next, ...passed };
    (passed[next.passed] ??= []).push(next.job);
  }
}

// Whether forms filled in and waiting to be submitted would take the last applications this job's
// company allows. It waits for them rather than being filled in for nothing.
function heldForLimit(personId: number, row, ready: { company: string }[]): boolean {
  const waiting = ready.filter(r => r.company === row.company).length;
  if (!waiting) return false;
  const c = getCompany(row.company, { personId });
  return c.max_open_applications != null && c.open_applications + waiting >= c.max_open_applications;
}

async function takeNext(personId: number, jobId?: number) {
  const queue = listQueue(personId);
  const ready = queue.filter(r => r.status === 'ready').map(({ job_id, title, company, url }) => ({ job_id, title, company, url }));
  const row = jobId != null
    ? queue.find(r => r.job_id === jobId)
    : queue.find(r => r.status === 'in_progress') ?? queue.find(r => r.status === 'queued' && !heldForLimit(personId, r, ready));
  if (jobId != null && !row) throw new Error(`Job ${jobId} is not in this person's application queue`);
  if (jobId != null && ['applied', 'skipped'].includes(row.status)) throw new Error(`Job ${jobId} is already finished in the queue (${row.status})${row.note ? `: ${row.note}` : ''}`);
  const max_open = getPerson(personId).apply_max_open;
  const full = jobId == null && row?.status === 'queued' && ready.length >= max_open;
  if (!row && !ready.length) return { done: true, counts: counts(personId), queue };
  const skill = await loadSkill('job-application-filler');
  if (!row || full) return { done: false, wait: true, ready, max_open, instructions: skill.instructions, counts: counts(personId) };
  const job = getJob({ id: row.job_id });
  const limit = limitRefusal(job);
  if (limit) {
    const reason = `${limit}. If you did submit this one, set it to Applied.`;
    setStatus(job.id, 'skipped', reason);
    if (jobId != null) throw new Error(`Job ${job.id}: ${reason}`);
    return { passed: 'at_limit', job: { job_id: job.id, title: job.title, company: job.company, reason } };
  }
  try {
    await ensureAvailable(job);
  } catch (err) {
    if (!(err instanceof JobClosedError)) throw err;
    setStatus(job.id, 'skipped', err.reason);
    if (jobId != null) throw err;
    return { passed: 'closed', job: { job_id: job.id, title: job.title, company: job.company, reason: err.reason } };
  }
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
 * posting is gone) sets it to No Longer Available and shows as skipped in the queue. `limit_reached`
 * (the employer takes no more applications from the person for now) saves the company's limit and skips
 * this job and the ones still queued at that company; their statuses stay, to apply later. It also works for a job outside the queue.
 *
 * proposed_salary is the salary entered on the form. `ready` must say it (null: the form didn't ask),
 * and it is recorded on the job once the application is submitted, whoever reports that. One
 * outside the posted range is refused until the person has agreed to it.
 */
export interface FinishDetails {
  note?: string;
  proposed_salary?: number | null;
  posted_salary?: string;
  salary_outside_range_confirmed?: boolean;
  application_notes?: string;
  application_limit?: number;
}

export function finishApplication(jobId: number, result: 'ready' | 'applied' | 'skipped' | 'closed' | 'needs_you' | 'limit_reached', { note = '', proposed_salary, posted_salary = '', salary_outside_range_confirmed, application_notes, application_limit }: FinishDetails = {}) {
  const row = db.prepare('SELECT * FROM application_queue WHERE job_id = ?').get(jobId);
  if (!row && result === 'limit_reached') return { job_id: jobId, result, ...limitReached(getJob({ id: jobId }), application_limit) };
  if (!row) throw new Error(`Job ${jobId} is not in the application queue; use update_job to change its status`);
  if (!['applied', 'ready', 'limit_reached'].includes(result) && !note.trim()) throw new Error(`Give a note saying why the application is ${result === 'needs_you' ? 'waiting for the person' : result}`);
  const job = getJob({ id: jobId });
  if (result !== 'applied' && (row.status === 'applied' || APPLIED_STATUSES.includes(job.status))) {
    throw new Error(`Job ${jobId} is already recorded as applied`);
  }
  if (result === 'ready') {
    if (limitRefusal(job)) setStatus(jobId, 'skipped', limitRefusal(job));
    if (applyRefusal(job)) throw new Error(`${applyRefusal(job)}. Not recorded: leave the form unsubmitted, close its tab, and carry on with next_application.`);
    if (proposed_salary === undefined) throw new Error('Give proposed_salary: the salary entered on the form (the lower end of a range), or null if the form didn\'t ask for one');
    const problems = proposed_salary == null ? [] : salaryProblems([proposed_salary], [job, parseSalary(posted_salary)].map(r => ({ min: r.salary_min ?? r.min ?? null, max: r.salary_max ?? r.max ?? null })));
    if (problems.length && !salary_outside_range_confirmed) {
      throw new Error(`${problems.join(' ')} Not recorded. Tell the person exactly that and ask which salary to use; then correct the form, or set salary_outside_range_confirmed if they explicitly agree to this amount.`);
    }
  }
  if (result === 'limit_reached') return { job_id: jobId, result, ...limitReached(job, application_limit, note.trim()), counts: counts(row.person_id) };
  if (posted_salary.trim() && job.salary_min == null && job.salary_max == null) {
    const { min, max } = parseSalary(posted_salary);
    if (min != null || max != null) updateJob({ id: jobId }, { salary: posted_salary.trim(), salary_confidence: 'ok' });
  }
  if (proposed_salary !== undefined) db.prepare('UPDATE application_queue SET proposed_salary = ? WHERE job_id = ?').run(proposed_salary, jobId);
  if (result === 'applied') {
    // A job that has moved past Applied since (Interviewing, ...) keeps its status.
    const status = APPLIED_STATUSES.includes(job.status) ? undefined : 'Applied';
    const fields = Object.entries({ status, proposed_salary: proposed_salary ?? row.proposed_salary, application_notes }).filter(([, v]) => v != null);
    if (fields.length) updateJob({ id: jobId }, Object.fromEntries(fields));
  }
  if (result === 'closed') recordAvailability(jobId, { status: 'closed', note: note.trim() });
  setStatus(jobId, result === 'closed' ? 'skipped' : result, note.trim());
  return { job_id: jobId, result, counts: counts(row.person_id) };
}

function limitReached(job, stated?: number, note = '') {
  if (!job) throw new Error('Job not found');
  if (APPLIED_STATUSES.includes(job.status)) throw new Error(`Job ${job.id} is already recorded as applied`);
  const c = recordApplicationLimit(job.company, job.person_id, stated);
  const reason = `${job.company} allows ${c.max_open_applications} open application${c.max_open_applications === 1 ? '' : 's'} at a time. Apply once one of yours there closes.`;
  // The others waiting for the same company would be refused too.
  const others = db.prepare(`SELECT q.job_id FROM application_queue q JOIN jobs j ON j.id = q.job_id WHERE q.person_id = ? AND j.company = ? AND q.status = 'queued' AND q.job_id != ?`)
    .all(job.person_id, job.company, job.id).map(r => r.job_id);
  setStatus(job.id, 'skipped', note ? `${reason} ${note}` : reason);
  for (const id of others) setStatus(id, 'skipped', reason);
  return { company: job.company, max_open_applications: c.max_open_applications, open_applications: c.open_applications, also_skipped: others };
}

/** The one command that starts (or resumes) a person's queue in a Claude session. */
export function queueCommand(personId: number) {
  const person = getPerson(personId);
  return `Work through my JobTracker application queue in Chrome. If you have no Claude in Chrome tools, say so and stop before taking a job. Call JobTracker's next_application tool for person "${person.name}" and follow the instructions it returns, recording each result with finish_application, until it says done. You may enter my standard answers and attach the files it lists on these application forms. I'll sign in and click the final Submit myself.`;
}
