import fs from "node:fs";
import path from "node:path";

/** Claude Desktop's config: what Connect would write, and the write itself (keeps a .bak copy). */
export type McpEntry = { command: string; args: string[] };

export function previewDesktopConfig(file: string, want: McpEntry) {
  let before: any = {};
  if (fs.existsSync(file)) {
    const text = fs.readFileSync(file, "utf8");
    try {
      before = text.trim() ? JSON.parse(text) : {};
    } catch (err) {
      throw new Error(`${file} isn't valid JSON (${err.message}); fix it in Claude Desktop first. Nothing was written.`);
    }
  }
  const after = { ...before, mcpServers: { ...(before.mcpServers ?? {}), jobtracker: want } };
  return { file, before: before.mcpServers?.jobtracker ?? null, after: want, text: JSON.stringify(after, null, 2) };
}

export function writeDesktopConfig(file: string, want: McpEntry) {
  const { text } = previewDesktopConfig(file, want);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  if (fs.existsSync(file)) fs.copyFileSync(file, `${file}.bak`);
  fs.writeFileSync(file, text + "\n");
}
