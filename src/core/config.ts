import fs from "node:fs";
import path from "node:path";
import { files } from "./paths.js";

/**
 * `<home>/config.json`: app-wide settings that aren't per person. Read on every use (it is
 * tiny), so the window, the MCP child and headless searches always agree.
 */
export type ProviderId = "claude-code" | "codex" | "anthropic" | "openai";

export interface ProviderEntry {
  id: ProviderId;
  enabled: boolean;
  model: string; // '' = the provider's default
}

export interface AppConfig {
  providers: ProviderEntry[];
  [key: string]: unknown;
}

export const PROVIDER_IDS: ProviderId[] = ["claude-code", "codex", "anthropic", "openai"];

/** First run: API key first, as the old server used, then the subscriptions, all on. */
const DEFAULT_PROVIDERS: ProviderEntry[] = [
  { id: "anthropic", enabled: true, model: "" },
  { id: "claude-code", enabled: true, model: "" },
  { id: "codex", enabled: true, model: "" },
  { id: "openai", enabled: true, model: "" },
];

/** The list with every provider exactly once, in the saved order, unknown ids dropped. */
export function normalizeProviders(list: unknown): ProviderEntry[] {
  const out: ProviderEntry[] = [];
  for (const p of Array.isArray(list) ? list : []) {
    if (!p || !PROVIDER_IDS.includes(p.id) || out.some((o) => o.id === p.id)) continue;
    out.push({ id: p.id, enabled: p.enabled !== false, model: typeof p.model === "string" ? p.model.trim() : "" });
  }
  for (const d of DEFAULT_PROVIDERS) if (!out.some((o) => o.id === d.id)) out.push({ ...d });
  return out;
}

/** The window theme. 'system' follows Windows' light/dark setting, live. */
export type ThemePreference = "system" | "light" | "dark";
export const THEMES: ThemePreference[] = ["system", "light", "dark"];
export const DEFAULT_THEME: ThemePreference = "system";

/** A saved or requested theme, with anything unknown (or missing) meaning the default. */
export function normalizeTheme(value: unknown): ThemePreference {
  return THEMES.includes(value as ThemePreference) ? (value as ThemePreference) : DEFAULT_THEME;
}

export function readConfig(): AppConfig {
  let raw: any = {};
  try {
    raw = JSON.parse(fs.readFileSync(files.config(), "utf8"));
  } catch {}
  return { ...raw, providers: normalizeProviders(raw.providers) };
}

export function writeConfig(patch: Partial<AppConfig>): AppConfig {
  const next = { ...readConfig(), ...patch };
  next.providers = normalizeProviders(next.providers);
  const file = files.config();
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(`${file}.tmp`, JSON.stringify(next, null, 2));
  fs.renameSync(`${file}.tmp`, file);
  return next;
}

/** Whether Claude may run code it writes on application pages; undefined until the person is asked. */
export function pageCodeAllowed(): boolean | undefined {
  const v = readConfig().allowPageCode;
  return typeof v === "boolean" ? v : undefined;
}
