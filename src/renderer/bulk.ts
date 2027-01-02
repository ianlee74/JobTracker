// Which ticked jobs each bulk action in the jobs list applies to. No React here, so the rules
// can be unit tested.
import { READY_BADGE_STATUSES, docsReady, jobHref } from './constants.js';

/** Whether the job has a web page to apply on (a stored posting file has none). */
export const hasWebPosting = (job) => /^https?:\/\//i.test(jobHref(job.url) || '');

/** Whether the job can be ticked for the bulk actions. One a recruiter is handling can't, so it is never applied to by accident, nor one whose company takes no more applications now. */
export const canSelect = (job) => !job.via_recruiter && !job.application_limit;

/** What to say where a job could still be applied for but its company's limit on open applications is reached, else ''. */
export const limitWarning = (job): string => (READY_BADGE_STATUSES.includes(job.status) && job.application_limit) || '';

/** canGenerate: missing documents can be written, so jobs without them can be applied to as well. */
export function bulkTargets(selected: any[], canGenerate = false) {
  const open = selected.filter(job => READY_BADGE_STATUSES.includes(job.status));
  return {
    interested: selected.filter(job => job.status === 'new'),
    generate: open.filter(job => !docsReady(job)),
    apply: open.filter(job => (canGenerate || docsReady(job)) && hasWebPosting(job)),
  };
}

/** Whether a saved change made this a job to write documents for: it is newly Interested and lacks some. */
export const wantsDocs = (before: any, job: any) => job?.status === 'Interested' && before?.status !== 'Interested' && !docsReady(job) && !job.application_limit;

/** Whether a job that waited for its documents still needs them. */
export const stillWantsDocs = (job: any) => READY_BADGE_STATUSES.includes(job.status) && !docsReady(job) && !job.application_limit;

/** Why some ticked jobs can't be applied to yet, or '' when all can. */
export function applyBlockers(selected: any[], canGenerate = false) {
  const open = selected.filter(job => READY_BADGE_STATUSES.includes(job.status));
  const missing = canGenerate ? 0 : open.filter(job => !docsReady(job)).length;
  const local = open.filter(job => (canGenerate || docsReady(job)) && !hasWebPosting(job)).length;
  const closed = selected.length - open.length;
  return [
    missing && `${missing} without documents`,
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

/** The applications Claude has started that aren't submitted or given up: the assistant can't be cleared before they are. */
export const inProcess = (queue: any[]) => queue.filter(q => ['in_progress', 'ready', 'needs_you'].includes(q.status));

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
  if (state.signIn) return state.signIn.status === 'needed' ? 'Not signed in' : 'Signing in…';
  if (state.pending.length) return 'Waiting for you';
  if (state.paused) return 'Paused';
  return { starting: 'Starting…', working: 'Working…', idle: 'Ready', stopped: 'Stopped' }[state.status] ?? '';
}

/** Whether Claude is busy: not when it waits on the person, on signing in, or on being carried on. */
export const assistantBusy = (state: any): boolean =>
  Boolean(state && !state.signIn && !state.pending.length && !state.paused && ['starting', 'working'].includes(state.status));

/** Whether a question on screen is about this job (Claude puts the job's number in it). */
export const asksAbout = (pending: any[], jobId: number) =>
  pending.some(p => new RegExp(`#${jobId}(?!\\d)`).test(`${p.question?.header} ${p.question?.question}`));

/**
 * Whether being interviewed could help with this question. Claude doesn't say which ones are
 * written answers, so this leaves out what surely isn't: salaries, several choices, and things to
 * do in Chrome ("Done, carry on").
 */
export const canInterview = (ask: any) =>
  !ask.salary && !ask.question?.multiSelect && !(ask.question?.options ?? []).some(o => /^done\b/i.test(o.label));

/**
 * The answer a choice drafts, to start from when customizing it; '' when the choice isn't a draft.
 * Claude labels these "Draft: ..." and gives the text, often in quotes, below the label.
 */
export function draftText(ask: any, option: any): string {
  if (!canInterview(ask) || !/^draft\b/i.test(option.label)) return '';
  const text = (option.preview || option.description || '').trim();
  return /^"[^"]*"$|^“[^“”]*”$/.test(text) ? text.slice(1, -1).trim() : text;
}

/** "812 characters · 140 words", to hold against a form's limit. */
export function lengthText(text: string): string {
  const t = text.trim();
  const words = t ? t.split(/\s+/).length : 0;
  return `${t.length.toLocaleString('en-US')} characters · ${words.toLocaleString('en-US')} ${words === 1 ? 'word' : 'words'}`;
}

/** The answer to one of Claude's questions: what was chosen, and what the person wrote. */
export const questionAnswer = (picked: string[], own: string) => [...picked, own.trim()].filter(Boolean).join(', ');
