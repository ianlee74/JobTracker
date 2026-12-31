// A job's reasons for being passed on, as the questions edit them. No React here, so it can be unit tested.
import { DUPLICATE_REASON, REJECTION_REASONS, parseReasons, parseSkills } from './constants.js';

/** What the questions edit (PassReasons.tsx). picks: presets, 'Other' and the duplicate choice; other: own words. */
export function reasonsOf(job: any) {
  const reasons = parseReasons(job?.rejection_reason);
  const own = reasons.filter(r => !REJECTION_REASONS.includes(r));
  return {
    picks: [...reasons.filter(r => REJECTION_REASONS.includes(r) && r !== 'Other'), ...(own.length || reasons.includes('Other') ? ['Other'] : [])],
    other: own.join('; '),
    skills: parseSkills(job?.missing_skills),
    hideCompany: false,
  };
}

/** The job's fields for what was picked. */
export function reasonFields({ picks, other, skills }: any) {
  if (picks.includes(DUPLICATE_REASON)) return { status: 'Duplicate', rejection_reason: '', missing_skills: '' };
  const own = other.split(/[;\r\n]+/).map(s => s.trim()).filter(Boolean);
  const reasons = picks.flatMap(p => (p === 'Other' && own.length ? own : [p]));
  return {
    status: 'Not Interested',
    rejection_reason: parseReasons(reasons).join('\n'),
    missing_skills: picks.includes('Not Qualified') ? skills.join(', ') : '',
  };
}

/** "Not Qualified (Kubernetes, Go), Low Salary" */
export const reasonText = (job: any) => parseReasons(job.rejection_reason)
  .map(r => (r === 'Not Qualified' && job.missing_skills ? `${r} (${job.missing_skills})` : r)).join(', ');
