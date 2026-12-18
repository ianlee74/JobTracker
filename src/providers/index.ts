import { readConfig, type ProviderId } from "../core/config.js";
import { anthropic } from "./anthropic.js";
import { claudeCode } from "./claude-code.js";
import { codex } from "./codex.js";
import { openai } from "./openai.js";
import { ProviderError, type GenerateRequest, type Provider, type ProviderStatus } from "./types.js";

/**
 * The provider list: every AI feature uses the highest provider that is on and ready, and moves
 * down the list when one fails for a reason another provider can fix (not ready, signed out,
 * usage limit, overloaded). Any other failure (a refusal, a bad answer) is final.
 */
export const PROVIDERS: Record<ProviderId, Provider> = {
  anthropic,
  "claude-code": claudeCode,
  codex,
  openai,
};

const STATUS_TTL_MS = 60_000;
const statusCache = new Map<ProviderId, { at: number; status: ProviderStatus }>();
const lastError = new Map<ProviderId, string>();

export async function statusOf(id: ProviderId, fresh = false): Promise<ProviderStatus> {
  const c = statusCache.get(id);
  if (!fresh && c && Date.now() - c.at < STATUS_TTL_MS) return c.status;
  let status: ProviderStatus;
  try {
    status = await PROVIDERS[id].status();
  } catch (err) {
    status = { ready: false, detail: `Couldn't check: ${err.message}` };
  }
  statusCache.set(id, { at: Date.now(), status });
  return status;
}

export function forgetStatus(id?: ProviderId) {
  if (id) statusCache.delete(id);
  else statusCache.clear();
}

/** A skill's model applies only to the providers it belongs to (Claude model ids). */
function modelFor(p: Provider, chosen: string, skillModel?: string): string {
  if (skillModel && /^claude-/.test(skillModel) && (p.id === "anthropic" || p.id === "claude-code")) return skillModel;
  if (skillModel) console.error(`[ai] ${p.title} doesn't use the skill's model ${skillModel}; using ${chosen || "its default"}.`);
  return chosen;
}

/** Everything Settings and the "AI not configured" states need. */
export async function aiStatus(fresh = false) {
  const { providers } = readConfig();
  const rows = await Promise.all(
    providers.map(async (e) => {
      const p = PROVIDERS[e.id];
      const status = e.enabled ? await statusOf(e.id, fresh) : null;
      return { id: e.id, title: p.title, enabled: e.enabled, model: e.model, defaultModel: p.defaultModel, status, lastError: lastError.get(e.id) ?? null };
    }),
  );
  const active = rows.find((r) => r.enabled && r.status?.ready)?.id ?? null;
  return { providers: rows, active, ready: !!active };
}

export async function aiReady(): Promise<boolean> {
  return (await aiStatus()).ready;
}

export class NotConfiguredError extends Error {
  constructor(tried: string[]) {
    super(
      tried.length
        ? `No AI provider could do it. ${tried.join(" ")} Check Settings → AI.`
        : "AI isn't configured. Turn on a provider in Settings → AI.",
    );
  }
}

/** One-shot generation (documents, research, interview questions, email) down the list. */
export async function generate(req: GenerateRequest): Promise<{ text: string; provider: ProviderId; model: string }> {
  const { providers } = readConfig();
  const tried: string[] = [];
  for (const e of providers) {
    if (!e.enabled) continue;
    const p = PROVIDERS[e.id];
    const status = await statusOf(e.id);
    if (!status.ready) {
      tried.push(`${p.title}: ${status.detail}`);
      continue;
    }
    const model = modelFor(p, e.model || p.defaultModel, req.skillModel);
    try {
      const r = await p.generate(req, model);
      lastError.delete(e.id);
      return { text: r.text, provider: e.id, model: r.model };
    } catch (err) {
      lastError.set(e.id, err.message);
      if (!(err instanceof ProviderError)) throw err;
      console.error(`[ai] ${p.title} failed (${err.code}): ${err.message}; trying the next provider.`);
      if (err.code === "signed_out" || err.code === "not_ready") forgetStatus(e.id);
      tried.push(`${p.title}: ${err.message}`);
    }
  }
  throw new NotConfiguredError(tried);
}

export { ProviderError };
export type { GenerateRequest };
