/**
 * Reading a web page the way a browser shows it. Many job boards send an empty page and fill it in
 * with scripts, so a plain request sees no jobs. That takes Electron's browser engine: as with PDF
 * printing (pdf-print.ts), the running process installs the way to reach it. The window's main
 * process reads pages itself; the plain-Node MCP child asks its Electron parent.
 *
 * Nothing here or in main/page-reader.ts may know a particular site.
 */
export interface PageRequest {
  url: string;
  /** Typed into the page's own search box, then Enter. */
  search?: string;
  /** Visible labels to click, in order: a filter, "Next", "Show more". */
  click?: string[];
}

export interface PageResult {
  /** Where the page ended up; a search or filter often shows in it. */
  url: string;
  title: string;
  /** HTTP status of the page; 0 when it never answered. */
  status: number;
  /** What the page shows, each link followed by its address in parentheses. */
  text: string;
  /** Labels that can be passed to `click`. */
  controls: string[];
  /** What went wrong or was left undone, for the reader. */
  notes: string[];
}
type Reader = (req: PageRequest) => Promise<PageResult>;

let reader: Reader = async () => {
  throw new Error('Pages can only be opened in a browser from the JobTracker app.');
};

export function setPageReader(fn: Reader) {
  reader = fn;
}

export function readWebPage(req: PageRequest): Promise<PageResult> {
  return reader(req);
}

export const PAGE_TEXT_LIMIT = 30_000;

/** The result as the text an AI model reads, one part of a long page at a time. */
export function formatPage(page: PageResult, offset = 0): string {
  const end = Math.min(page.text.length, offset + PAGE_TEXT_LIMIT);
  const notes = [...page.notes];
  if (end < page.text.length) notes.push(`The page is longer than this. Call again with offset ${end} for the next part.`);
  if (!page.text.trim()) notes.push('The page shows no text.');
  return [
    `URL: ${page.url}`,
    `Title: ${page.title}`,
    `HTTP status: ${page.status || 'no answer'}`,
    ...notes.map((n) => `Note: ${n}`),
    '',
    `Text (characters ${Math.min(offset, end)}-${end} of ${page.text.length}):`,
    page.text.slice(offset, end),
    ...(page.controls.length ? ['', `Can be clicked: ${page.controls.join(' | ')}`] : []),
  ].join('\n');
}

/** Labels never clicked: reading a page must not apply, sign in, send or save anything. */
const ACTS = /\b(apply|applying|submit|send|sign[ -]?(in|up|out)|log[ -]?(in|out)|register|create (an )?account|upload|attach|save|delete|remove|buy|pay|subscribe|join|accept|agree|allow|share|follow|alerts?|cart|favou?rite|bookmark)\b/i;
/** "Apply filters" only narrows what is shown. */
const NARROWS = /^(apply|save) (all )?filters?$/i;

export function mayClick(label: string): boolean {
  const l = label.trim();
  return NARROWS.test(l) || !ACTS.test(l);
}

/** Whether an address is this computer or its local network, which a page reader must not reach. */
export function isPrivateAddress(host: string): boolean {
  const h = host.toLowerCase().replace(/^\[|\]$/g, '').replace(/\.$/, '');
  if (h === 'localhost' || /\.(localhost|local|internal|lan|home\.arpa)$/.test(h)) return true;
  const mapped = h.match(/^::ffff:(?:(\d+\.\d+\.\d+\.\d+)|([0-9a-f]{1,4}):([0-9a-f]{1,4}))$/);
  if (mapped) {
    if (mapped[1]) return isPrivateAddress(mapped[1]);
    const [hi, lo] = [parseInt(mapped[2]!, 16), parseInt(mapped[3]!, 16)];
    return isPrivateAddress(`${hi >> 8}.${hi & 255}.${lo >> 8}.${lo & 255}`);
  }
  if (h.includes(':')) return h === '::' || h === '::1' || /^f[cd]/.test(h) || /^fe[89ab]/.test(h);
  const m = h.match(/^(\d+)\.(\d+)\.\d+\.\d+$/);
  if (!m) return false;
  const [a, b] = [Number(m[1]), Number(m[2])];
  return a === 0 || a === 10 || a === 127 || (a === 100 && b >= 64 && b < 128) || (a === 169 && b === 254) || (a === 172 && b >= 16 && b < 32) || (a === 192 && b === 168) || a >= 224;
}
