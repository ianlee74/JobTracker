// Which ticked jobs each bulk action in the jobs list applies to. No React here, so the rules
// can be unit tested.
import { READY_BADGE_STATUSES, docsReady, jobHref } from './constants.js';

/** Whether the job has a web page to apply on (a stored posting file has none). */
export const hasWebPosting = (job) => /^https?:\/\//i.test(jobHref(job.url) || '');

export function bulkTargets(selected: any[]) {
  const open = selected.filter(job => READY_BADGE_STATUSES.includes(job.status));
  return {
    interested: selected.filter(job => job.status === 'new'),
    generate: open.filter(job => !docsReady(job)),
    apply: open.filter(job => docsReady(job) && hasWebPosting(job)),
  };
}

/** Whether a saved change made this a job to write documents for: it is newly Interested and lacks some. */
export const wantsDocs = (before: any, job: any) => job?.status === 'Interested' && before?.status !== 'Interested' && !docsReady(job);

/** Whether a job that waited for its documents still needs them. */
export const stillWantsDocs = (job: any) => READY_BADGE_STATUSES.includes(job.status) && !docsReady(job);

/** Why some ticked jobs can't be applied to yet, or '' when all can. */
export function applyBlockers(selected: any[]) {
  const { apply, generate } = bulkTargets(selected);
  const local = selected.filter(job => READY_BADGE_STATUSES.includes(job.status) && docsReady(job) && !hasWebPosting(job)).length;
  const closed = selected.length - apply.length - generate.length - local;
  return [
    generate.length && `${generate.length} without documents`,
    local && `${local} with no web address`,
    closed && `${closed} already applied to or closed`,
  ].filter(Boolean).join(', ');
}

export const QUEUE_LABELS = {
  queued: 'Waiting', in_progress: 'In progress', ready: 'Ready to submit', needs_you: 'Needs you', applied: 'Applied', skipped: 'Skipped',
};

/**
 * The tag for a job Claude is applying to now, from its queue row; null when it isn't. Jobs still
 * waiting their turn have none.
 */
export function applyTag(row: any): { label: string; title: string } | null {
  if (row?.status === 'in_progress') return { label: 'Applying…', title: 'Claude is filling in this application' };
  if (row?.status === 'ready') return { label: 'Ready to submit', title: 'Filled in and open in Chrome: review it and click Submit' };
  if (row?.status === 'needs_you') return { label: 'Applying: needs you', title: row.note || 'Claude needs you before it can go on' };
  return null;
}

/** "2 applied · 1 needs you · 3 waiting", leaving out the zeros. */
export function queueSummary(queue: any[]) {
  return ['applied', 'ready', 'in_progress', 'needs_you', 'queued', 'skipped']
    .map(status => [queue.filter(q => q.status === status).length, QUEUE_LABELS[status].toLowerCase()])
    .filter(([n]) => n).map(([n, label]) => `${n} ${label}`).join(' · ');
}

/** The queue's jobs that aren't finished, including those waiting for the person. */
export const unfinished = (queue: any[]) => queue.filter(q => ['queued', 'in_progress', 'ready', 'needs_you'].includes(q.status));

/** Says that it carries on with jobs from before, not with the ones ticked in the list. */
export const resumeLabel = (left: any[]) => `Resume ${left.length} unfinished`;

/** How wide the assistant's panel can be: the page beside it keeps 780px. jobs.css has the same limit. */
export const ASSISTANT_WIDTH = { min: 320, standard: 400 };
export const assistantMax = (windowWidth: number) => Math.max(ASSISTANT_WIDTH.standard, windowWidth - 780);
export const clampAssistant = (width: number, windowWidth: number) =>
  Math.round(Math.min(Math.max(width, ASSISTANT_WIDTH.min), assistantMax(windowWidth)));

/** The assistant's state in a word or two, for its panel's header. */
export function assistantStatus(state: any): string {
  if (!state) return 'Not started';
  if (state.pending.length) return 'Waiting for you';
  if (state.paused) return 'Paused';
  return { starting: 'Starting…', working: 'Working…', idle: 'Ready', stopped: 'Stopped' }[state.status] ?? '';
}

/** Whether a question on screen is about this job (Claude puts the job's number in it). */
export const asksAbout = (pending: any[], jobId: number) =>
  pending.some(p => new RegExp(`#${jobId}(?!\\d)`).test(`${p.question?.header} ${p.question?.question}`));

/** The answer to one of Claude's questions: what was chosen, and what the person wrote. */
export const questionAnswer = (picked: string[], own: string) => [...picked, own.trim()].filter(Boolean).join(', ');
