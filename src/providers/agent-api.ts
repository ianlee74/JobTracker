import fs from "node:fs";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { createMcpServer } from "../core/mcp-tools.js";

/**
 * JobTracker's MCP tools for one search run, served in this process (the API-key providers
 * call them as client or function tools). The same server the CLIs reach with
 * `--mcp --search-run`, so the withheld tools and the job cap apply the same way.
 */
export async function runTools(runId: number) {
  const server = createMcpServer({ searchRunId: runId });
  const [a, b] = InMemoryTransport.createLinkedPair();
  await server.connect(a);
  const client = new Client({ name: "jobtracker-search", version: "1" });
  await client.connect(b);
  const { tools } = await client.listTools();
  return {
    tools,
    async call(name: string, args: unknown): Promise<{ text: string; isError: boolean }> {
      try {
        const r: any = await client.callTool({ name, arguments: (args ?? {}) as Record<string, unknown> });
        const text = (r.content ?? []).map((c: any) => (c.type === "text" ? c.text : JSON.stringify(c))).join("\n");
        return { text, isError: !!r.isError };
      } catch (err) {
        return { text: `Error: ${err.message}`, isError: true };
      }
    },
    async close() {
      await client.close().catch(() => {});
      await server.close().catch(() => {});
    },
  };
}

/** Appends one event to a run's JSONL transcript. */
export function transcript(file: string) {
  return (ev: unknown) => fs.appendFileSync(file, JSON.stringify(ev) + "\n");
}

/** Plain text of a web page, for the OpenAI fetch tool. */
export async function fetchText(url: string, signal: AbortSignal): Promise<string> {
  if (!/^https?:\/\//i.test(url)) return "Error: only http(s) URLs can be fetched.";
  const res = await fetch(url, { signal, redirect: "follow", headers: { "user-agent": "Mozilla/5.0 (JobTracker job search)" } });
  const type = res.headers.get("content-type") ?? "";
  let text = await res.text();
  if (/html/i.test(type)) {
    text = text
      .replace(/<script[\s\S]*?<\/script>|<style[\s\S]*?<\/style>|<noscript[\s\S]*?<\/noscript>/gi, " ")
      .replace(/<(br|\/p|\/div|\/li|\/h\d|\/tr)[^>]*>/gi, "\n")
      .replace(/<[^>]+>/g, " ")
      .replace(/&nbsp;/g, " ").replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&#39;|&apos;/g, "'").replace(/&quot;/g, '"')
      .replace(/[ \t]+/g, " ").replace(/\n\s*\n+/g, "\n\n");
  }
  return `HTTP ${res.status} ${url}\n\n${text.trim().slice(0, 60_000)}`;
}
