// Pure helpers for the window chrome (title bar, rail) and the Settings section pages. No React
// and no DOM, so the unit tests (node) can load them.

export type RailMode = 'full' | 'icons';

export const RAIL_MODE_KEY = 'jt.railMode';
export const RAIL_HIDDEN_KEY = 'jt.railHidden';

/** The stored rail mode; anything missing or unknown is the full rail. */
export function parseRailMode(value: string | null | undefined): RailMode {
  return value === 'icons' ? 'icons' : 'full';
}

/** The stored "rail hidden" flag; only '1' or 'true' hide it. */
export function parseRailHidden(value: string | null | undefined): boolean {
  return value === '1' || value === 'true';
}

export type SettingsSectionId = 'profile' | 'job-search' | 'resume' | 'applying' | 'email' | 'ai' | 'mcp' | 'skills' | 'data' | 'app';

export interface SettingsSection {
  id: SettingsSectionId;
  label: string;
  group: 'person' | 'app';
}

/** The Settings pages, in the order the section list shows them. */
export const SETTINGS_SECTIONS: readonly SettingsSection[] = [
  { id: 'profile', label: 'Profile', group: 'person' },
  { id: 'job-search', label: 'Job search', group: 'person' },
  { id: 'resume', label: 'Resume & documents', group: 'person' },
  { id: 'applying', label: 'Applying', group: 'person' },
  { id: 'email', label: 'Email', group: 'person' },
  { id: 'ai', label: 'AI', group: 'app' },
  { id: 'mcp', label: 'MCP connections', group: 'app' },
  { id: 'skills', label: 'Skills', group: 'app' },
  { id: 'data', label: 'Data', group: 'app' },
  { id: 'app', label: 'App', group: 'app' },
];

/** The sections that can be shown: person sections need a selected person. */
export function settingsSectionsFor(hasPerson: boolean): SettingsSection[] {
  return SETTINGS_SECTIONS.filter(s => hasPerson || s.group !== 'person');
}

/** Where the gear opens Settings. */
export function defaultSettingsSection(hasPerson: boolean): SettingsSectionId {
  return hasPerson ? 'profile' : 'ai';
}

/** A requested section, or the default when it's unknown or can't be shown. */
export function resolveSettingsSection(requested: string | null | undefined, hasPerson: boolean): SettingsSectionId {
  const found = settingsSectionsFor(hasPerson).find(s => s.id === requested);
  return found ? found.id : defaultSettingsSection(hasPerson);
}

/** Empty is valid (the email is optional); otherwise the x@y.z shape with no spaces. */
export function isValidEmail(value: string | null | undefined): boolean {
  const v = (value || '').trim();
  return v === '' || /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v);
}

/** The title bar's Update button, for an update that is ready (UpdateState in src/main/updater.ts). */
export function updateButton(u: { version: string; waitingFor?: 'search' | 'assistant' }): { label: string; title: string } {
  if (u.waitingFor === 'search') return { label: 'Update after search…', title: 'Installs when the running search finishes.' };
  if (u.waitingFor === 'assistant') return { label: 'Update after Assistant…', title: 'Installs when the Assistant is done. If it is asking you something, answer it first.' };
  return { label: `Update to ${u.version}`, title: `Restart into JobTracker ${u.version}` };
}
