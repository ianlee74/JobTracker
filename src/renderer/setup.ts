// Pure helpers for the setup wizard (SetupWizard.tsx). No React and no DOM, so the unit tests can
// load them.

export const SETUP_STEPS = ['Welcome', 'AI', 'Resume', 'Job search', 'Finish'] as const;

/** The wizard's three of the nine search fields; the rest stay in Settings. */
export const WIZARD_FIELDS = ['search_profile', 'search_roles', 'search_requirements'] as const;
export type WizardField = (typeof WIZARD_FIELDS)[number];
export type WizardFields = Record<WizardField, string>;

/** The line each button under Must-haves adds. */
export const MUST_HAVES: Record<string, string> = {
  'Remote only': 'Remote only',
  'Near me': 'Within 30 miles of ',
  'Full-time': 'Full-time',
  'Minimum salary': 'Salary of at least $',
};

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
  if (!filled(person.search_profile) && !filled(person.search_requirements)) return 3;
  return null;
}

/** The draft goes only into fields that are empty and that the user hasn't typed in. */
export function applyDraft(current: WizardFields, draft: Partial<WizardFields>, touched: ReadonlySet<string>): WizardFields {
  const next = { ...current };
  for (const k of ['search_profile', 'search_roles'] as const) {
    if (!filled(current[k]) && !touched.has(k) && filled(draft[k])) next[k] = draft[k]!;
  }
  return next;
}

/** The text with one more list line, ready to be typed on. */
export function addLine(text: string, line: string): string {
  return `${text}${text && !text.endsWith('\n') ? '\n' : ''}- ${line}`;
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
