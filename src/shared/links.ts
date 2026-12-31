export interface TextPart {
  text: string;
  /** Set when this part is a web address. */
  href?: string;
}

// A backslash ends an address too: transcripts hold JSON inside strings, where \n or \" follows one.
const URL_RE = /\bhttps?:\/\/[^\s<>"'`\\{}|^]+/gi;

const count = (s: string, c: string) => s.split(c).length - 1;

/** Drops what belongs to the sentence around an address: punctuation and unmatched brackets. */
function trimUrl(url: string): string {
  for (;;) {
    const last = url.at(-1)!;
    const open = last === ")" ? "(" : last === "]" ? "[" : "";
    if (open ? count(url, last) > count(url, open) : /[.,;:!?*_~]/.test(last)) url = url.slice(0, -1);
    else return url;
  }
}

/** Splits text into plain parts and the http(s) addresses in it. The parts join back to the text. */
export function splitLinks(text: string): TextPart[] {
  const parts: TextPart[] = [];
  let last = 0;
  for (const m of text.matchAll(URL_RE)) {
    const url = trimUrl(m[0]);
    if (!URL.canParse(url)) continue;
    if (m.index > last) parts.push({ text: text.slice(last, m.index) });
    parts.push({ text: url, href: url });
    last = m.index + url.length;
  }
  if (last < text.length) parts.push({ text: text.slice(last) });
  return parts;
}
