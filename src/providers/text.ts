import type { Block } from "./types.js";

/**
 * Blocks as plain text, for providers that take one prompt (the CLIs): text as it is, PDFs as
 * their extracted text.
 */
export async function blocksAsText(blocks: Block[]): Promise<string> {
  const out: string[] = [];
  for (const b of blocks) {
    if (b.type === "text") out.push(b.text);
    else if (b.type === "document" && b.source.media_type === "application/pdf") out.push(`(PDF, text extracted)\n\n${await pdfText(b.source.data)}`);
  }
  return out.join("\n\n---\n\n");
}

export async function pdfText(base64: string): Promise<string> {
  const { extractText, getDocumentProxy } = await import("unpdf");
  const pdf = await getDocumentProxy(new Uint8Array(Buffer.from(base64, "base64")));
  const { text } = await extractText(pdf, { mergePages: true });
  return String(text).slice(0, 300_000);
}

export function webNote(web: "none" | "fetch" | "search"): string {
  if (web === "fetch") return "\n\nYou may fetch the posting's URL (and pages it links to) to read it. Don't use the web for anything else.";
  if (web === "search") return "\n\nUse web search as needed.";
  return "";
}
