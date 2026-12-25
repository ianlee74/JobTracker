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

/** The assistant's state in a word or two, for its panel's header. */
export function assistantStatus(state: any): string {
  if (!state) return 'Not started';
  if (state.pending.length) return 'Waiting for you';
  return { starting: 'Starting…', working: 'Working…', idle: 'Ready', stopped: 'Stopped' }[state.status] ?? '';
}

const answerTo = (i: number, picked: Record<number, string[]>, own: Record<number, string>) =>
  [...(picked[i] ?? []), (own[i] ?? '').trim()].filter(Boolean).join(', ');

export const questionsAnswered = (questions: any[], picked: any, own: any) => questions.every((_, i) => answerTo(i, picked, own));

/** Claude Code's answer format: the question's text → what was chosen or written. */
export const questionAnswers = (questions: any[], picked: any, own: any): Record<string, string> =>
  Object.fromEntries(questions.map((q, i) => [q.question, answerTo(i, picked, own)]));
