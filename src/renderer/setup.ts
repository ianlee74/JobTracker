// Pure helpers for the setup wizard (SetupWizard.tsx). No React and no DOM, so the unit tests can
// load them.

import { countryCode } from '../shared/countries.js';
import { hasSearchBasics } from '../shared/search-criteria.js';

export type SetupStep = 'Welcome' | 'AI' | 'Name' | 'Resume' | 'Job search' | 'Applying' | 'Finish';

/** The app's first setup. config.json keeps the step by its index here (src/core/setup.ts). */
export const SETUP_STEPS: readonly SetupStep[] = ['Welcome', 'AI', 'Resume', 'Job search', 'Finish'];

/** Setting up one more person: only what belongs to a person. */
export const PERSON_STEPS: readonly SetupStep[] = ['Name', 'Resume', 'Job search', 'Applying', 'Finish'];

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

/** The first of the steps still missing something, or null. person is a people row or the settings payload. */
export function firstMissingStep(person: any, aiReady: boolean, steps: readonly SetupStep[] = SETUP_STEPS): number | null {
  if (!person) return null;
  const named = Boolean(realName(person.person_name ?? person.name));
  const missing: Partial<Record<SetupStep, boolean>> = {
    Welcome: !named, Name: !named, AI: !aiReady, Resume: !filled(person.resume_path), 'Job search': !hasSearchBasics(person),
  };
  const at = steps.findIndex(s => missing[s]);
  return at < 0 ? null : at;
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
