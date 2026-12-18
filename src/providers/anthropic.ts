import Anthropic from "@anthropic-ai/sdk";
import { getSecret } from "../core/secrets.js";
import { ProviderError, type GenerateRequest, type Provider } from "./types.js";

/**
 * Anthropic API key: the Messages API, as the old server used it. The key is the one saved in
 * Settings, else ANTHROPIC_API_KEY from the environment.
 */
export const DEFAULT_MODEL = "claude-opus-5-5";

async function key(): Promise<{ key: string; source: "saved" | "environment" } | null> {
  const saved = await getSecret("anthropic");
  if (saved) return { key: saved, source: "saved" };
  if (process.env.ANTHROPIC_API_KEY) return { key: process.env.ANTHROPIC_API_KEY, source: "environment" };
  return null;
}

let cached: { key: string; client: Anthropic } | null = null;
async function client(): Promise<Anthropic> {
  const k = await key();
  if (!k) throw new ProviderError("not_ready", "No Anthropic API key is saved.");
  if (cached?.key !== k.key) cached = { key: k.key, client: new Anthropic({ apiKey: k.key }) };
  return cached.client;
}

const isAuth = (err: any) => err instanceof Anthropic.AuthenticationError || /resolve authentication/i.test(err?.message ?? "");

// Status is checked with a free models-list call, cached per key.
let statusCache: { key: string; ok: boolean; detail: string } | null = null;

export const anthropic: Provider = {
  id: "anthropic",
  title: "Anthropic API key",
  defaultModel: DEFAULT_MODEL,

  async status() {
    const k = await key();
    if (!k) return { ready: false, detail: "No API key saved." };
    if (statusCache?.key !== k.key) {
      try {
        await (await client()).models.list({ limit: 1 });
        statusCache = { key: k.key, ok: true, detail: "Key works." };
      } catch (err) {
        // Offline or a 5xx shouldn't claim the key is bad.
        statusCache = isAuth(err) ? { key: k.key, ok: false, detail: "The key was refused." } : { key: k.key, ok: true, detail: `Key saved (couldn't check: ${err.message})` };
      }
    }
    return { ready: statusCache.ok, detail: statusCache.detail, keySource: k.source };
  },

  async models() {
    try {
      const out: string[] = [];
      for await (const m of (await client()).models.list({ limit: 100 })) out.push(m.id);
      return out;
    } catch {
      return [];
    }
  },

  // One Messages API call; returns the response text. Streams to avoid HTTP timeouts on long
  // generations, and continues through pause_turn (web_fetch / web_search).
  async generate(req: GenerateRequest, model: string) {
    const api = await client();
    const messages: any[] = [{ role: "user", content: [...req.blocks, { type: "text", text: req.instruction }] }];
    // Server-side fallback keeps generation alive when the primary model is overloaded, but not
    // every model supports the parameter (the API 400s): drop it for this call and retry.
    let useFallback = true;
    for (let attempt = 0; attempt < 5; attempt++) {
      let response: any;
      try {
        response = await api.beta.messages
          .stream({
            model,
            max_tokens: 64000,
            ...(useFallback ? { betas: ["server-side-fallback-2026-06-01"], fallbacks: [{ model: "claude-opus-4-8" }] } : {}),
            system: [{ type: "text", text: req.system, cache_control: { type: "ephemeral" } }],
            ...(req.anthropicTools ? { tools: req.anthropicTools } : {}),
            messages,
          } as any)
          .finalMessage();
      } catch (err) {
        if (isAuth(err)) throw new ProviderError("signed_out", "The Anthropic API key was refused.");
        if (useFallback && err.status === 400 && /fallback/i.test(err.message)) {
          useFallback = false;
          continue;
        }
        if (err.status === 429) throw new ProviderError("usage_limit", `Anthropic API rate or spend limit: ${err.message}`);
        if (err.status === 529 || err.status === 503) throw new ProviderError("overloaded", `The Anthropic API is overloaded: ${err.message}`);
        throw err;
      }
      if (response.stop_reason === "pause_turn") {
        messages.push({ role: "assistant", content: response.content });
        continue;
      }
      if (response.stop_reason === "refusal") {
        throw new Error(`Claude declined ${req.what}${response.stop_details?.explanation ? `: ${response.stop_details.explanation}` : "."}`);
      }
      if (response.stop_reason === "max_tokens") throw new Error("Generation ran out of output tokens before finishing.");
      const text = response.content
        .filter((b: any) => b.type === "text")
        .map((b: any) => b.text)
        .join("\n")
        .trim();
      if (!text) throw new Error("The API returned an empty response.");
      return { text, model: response.model ?? model };
    }
    throw new Error("Generation did not finish (too many paused turns).");
  },
};

/** A job search run: a tool loop with JobTracker's tools in-process and the web server tools. */
export async function anthropicRun(req: import("./types.js").RunRequest, model: string) {
  const { runTools, transcript } = await import("./agent-api.js");
  const { toolLine } = await import("./agent-cli.js");
  const api = await client();
  const log = transcript(req.transcriptPath);
  const t = await runTools(req.runId);
  try {
    const tools: any[] = [
      ...t.tools.map((x) => ({ name: x.name, description: x.description ?? "", input_schema: x.inputSchema })),
      { type: "web_search_20260209", name: "web_search", max_uses: 60 },
      { type: "web_fetch_20260209", name: "web_fetch", max_uses: 60 },
    ];
    tools[tools.length - 1].cache_control = { type: "ephemeral" };
    const messages: any[] = [{ role: "user", content: req.prompt }];
    for (let turn = 0; turn < 300; turn++) {
      if (req.signal.aborted) throw new Error("aborted");
      let response: any;
      try {
        response = await api.beta.messages
          .stream({ model, max_tokens: 32000, system: [{ type: "text", text: req.system, cache_control: { type: "ephemeral" } }], tools, messages } as any, { signal: req.signal })
          .finalMessage();
      } catch (err) {
        if (req.signal.aborted) throw new Error("aborted");
        if (isAuth(err)) throw new ProviderError("signed_out", "The Anthropic API key was refused.");
        if (err.status === 429) throw new ProviderError("usage_limit", `Anthropic API rate or spend limit: ${err.message}`);
        if (err.status === 529 || err.status === 503) throw new ProviderError("overloaded", `The Anthropic API is overloaded: ${err.message}`);
        throw err;
      }
      log({ type: "assistant", message: response });
      messages.push({ role: "assistant", content: response.content });
      for (const b of response.content) if (b.type === "server_tool_use" || b.type === "tool_use") req.onProgress?.(toolLine(b.name));
      if (response.stop_reason === "pause_turn") continue;
      if (response.stop_reason === "refusal") throw new Error("Claude declined to run this search.");
      const uses = response.content.filter((b: any) => b.type === "tool_use");
      if (response.stop_reason === "tool_use" && uses.length) {
        const results: any[] = [];
        for (const u of uses) {
          const r = await t.call(u.name, u.input);
          log({ type: "tool_result", name: u.name, isError: r.isError, text: r.text.slice(0, 4000) });
          results.push({ type: "tool_result", tool_use_id: u.id, content: r.text.slice(0, 100_000), is_error: r.isError });
        }
        messages.push({ role: "user", content: results });
        continue;
      }
      const text = response.content.filter((b: any) => b.type === "text").map((b: any) => b.text).join("\n").trim();
      return { text, model: response.model ?? model };
    }
    throw new Error("The search used too many turns and was stopped.");
  } finally {
    await t.close();
  }
}
