import { escapeHtml } from "../core/resume-html.js";
import { splitLinks } from "../shared/links.js";

/**
 * A run's JSONL transcript as a web page: one block per event, with its fields as indented text
 * and the web addresses as links. Nothing is left out, so it needs no knowledge of the providers'
 * event formats. The text comes from web pages, so all of it is escaped and scripts are off.
 */
export function transcriptPage(jsonl: string, title: string): string {
  const events = jsonl.split(/\r?\n/).filter((l) => l.trim()).map((line) => {
    let ev: any;
    try {
      ev = JSON.parse(line);
    } catch {}
    // Output that isn't JSON, or a line still being written.
    if (!ev || typeof ev !== "object") return `<section><pre>${linked(line)}</pre></section>`;
    const heading = [ev.type, ev.name ?? ev.item?.type ?? ev.subtype].filter((s) => typeof s === "string").join(" · ") || "event";
    return `<section><h2>${escapeHtml(heading)}</h2><pre>${linked(fields(ev, "").join("\n"))}</pre></section>`;
  });
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'">
<meta name="referrer" content="no-referrer">
<meta name="viewport" content="width=device-width">
<title>${escapeHtml(title)}</title>
<style>
:root { color-scheme: light dark; }
body { font: 15px/1.5 system-ui, sans-serif; max-width: 1000px; margin: 24px auto; padding: 0 16px; }
h1 { font-size: 22px; }
h2 { font-size: 14px; margin: 0 0 6px; }
section { border-top: 1px solid #8886; padding: 12px 0; }
pre { font: 13px/1.5 ui-monospace, Consolas, monospace; margin: 0; white-space: pre-wrap; overflow-wrap: anywhere; }
</style>
</head>
<body>
<h1>${escapeHtml(title)}</h1>
${events.join("\n") || "<p>Nothing has been recorded yet.</p>"}
</body>
</html>
`;
}

function linked(text: string): string {
  return splitLinks(text)
    .map((p) => (p.href ? `<a href="${escapeHtml(p.href)}" target="_blank" rel="noopener noreferrer">${escapeHtml(p.text)}</a>` : escapeHtml(p.text)))
    .join("");
}

/** An object's or array's fields as "name: value" lines, nested ones indented below their name. */
function fields(value: object, indent: string): string[] {
  const inner = `${indent}  `;
  return Object.entries(value).flatMap(([k, v]) => {
    const name = `${indent}${Array.isArray(value) ? "-" : `${k}:`}`;
    if (v && typeof v === "object") return Object.keys(v).length ? [name, ...fields(v, inner)] : [`${name} ${Array.isArray(v) ? "[]" : "{}"}`];
    const text = String(v);
    return text.includes("\n") ? [name, ...text.split(/\r?\n/).map((l) => inner + l)] : [`${name} ${text}`];
  });
}
