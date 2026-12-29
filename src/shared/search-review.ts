// Settings → Job search → Analyze: the recommendations, and applying one to the answers on screen.
// Shared by the AI call (search/analyze.ts), which drops what can't be applied, and the renderer.

import { countryName } from './countries.js';
import { BENEFITS, EMPLOYMENT, TRAVEL, WORKPLACES, normalizeCriteria, salaryText, type SearchCriteria } from './search-criteria.js';
import { SEARCH_FIELDS } from './search-fields.js';

/** Text: `find` (all of it once in the answer; '' = add at the end) becomes `replace`. */
export interface TextChange { field: string; find: string; replace: string }
/** A structured answer: a SearchCriteria key, or "benefits.<key>", gets a new value. */
export interface CriteriaChange { field: string; value: unknown }
export type Change = TextChange | CriteriaChange;
export interface Recommendation {
  title: string;
  why: string;
  /** What it disagrees with. */
  source: 'answers' | 'resume';
  /** The ways to settle it, each a button. None = something only the person can fix, such as the resume. */
  options: { label: string; changes: Change[] }[];
}

const CRITERIA_LABELS: Record<string, string> = {
  workplace: 'Work arrangement', countries: 'Countries', area: 'Where you live', distance: 'Commute', travel: 'Travel',
  salary_min: 'Minimum pay', salary_period: 'Pay period', salary_unlisted: "Pay isn't listed", employment: 'Job type', extras: 'Other benefits',
  ...Object.fromEntries(BENEFITS.map(([k, label]) => [`benefits.${k}`, label])),
};
export const CRITERIA_KEYS = Object.keys(CRITERIA_LABELS);

const lines = (v: unknown) => String(v ?? '').replace(/\r\n?/g, '\n');
const isText = (field: string) => SEARCH_FIELDS.some(f => f.key === field);
const isCriteria = (field: string) => CRITERIA_KEYS.includes(field);
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

export const changeLabel = (field: string) => SEARCH_FIELDS.find(f => f.key === field)?.label ?? CRITERIA_LABELS[field] ?? field;

function criterion(c: SearchCriteria, field: string): any {
  return field.startsWith('benefits.') ? (c.benefits as any)[field.slice(9)] : (c as any)[field];
}

function changeText(now: string, find: string, replace: string): string | null {
  if (!find.trim()) return replace.trim() ? [now.trimEnd(), replace.trim()].filter(Boolean).join('\n') : null;
  const at = now.indexOf(find);
  if (at < 0 || now.indexOf(find, at + 1) >= 0) return null;
  let start = at;
  let end = at + find.length;
  // Taking out all of a line takes its bullet and line break too.
  if (!replace.trim()) {
    const from = now.lastIndexOf('\n', at - 1) + 1;
    const to = now.indexOf('\n', end);
    const stop = to < 0 ? now.length : to;
    if (/^\s*(?:[-*•]|\d+\.)?\s*$/.test(now.slice(from, start) + now.slice(end, stop))) {
      start = from;
      end = Math.min(stop + 1, now.length);
    }
  }
  return (now.slice(0, start) + replace + now.slice(end)).trimEnd();
}

/** criteria with one answer changed, or null when the value isn't a valid one: normalizing would silently blank it. */
function changeCriteria(criteria: SearchCriteria, field: string, value: unknown): SearchCriteria | null {
  if (!isCriteria(field)) return null;
  const next = normalizeCriteria(field.startsWith('benefits.')
    ? { ...criteria, benefits: { ...criteria.benefits, [field.slice(9)]: value } }
    : { ...criteria, [field]: value });
  const got = criterion(next, field);
  if (field === 'extras') {
    return Array.isArray(value) && value.length === got.length && value.every(e => e?.level === 'nice' || e?.level === 'must') ? next : null;
  }
  if (Array.isArray(got)) return Array.isArray(value) && value.length === got.length ? next : null;
  return String(got ?? '') === String(value ?? '').replace(/\s+/g, ' ').trim() ? next : null;
}

