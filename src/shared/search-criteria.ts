// A person's structured job requirements (people.search_criteria, JSON): where, pay, type of
// work and benefits. Shared by core (storage, the search prompt) and the renderer (the questions).
// Anything they don't cover is free text in search_requirements. Only shared imports, so both can load it.

import { countryCode, countryName } from './countries.js';

export const WORKPLACES = [['remote', 'Remote'], ['hybrid', 'Hybrid'], ['onsite', 'On-site']] as const;
export const EMPLOYMENT = [['full-time', 'Full-time'], ['part-time', 'Part-time'], ['contract', 'Contract'], ['internship', 'Internship']] as const;
export const TRAVEL = [['', 'No limit'], ['none', 'No travel'], ['10', 'Up to 10%'], ['25', 'Up to 25%'], ['50', 'Up to 50%']] as const;
export const BENEFITS = [
  ['health', 'Health insurance'],
  ['dental_vision', 'Dental and vision insurance'],
  ['retirement', 'Retirement plan, such as a 401(k)'],
  ['match', 'Employer match on retirement savings'],
  ['pto', 'Paid time off'],
] as const;

export type Workplace = (typeof WORKPLACES)[number][0];
export type Employment = (typeof EMPLOYMENT)[number][0];
export type Travel = (typeof TRAVEL)[number][0];
export type BenefitKey = (typeof BENEFITS)[number][0];
/** '' means it doesn't matter. */
export type Level = '' | 'nice' | 'must';

export interface SearchCriteria {
  /** The arrangements that are acceptable; none ticked = any. */
  workplace: Workplace[];
  /** ISO codes of the countries to work in; none = any. */
  countries: string[];
  /** Home area, such as "Nashville, TN". */
  area: string;
  /** How far from the area hybrid or on-site work may be, in miles. */
  distance: number | null;
  travel: Travel;
  salary_min: number | null;
  salary_period: 'year' | 'hour';
  /** A posting that states no pay: keep it flagged, or skip it. */
  salary_unlisted: 'flag' | 'skip';
  employment: Employment[];
  benefits: Record<BenefitKey, Level>;
  extras: { text: string; level: 'nice' | 'must' }[];
}

const keysOf = <T extends string>(list: readonly (readonly [T, string])[]) => list.map(([k]) => k);
const labelOf = (list: readonly (readonly [string, string])[], key: string) => list.find(([k]) => k === key)![1];

/** Any stored, sent or partial value as a complete, valid one. Unknown values are dropped. */
export function normalizeCriteria(raw: unknown): SearchCriteria {
  let v: any = raw;
  if (typeof raw === 'string') {
    try { v = JSON.parse(raw); } catch { v = null; }
  }
  if (!v || typeof v !== 'object') v = {};
  const text = (x: unknown) => (typeof x === 'string' ? x.replace(/\s+/g, ' ').trim() : '');
  const amount = (x: unknown) => {
    const n = x === '' || x == null ? NaN : Number(x);
    return Number.isFinite(n) && n > 0 ? n : null;
  };
  const picks = <T extends string>(list: readonly (readonly [T, string])[], x: unknown) => keysOf(list).filter(k => Array.isArray(x) && x.includes(k));
  const level = (x: unknown): Level => (x === 'must' || x === 'nice' ? x : '');
  return {
    workplace: picks(WORKPLACES, v.workplace),
    countries: [...new Set<string>((Array.isArray(v.countries) ? v.countries : []).map(countryCode).filter(Boolean))],
    area: text(v.area),
    distance: amount(v.distance),
    travel: keysOf(TRAVEL).includes(v.travel) ? v.travel : '',
    salary_min: amount(v.salary_min),
    salary_period: v.salary_period === 'hour' ? 'hour' : 'year',
    salary_unlisted: v.salary_unlisted === 'skip' ? 'skip' : 'flag',
    employment: picks(EMPLOYMENT, v.employment),
    benefits: Object.fromEntries(keysOf(BENEFITS).map(k => [k, level(v.benefits?.[k])])) as Record<BenefitKey, Level>,
    extras: (Array.isArray(v.extras) ? v.extras : [])
      .map((e: any) => ({ text: text(e?.text), level: e?.level === 'nice' ? 'nice' as const : 'must' as const }))
      .filter((e: { text: string }) => e.text),
  };
}

/** What is stored: '' when nothing was answered, so a blank search still reads as blank. */
export function serializeCriteria(raw: unknown): string {
  const c = normalizeCriteria(raw);
  const { must, nice } = criteriaLines(c);
  return must.length || nice.length ? JSON.stringify(c) : '';
}

export function salaryText(c: SearchCriteria): string {
  return c.salary_min == null ? '' : `$${c.salary_min.toLocaleString('en-US', Number.isInteger(c.salary_min) ? {} : { minimumFractionDigits: 2 })} ${c.salary_period === 'hour' ? 'an hour' : 'a year'}`;
}

const either = (items: string[]) => (items.length < 2 ? items.join('') : `${items.slice(0, -1).join(', ')} or ${items.at(-1)}`);

/** The requirements as the search reads them: what every job must pass, and what ranks one higher. */
export function criteriaLines(c: SearchCriteria): { must: string[]; nice: string[] } {
  const must: string[] = [];
  const nice: string[] = [];
  const away = c.workplace.filter(w => w !== 'remote');
  if (c.workplace.length === 1 && !away.length) must.push('Fully remote only');
  else if (c.workplace.length) must.push(`Work arrangement: ${either(c.workplace.map(w => labelOf(WORKPLACES, w).toLowerCase()))}`);
  if (c.countries.length) must.push(`Country of work: ${either(c.countries.map(countryName))}${c.countries.length === 1 ? ' only' : ''}`);
  if (c.area) {
    // Any arrangement is fine when none is ticked, so both rules apply.
    if (away.length || !c.workplace.length) {
      const near = c.distance ? `within ${c.distance} miles of` : 'in or near';
      // The commute is from home, so it can't apply to a job in another country.
      must.push(c.countries.length > 1
        ? `Hybrid or on-site work in the same country as ${c.area} must be ${near} it. In the other countries above it may be anywhere`
        : `Hybrid or on-site work must be ${near} ${c.area}`);
    }
    if (c.workplace.includes('remote') || !c.workplace.length) must.push(`Remote jobs must be open to someone living in ${c.area}`);
  }
  if (c.travel) must.push(c.travel === 'none' ? 'No travel' : `Travel of no more than ${c.travel}%`);
  if (c.employment.length) must.push(`Employment type: ${either(c.employment)}${c.employment.length === 1 ? ' only' : ''}`);
  if (c.salary_min != null) {
    must.push(`Pay of at least ${salaryText(c)}. ${c.salary_unlisted === 'skip'
      ? "Skip a posting that doesn't state its pay"
      : "When a posting doesn't state its pay, keep the job and flag its salary as unconfirmed"}`);
  }
  const wants = [...BENEFITS.map(([k, label]) => ({ text: label, level: c.benefits[k] })), ...c.extras];
  for (const w of wants) if (w.level) (w.level === 'must' ? must : nice).push(w.text);
  return { must, nice };
}

/** Whether a person row or settings payload says anything about the jobs to look for. Countries alone don't count: the wizard fills in the person's own. */
export function hasSearchBasics(person: any): boolean {
  if (!person) return false;
  if (['search_profile', 'search_requirements'].some(k => String(person[k] ?? '').trim())) return true;
  const { must, nice } = criteriaLines({ ...normalizeCriteria(person.search_criteria), countries: [] });
  return must.length + nice.length > 0;
}
