import OpenAI from "openai";
import { getSecret } from "../core/secrets.js";
import { pdfText, webNote } from "./text.js";
import { ProviderError, type GenerateRequest, type Provider } from "./types.js";

/**
 * OpenAI API key: the Responses API, with its web_search tool. The key is the one saved in
 * Settings, else OPENAI_API_KEY from the environment.
 */
async function key(): Promise<{ key: string; source: "saved" | "environment" } | null> {
  const saved = await getSecret("openai");
  if (saved) return { key: saved, source: "saved" };
  if (process.env.OPENAI_API_KEY) return { key: process.env.OPENAI_API_KEY, source: "environment" };
  return null;
}

let cached: { key: string; client: OpenAI } | null = null;
async function client(): Promise<OpenAI> {
  const k = await key();
  if (!k) throw new ProviderError("not_ready", "No OpenAI API key is saved.");
  if (cached?.key !== k.key) cached = { key: k.key, client: new OpenAI({ apiKey: k.key }) };
  return cached.client;
}

let statusCache: { key: string; ok: boolean; detail: string } | null = null;
let modelCache: { key: string; list: string[] } | null = null;

/** The newest plain GPT model the key can use (gpt-N or gpt-N.M, no suffix), for "default". */
export function newestGpt(ids: string[]): string | undefined {
  const plain = ids.filter((id) => /^gpt-\d+(\.\d+)?$/.test(id));
  return plain.sort((a, b) => b.localeCompare(a, "en", { numeric: true }))[0];
}

async function listModels(): Promise<string[]> {
  const k = await key();
  if (!k) return [];
  if (modelCache?.key === k.key) return modelCache.list;
  const list: string[] = [];
  for await (const m of (await client()).models.list()) list.push(m.id);
  modelCache = { key: k.key, list: list.sort() };
  return modelCache.list;
}

export const openai: Provider = {
  id: "openai",
  title: "OpenAI API key",
  defaultModel: "",

  async status() {
    const k = await key();
    if (!k) return { ready: false, detail: "No API key saved." };
    if (statusCache?.key !== k.key) {
      try {
        await listModels();
        statusCache = { key: k.key, ok: true, detail: "Key works." };
      } catch (err) {
        statusCache = err?.status === 401 ? { key: k.key, ok: false, detail: "The key was refused." } : { key: k.key, ok: true, detail: `Key saved (couldn't check: ${err.message})` };
      }
    }
    return { ready: statusCache.ok, detail: statusCache.detail, keySource: k.source };
  },

  async models() {
    try {
      return (await listModels()).filter((id) => /^(gpt|o\d)/.test(id));
    } catch {
      return [];
    }
  },

  async generate(req: GenerateRequest, model: string) {
    const api = await client();
    const use = model || newestGpt(await listModels().catch(() => [])) || "gpt-5";
    const content: any[] = [];
    for (const b of req.blocks) {
      if (b.type === "text") content.push({ type: "input_text", text: b.text });
      else if (b.source.media_type === "application/pdf") content.push({ type: "input_file", filename: "document.pdf", file_data: `data:application/pdf;base64,${b.source.data}` });
      else content.push({ type: "input_text", text: await pdfText(b.source.data) });
    }
    content.push({ type: "input_text", text: req.instruction });
    try {
      const r: any = await api.responses.create({
        model: use,
        instructions: req.system + webNote(req.web),
        input: [{ role: "user", content }],
        ...(req.web !== "none" ? { tools: [{ type: "web_search" }] } : {}),
      } as any);
      const text = String(r.output_text ?? "").trim();
      if (r.status === "incomplete") throw new Error(`Generation stopped early (${r.incomplete_details?.reason ?? "incomplete"}).`);
      if (!text) throw new Error("The OpenAI API returned an empty response.");
      return { text, model: r.model ?? use };
    } catch (err) {
      if (err?.status === 401) throw new ProviderError("signed_out", "The OpenAI API key was refused.");
      if (err?.status === 429) throw new ProviderError("usage_limit", `OpenAI API rate or quota limit: ${err.message}`);
      if (err?.status === 503) throw new ProviderError("overloaded", `The OpenAI API is overloaded: ${err.message}`);
      throw err;
    }
  },
};
