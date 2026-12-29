// Pure helpers for the setup wizard (SetupWizard.tsx). No React and no DOM, so the unit tests can
// load them.

import { countryCode } from '../shared/countries.js';
import { hasSearchBasics } from '../shared/search-criteria.js';

export const SETUP_STEPS = ['Welcome', 'AI', 'Resume', 'Job search', 'Finish'] as const;

/** What the draft from a resume can fill: search fields, and the area in search_criteria. */
export const DRAFT_KEYS = ['search_profile', 'search_roles', 'search_industries', 'search_categories', 'area'] as const;

/** One draft answer in the form's values; the home area sits inside search_criteria. */
export const answerOf = (value: any, key: string): string => String((key === 'area' ? value.search_criteria.area : value[key]) ?? '');
export const withAnswer = (value: any, key: string, answer: string) =>
  (key === 'area' ? { ...value, search_criteria: { ...value.search_criteria, area: answer } } : { ...value, [key]: answer });

const filled = (v: unknown) => Boolean(String(v ?? '').trim());

/** The seeded person's placeholder name counts as no name. */
export function realName(name: string | null | undefined): string {
  const n = (name || '').trim();
  return n === 'Default' ? '' : n;
}

/** The first step still missing something, or null. person is a people row or the settings payload. */
export function firstMissingStep(person: any, aiReady: boolean): number | null {
  if (!person) return null;
  if (!realName(person.person_name ?? person.name)) return 0;
  if (!aiReady) return 1;
  if (!filled(person.resume_path)) return 2;
  if (!hasSearchBasics(person)) return 3;
  return null;
}

/**
 * The draft goes into answers that are empty and that the user hasn't changed (`filled` names them).
 * For the others it is only `suggested`, for the user to compare with their own. The country is
 * filled in or dropped, never suggested: the countries to work in are the user's choice.
 */
export function applyDraft(current: any, draft: Record<string, string>, touched: ReadonlySet<string>): { value: any; filled: string[]; suggested: Record<string, string> } {
  const value = { ...current };
  const used: string[] = [];
  const suggested: Record<string, string> = {};
  for (const k of DRAFT_KEYS) {
    const now = answerOf(current, k);
    if (!filled(draft[k]) || draft[k].trim() === now.trim()) continue;
    if (filled(now) || touched.has(k)) suggested[k] = draft[k];
    else {
      Object.assign(value, withAnswer(value, k, draft[k]));
      used.push(k);
    }
  }
  const country = countryCode(draft.country);
  if (country && !current.search_criteria.countries.length && !touched.has('country')) {
    value.search_criteria = { ...value.search_criteria, countries: [country] };
    used.push('country');
  }
  return { value, filled: used, suggested };
}

const DAY_NAMES = ['', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];

/** "on weekdays at 7:00 AM", for the saved schedule. */
export function scheduleLabel(schedule: { days: number[]; time: string }, locale?: string): string {
  const [h, m] = schedule.time.split(':').map(Number);
  const time = new Date(2000, 0, 1, h, m).toLocaleTimeString(locale, { hour: 'numeric', minute: '2-digit' });
  const days = schedule.days.join();
  const when = days === '1,2,3,4,5' ? 'on weekdays' : days === '1,2,3,4,5,6,7' ? 'every day' : `on ${schedule.days.map(d => DAY_NAMES[d]).join(', ')}`;
  return `${when} at ${time}`;
}
