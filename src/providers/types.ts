import type { ProviderId } from "../core/config.js";

/**
 * Content for a one-shot generation. Blocks use the Anthropic Messages shape (text, and PDF
 * `document` blocks with base64 data) because that's what core builds; the Anthropic provider
 * sends them as they are and the others convert them (text.ts).
 */
export type Block =
  | { type: "text"; text: string; cache_control?: unknown }
  | { type: "document"; source: { type: "base64"; media_type: string; data: string }; cache_control?: unknown };

export interface GenerateRequest {
  system: string;
  blocks: Block[];
  instruction: string;
  /** Web access the task needs: reading the posting's URL, or searching the web. */
  web: "none" | "fetch" | "search";
  webUses: number;
  /** The model a skill names (`model:` frontmatter); used only by providers it belongs to. */
  skillModel?: string;
  /** For refusal messages: "to generate this document". */
  what: string;
  /** The original Anthropic server tools, for the Anthropic provider. */
  anthropicTools?: unknown[];
}

export interface ProviderStatus {
  ready: boolean;
  detail: string;
  /** For API keys: where the key comes from. */
  keySource?: "saved" | "environment";
  installSteps?: string[];
  installUrl?: string;
}

/** Why a provider couldn't do it. Only these make the app try the next provider. */
export type FailCode = "not_ready" | "signed_out" | "usage_limit" | "overloaded";

export class ProviderError extends Error {
  constructor(
    readonly code: FailCode,
    message: string,
  ) {
    super(message);
  }
}

export interface Provider {
  id: ProviderId;
  title: string;
  defaultModel: string;
  status(): Promise<ProviderStatus>;
  /** Models to offer in Settings; [] when they can't be listed (free text then). */
  models(): Promise<string[]>;
  generate(req: GenerateRequest, model: string): Promise<{ text: string; model: string }>;
}