/**
 * The answers with every change made, or null when one no longer fits or nothing would change.
 * `base` is what was analyzed: a structured answer that has changed since isn't overwritten.
 */
export function applyChanges(value: any, changes: Change[], base: any = value): any | null {
  const now = normalizeCriteria(value.search_criteria);
  const was = normalizeCriteria(base.search_criteria);
  const next = { ...value, search_criteria: now };
  for (const c of changes) {
    if (isText(c.field) && 'find' in c) {
      const text = changeText(lines(next[c.field]), lines(c.find), lines(c.replace));
      if (text === null) return null;
      next[c.field] = text;
    } else if (isCriteria(c.field) && 'value' in c) {
      if (!same(criterion(now, c.field), criterion(was, c.field))) return null;
      const criteria = changeCriteria(next.search_criteria, c.field, c.value);
      if (!criteria) return null;
      next.search_criteria = criteria;
    } else return null;
  }
  const changed = !same(next.search_criteria, now) || SEARCH_FIELDS.some(f => lines(next[f.key]) !== lines(value[f.key]));
  return changed ? next : null;
}

const pick = (list: readonly (readonly [string, string])[], keys: string[]) => keys.map(k => list.find(([x]) => x === k)?.[1] ?? k).join(', ') || 'Any';
const LEVELS: Record<string, string> = { must: 'Must have', nice: 'Nice to have', '': "Doesn't matter" };

function criterionText(c: SearchCriteria, field: string): string {
  const v = criterion(c, field);
  if (field.startsWith('benefits.')) return LEVELS[v];
  switch (field) {
    case 'workplace': return pick(WORKPLACES, v);
    case 'employment': return pick(EMPLOYMENT, v);
    case 'travel': return pick(TRAVEL, [v]);
    case 'countries': return v.map(countryName).join(', ') || 'Any';
    case 'distance': return v ? `Up to ${v} miles` : 'No limit';
    case 'salary_min': return salaryText(c) || 'No minimum';
    case 'salary_period': return v === 'hour' ? 'An hour' : 'A year';
    case 'salary_unlisted': return v === 'skip' ? 'Skip the job' : 'Keep the job, marked to check';
    case 'extras': return v.map((e: { text: string; level: string }) => `${e.text} (${LEVELS[e.level].toLowerCase()})`).join(', ') || 'None';
    default: return String(v || 'Blank');
  }
}

/** Before and after for one change, for the user to read. `base` is what was analyzed. */
export function describeChange(change: Change, base: any): { label: string; before: string; after: string } {
  const label = changeLabel(change.field);
  if ('find' in change) return { label, before: change.find.trim(), after: change.replace.trim() };
  const was = normalizeCriteria(base.search_criteria);
  return { label, before: criterionText(was, change.field), after: criterionText(changeCriteria(was, change.field, change.value) ?? was, change.field) };
}

/** The AI's list as valid recommendations. An option that can't be made in full is dropped: half a fix could leave a new conflict. */
export function cleanRecommendations(raw: unknown, base: any): Recommendation[] {
  const text = (x: unknown) => (typeof x === 'string' ? x.trim() : '');
  return (Array.isArray(raw) ? raw : []).map((r: any): Recommendation => ({
    title: text(r?.title),
    why: text(r?.why),
    source: r?.source === 'resume' ? 'resume' : 'answers',
    options: (Array.isArray(r?.options) ? r.options : []).map((o: any) => ({
      label: text(o?.label),
      changes: (Array.isArray(o?.changes) ? o.changes : []).map((c: any): Change => (isText(c?.field)
        ? { field: c.field, find: typeof c.find === 'string' ? c.find : '', replace: typeof c.replace === 'string' ? c.replace : '' }
        : { field: String(c?.field ?? ''), value: c?.value })),
    })).filter((o: { label: string; changes: Change[] }) => o.label && applyChanges(base, o.changes)).slice(0, 3),
  })).filter(r => r.title);
}
