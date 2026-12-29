import type { Block, Border, Icon, PageContent, Para, Run, Underline } from './resume-html.js';
import { ICON } from './pdf-icons.js';
import { readPdfLayout, takeHeaders, toLines } from './pdf-layout.js';
import type { Box, Glyph, HeaderLine, Look, Page, PdfLayout, Rule, TextLine } from './pdf-types.js';

/**
 * A PDF resume as a document that can be rewritten. The PDF says where each character sits; this
 * works out the paragraphs, bullets, tabs, columns, spacing, borders and shading that put them
 * there.
 */
export async function pdfToContent(data: Uint8Array): Promise<PageContent> {
  return layoutToContent(await readPdfLayout(data));
}

/** Where a block starts or ends. */
interface Spot { page: number; y: number }
interface Region { left: number; right: number }
interface Piece { text: string; look: Look; x0: number; x1: number; link?: string; underline?: Underline; shade?: Box; tracking: number; icon?: Icon }
interface Row {
  page: number; y: number; x0: number; x1: number;
  /** The baseline it ends on, when a date wrapped onto a line of its own. */
  end?: number;
  pieces: Piece[];
  bullet?: { char: string; look: Look; x: number; icon?: Icon };
  /** Tab stops, in the order the tabs appear in the text. */
  tabs: { x: number; align: 'left' | 'right' }[];
  shade?: Box;
  /** Rules drawn just above and below the text. */
  above?: Rule; below?: Rule;
}
interface Draft { rows: Row[]; para: Para; line: number }

const BULLET = /^[•◦▪■□●○‣⁃∙·➢➤►▸▶✓✔◆❖♦*–—-]$|^o$/;
const EDGE = 2.5;
const single = (l: Look) => (l.ascent + l.descent) * l.size;
const mostly = <T>(items: T[], key: (t: T) => string | number, weight: (t: T) => number = () => 1): T | undefined => {
  const sums = new Map<string | number, { n: number; item: T }>();
  for (const item of items) {
    const s = sums.get(key(item)) ?? { n: 0, item };
    s.n += weight(item);
    sums.set(key(item), s);
  }
  return [...sums.values()].sort((a, b) => b.n - a.n)[0]?.item;
};

export function layoutToContent(layout: PdfLayout): PageContent {
  const { header, footer } = takeHeaders(layout);
  const lines = layout.pages.map((p, i) => toLines(p.glyphs, i));
  const all = lines.flat();
  if (!all.length) throw new Error('it has no readable text');
  const first = layout.pages[0];
  const panels = findPanels(first);

  const span = (lines: TextLine[]): Region => {
    const left = Math.min(...lines.map((l) => l.x0));
    const reach = Math.max(...lines.map((l) => l.x1));
    // Text that never reaches the margin leaves it unknown; resumes are laid out evenly.
    return { left, right: first.width - left > reach && first.width - left - reach < 60 ? first.width - left : reach };
  };
  const bands = layout.pages.map((page, i) => findColumns(lines[i], page));
  // Pages may have margins of their own.
  const own = lines.map((l) => (l.length >= 8 ? span(l) : null));
  const differ = !panels.length && !bands.some(Boolean) && own.some((a) => a && own.some((b) => b && Math.abs(a.left - b.left) > 6 && Math.abs(a.right - b.right) > 6));
  const margins = differ ? own.map((r, i) => r ?? own.slice(0, i).reverse().find(Boolean) ?? own.find(Boolean)!) : null;
  const { left, right } = margins ? { left: Math.min(...margins.map((m) => m.left)), right: Math.max(...margins.map((m) => m.right)) } : span(all);
  const whole: Region = { left, right };
  let region = whole;

  const ctx = new Context(layout);
  const blocks: Block[] = [];
  let flow: Row[] = [];
  let at: Spot | null = null;
  let start: Spot | null = null;
  let newPage = false;
  const pageStarts = new Map<number, number>();
  const flush = () => {
    if (!flow.length) return;
    const made = ctx.paragraphs(flow, region);
    made.paras[0].before = ctx.gap(at, made.start);
    if (region !== whole) for (const p of made.paras) p.inset = { left: snap(region.left - left), right: snap(right - region.right) };
    if (newPage) {
      made.paras[0].newPage = true;
      pageStarts.set(made.start.page, made.start.y);
    }
    newPage = false;
    blocks.push(...made.paras);
    start ??= made.start;
    at = made.end;
    flow = [];
  };
  let open: { x: number; sides: [Row[], Row[]]; regions: [Region, Region]; width: number } | null = null;
  const close = () => {
    if (!open) return;
    const { x, sides, regions } = open;
    const made = sides.map((rows, i) => ctx.paragraphs(rows, regions[i]));
    const top = made[0].start.y < made[1].start.y || made[0].start.page < made[1].start.page ? made[0].start : made[1].start;
    for (const m of made) m.paras[0].before = ctx.gap(top, m.start);
    blocks.push({
      kind: 'columns', before: ctx.gap(at, top),
      cells: [
        { width: x - left, gap: x - regions[0].right, blocks: made[0].paras },
        { width: right - x, gap: 0, blocks: made[1].paras },
      ],
    });
    start ??= top;
    const [a, b] = made.map((m) => m.end);
    at = a.page > b.page || (a.page === b.page && a.y > b.y) ? a : b;
    open = null;
  };

  // How far down the fullest page goes.
  const depth = Math.max(...all.map((l) => l.y));
  layout.pages.forEach((page, i) => {
    const band = bands[i];
    // A page that ends early was ended on purpose, as was one before a change of margins.
    if (i && !open && lines[i].length && (margins ? margins[i].left !== margins[i - 1].left : endsEarly(lines[i - 1], lines[i], depth))) {
      flush();
      newPage = true;
    }
    region = margins?.[i] ?? whole;
    const inBand = (l: { y: number }) => !!band && l.y >= band.top && l.y <= band.bottom;
    for (const l of lines[i].filter((l) => !inBand(l) && (!band || l.y < band.top))) { close(); flow.push(ctx.row(l, region)); }
    if (!band) return;
    flush();
    const glyphs = page.glyphs.filter((g) => inBand({ y: g.y }));
    const parts = [glyphs.filter((g) => g.x0 < band.x - 1), glyphs.filter((g) => g.x0 >= band.x - 1)].map((g) => toLines(g, i));
    if (open && Math.abs((open as any).x - band.x) > 6) close();
    const spans = parts.map((p) => ({ left: Math.min(...p.map((l) => l.x0)), right: Math.max(...p.map((l) => l.x1)) }));
    open ??= {
      x: band.x, sides: [[], []],
      regions: [{ left, right: Math.max(spans[0].right, band.x - 12) }, { left: band.x, right }],
      width: page.width,
    };
    const table = open!;
    parts.forEach((p, side) => table.sides[side].push(...p.map((l) => ctx.row(l, table.regions[side]))));
    const after = lines[i].filter((l) => l.y > band.bottom);
    if (after.length) { close(); flow.push(...after.map((l) => ctx.row(l, whole))); }
  });
  close();
  flush();

  const looks = lines.map((l) => l[0]).filter(Boolean);
  const topOf = (l: TextLine) => l.y - Math.max(...l.glyphs.map((g) => g.look.ascent * g.look.size));
  const tops = looks.map((l) => {
    const shade = ctx.shadeOf(l, whole);
    return Math.max(0, Math.min(pageStarts.get(l.page) ?? topOf(l), shade ? shade.y0 : Infinity));
  });
  const firstTop = Math.max(0, (start as Spot | null)?.page === 0 ? (start as unknown as Spot).y : tops[0]);
  const top = tops.length > 1 ? Math.min(...tops.slice(1)) : firstTop > 14 ? firstTop : 36;
  const depths = lines.slice(0, -1).filter((l) => l.length).map((l) => first.height - l.at(-1)!.y - l.at(-1)!.glyphs[0].look.descent * l.at(-1)!.size);
  const bottom = Math.min(Math.max(top, 24), 72, ...depths);
  return {
    blocks,
    page: { width: first.width, height: first.height, top: Math.max(14, top), firstTop, right: first.width - right, bottom: Math.max(14, bottom), left },
    panels,
    pictures: (first.pictures ?? []).filter((p) => p.y + p.height < first.height * 0.4).map((p) => ({ ...p, y: p.y - firstTop })),
    header: header.map((h) => ctx.headerPara(h, whole, layout.pages.length)),
    footer: footer.map((h) => ctx.headerPara(h, whole, layout.pages.length)),
    pages: layout.pages.length,
    faces: layout.faces,
  };
}

/** Whether a page stops well before its foot, with room for the lines that start the next one. */
function endsEarly(page: TextLine[], next: TextLine[], depth: number): boolean {
  if (!page.length) return false;
  // A heading takes the lines after it along, so the first few move together.
  const need = next[Math.min(4, next.length - 1)].y - next[0].y + 3 * next[0].size;
  return depth - page.at(-1)!.y > Math.max(need, 90);
}

/** Fills as tall as the page: a background or a sidebar. */
function findPanels(page: Page): { from: number; to: number; color: string }[] {
  return page.boxes.filter((b) => tall(b, page) && !(b.color === 'FFFFFF' && b.x1 - b.x0 > page.width * 0.95))
    .map((b) => ({ from: Math.max(0, b.x0), to: Math.min(page.width, b.x1), color: b.color }));
}
const tall = (b: Box, page: Page) => b.y1 - b.y0 > page.height * 0.75;

/**
 * Two columns side by side: a run of lines where nothing crosses one gutter and text starts at
 * the same place right of it. Dates or places tabbed to the right margin are not a column.
 */
function findColumns(lines: TextLine[], page: Page): { x: number; top: number; bottom: number } | null {
  const starts: { x: number; y: number }[] = [];
  const parts = lines.map((line) => {
    const out: { x0: number; x1: number }[] = [];
    for (const g of line.glyphs) {
      if (g.text === ' ') continue;
      const last = out.at(-1);
      if (last && g.x0 - last.x1 < Math.max(8, line.size * 0.9)) last.x1 = Math.max(last.x1, g.x1);
      else out.push({ x0: g.x0, x1: g.x1 });
    }
    out.forEach((p) => starts.push({ x: p.x0, y: line.y }));
    return { line, out };
  });
  let best: { x: number; top: number; bottom: number; n: number } | null = null;
  const tried = new Set<number>();
  for (const { x } of starts.sort((a, b) => a.x - b.x)) {
    if (tried.has(Math.round(x)) || x < page.width * 0.15 || x > page.width * 0.8) continue;
    tried.add(Math.round(x));
    let run: typeof parts = [];
    const consider = () => {
      const rightSide = run.map((r) => r.out.filter((p) => p.x0 >= x - 1)).map((o, i) => ({ y: run[i].line.y, parts: o, shared: run[i].out.length > o.length })).filter((r) => r.parts.length);
      const leftSide = run.filter((r) => r.out.some((p) => p.x0 < x - 1));
      const aligned = rightSide.filter((r) => Math.abs(r.parts[0].x0 - x) < 1.5);
      if (aligned.length < 5 || leftSide.length < 5) return;
      const alone = rightSide.filter((r) => !r.shared).length / rightSide.length;
      const width = rightSide.reduce((n, r) => n + r.parts.at(-1)!.x1 - r.parts[0].x0, 0) / rightSide.length;
      if (alone < 0.25 && width < page.width * 0.25) return;
      // The band starts and ends where the right column does, or the left one if it runs longer.
      const n = rightSide.length + leftSide.length;
      if (!best || n > best.n + 2) best = { x, top: run[0].line.y - 0.01, bottom: run.at(-1)!.line.y + 0.01, n };
    };
    for (const p of parts) {
      if (p.out.some((o) => o.x0 < x - 1 && o.x1 > x - 7)) { consider(); run = []; } else run.push(p);
    }
    consider();
  }
  const found = best as { x: number; top: number; bottom: number } | null;
  if (!found) return null;
  // Lines that only use the left side, above and below the right column, are ordinary full lines.
  const { x } = found;
  const within = parts.filter((p) => p.line.y >= found.top && p.line.y <= found.bottom);
  const hasRight = (p: (typeof parts)[number]) => p.out.some((o) => o.x0 >= x - 1);
  const from = within.findIndex(hasRight);
  // Such as the first lines of a sidebar that starts a little higher.
  const start = within[from].line;
  const sidebar = findPanels(page).some((p) => (p.from < x && p.to < x + 2 && p.to > page.width * 0.1) || p.from > page.width * 0.3);
  const top = (sidebar ? found.top : within.find((p) => p.line.y > start.y - 1.5 * start.size)!.line.y) - 0.01;
  return { x, top, bottom: found.bottom };
}

class Context {
  /** Rules that ended up as a border or an underline. */
  private used = new Set<Rule>();
  private pitches: Map<string, number> | null = null;

  /** How many lines each icon starts. */
  private starts = new Map<string, number>();

  constructor(private layout: PdfLayout) {
    for (const { glyphs } of layout.pages) {
      for (const { icon, x0, y, look } of glyphs) {
        if (!icon || glyphs.some((g) => g.text !== ' ' && Math.abs(g.y - y) < 1 && g.x0 < x0 && x0 - g.x1 < 1.6 * look.size)) continue;
        this.starts.set(icon.src, (this.starts.get(icon.src) ?? 0) + 1);
      }
    }
  }

  /** An icon that marks list items, unlike one that labels a single phone number or address. */
  private iconBullet(ink: Glyph[]): boolean {
    return !!ink[0].icon && this.starts.get(ink[0].icon.src)! > 1 && !ink.slice(1).some((g) => g.icon);
  }

  /** The filled box that shades a whole line, rather than a few words of it. */
  shadeOf(line: TextLine, region: Region): Box | undefined {
    return this.boxesAt(line).filter((b) => b.x0 <= line.x0 + 1 && b.x1 >= line.x1 - 1 && (b.x1 - b.x0 > (region.right - region.left) * 0.85 || b.x1 - line.x1 > 30)).at(-1);
  }

  private boxesAt(line: TextLine): Box[] {
    const page = this.layout.pages[line.page];
    const middle = line.y - line.size * 0.3;
    return page.boxes.filter((b) => b.color !== 'FFFFFF' && b.y0 <= middle && b.y1 >= middle && !tall(b, page));
  }

  /** One line as styled pieces, with its bullet, tabs, shading and underlines told apart. */
  row(line: TextLine, region: Region): Row {
    const page = this.layout.pages[line.page];
    const ink = line.glyphs.filter((g) => g.text !== ' ');
    const row: Row = { page: line.page, y: line.y, x0: line.x0, x1: line.x1, pieces: [], tabs: [] };
    row.shade = this.shadeOf(line, region);
    const tight = this.boxesAt(line).filter((b) => b !== row.shade);

    let glyphs = line.glyphs;
    const next = glyphs.findIndex((g, i) => i > 0 && g.text !== ' ');
    if (next > 0 && this.iconBullet(ink)) {
      row.bullet = { char: ICON, look: ink[0].look, x: ink[0].x0, icon: ink[0].icon };
      glyphs = glyphs.slice(next);
      row.x0 = glyphs[0].x0;
    } else if (next > 0 && ink[0].text && BULLET.test(ink[0].text) && glyphs[next].x0 - glyphs[0].x1 > (/^[o*–—·-]$/.test(ink[0].text) ? 0.3 : 0.12) * line.size && (ink[0].text !== 'o' || /courier/i.test(ink[0].look.family))) {
      row.bullet = { char: ink[0].text, look: ink[0].look, x: ink[0].x0 };
      glyphs = glyphs.slice(next);
      row.x0 = glyphs[0].x0;
    }
    const boxOf = (g: Glyph) => tight.find((b) => (g.x0 + g.x1) / 2 >= b.x0 && (g.x0 + g.x1) / 2 <= b.x1);

    const rules = page.rules.filter((r) => r.y > line.y && r.y - line.y < line.size * 0.3 && r.x0 >= line.x0 - 2 && r.x1 <= line.x1 + 2 && r.width < line.size * 0.15);
    spreadLetters(glyphs);
    // How wide a space is in this line's text.
    const blank = (look: Look) => {
      const own = line.glyphs.find((g) => g.text === ' ' && g.x1 - g.x0 > 0.1 * g.look.size && g.look.size === look.size);
      return own ? own.x1 - own.x0 : 0.27 * look.size;
    };
    let last: Glyph | null = null;
    let spaces = 0;
    for (const g of glyphs) {
      if (g.text === ' ') { spaces++; continue; }
      const shade = boxOf(g);
      const before = last && boxOf(last);
      // Words on their own colored box are as far apart as the boxes are.
      const boxed = shade !== before;
      const gap = last ? (boxed && shade ? shade.x0 : g.x0) - (boxed && before ? before.x1 : last.x1) - g.tracking : 0;
      const em = Math.max(last?.look.size ?? 0, g.look.size);
      let lead = '';
      let iconSpace = 0;
      if (last && gap > 1.6 * em) {
        const rest = glyphs.slice(glyphs.indexOf(g));
        const far = rest.some((o, i) => i > 0 && o.text !== ' ' && o.x0 - rest.slice(0, i).filter((p) => p.text !== ' ').at(-1)!.x1 > 1.6 * em);
        const atEdge = !far && line.x1 > region.right - EDGE;
        row.tabs.push(atEdge ? { x: region.right, align: 'right' } : { x: boxed && shade ? shade.x0 : g.x0, align: 'left' });
        lead = '\t';
      } else if (last && boxed && gap > 0) lead = ' '.repeat(Math.max(1, Math.round(gap / (0.25 * em))));
      else if (last && (last.icon || g.icon)) {
        // Spaces for the text, and a margin on the icon for the rest of the distance.
        const wide = blank(g.icon ? last.look : g.look);
        const n = Math.max(0, Math.round(gap / wide));
        lead = ' '.repeat(n);
        const rest = quarter(gap - n * wide);
        const prev = row.pieces.at(-1)!;
        if (g.icon) iconSpace = rest;
        else if (prev.icon) prev.icon = { ...prev.icon, after: rest };
      }
      else if (last && (spaces || gap > 0.17 * em)) lead = ' '.repeat(Math.max(1, Math.min(spaces, 6)));
      const x = (g.x0 + g.x1) / 2;
      const rule = g.icon ? undefined : rules.find((r) => x >= r.x0 && x <= r.x1);
      if (rule) this.used.add(rule);
      const underline = rule && { width: quarter(rule.width), offset: quarter(rule.y - rule.width / 2 - line.y) };
      const { tracking } = g;
      const p = row.pieces.at(-1);
      if (p && !g.icon && p.look.key === g.look.key && p.link === g.link && !!p.underline === !!underline && p.shade === shade && p.tracking === tracking) {
        p.text += lead + g.text;
        p.x1 = g.x1;
      } else {
        if (!p && shade) row.x0 = Math.min(row.x0, shade.x0);
        // The space goes with the text before it; a tab with the text it positions.
        if (p && lead && lead !== '\t') {
          if (p.shade || (p.underline && !underline) || (p.link && p.link !== g.link)) row.pieces.push({ ...p, text: lead, shade: undefined, underline: undefined, link: undefined, icon: undefined });
          else p.text += lead;
          lead = '';
        }
        row.pieces.push({ text: lead + g.text, look: g.look, x0: g.x0, x1: g.x1, link: g.link, underline, shade, tracking, icon: g.icon && { ...g.icon, before: iconSpace } });
      }
      last = g;
      spaces = 0;
    }
    return row;
  }

  headerPara({ line, paged, page }: HeaderLine, region: Region, total: number): Para {
    const [draft] = this.drafts([this.row(line, region)], region);
    draft.para.before = 0;
    if (paged) {
      let done = false;
      for (const r of draft.para.runs) {
        r.text = r.text.replace(/\d+/g, (d) => {
          if (Number(d) === page && !done) { done = true; return '{PAGE}'; }
          return Number(d) === total ? '{NUMPAGES}' : d;
        });
      }
    }
    return draft.para;
  }

  /** The space from one block's end to the next one's start, when both are on the same page. */
  gap(from: Spot | null, to: Spot): number {
    return from && from.page === to.page ? Math.max(0, snap(to.y - from.y)) : 0;
  }

  paragraphs(rows: Row[], region: Region): { paras: Para[]; start: Spot; end: Spot } {
    this.findLateTabs(rows, region);
    this.attachRules(rows, region);
    const drafts = this.drafts(rows, region);
    return { paras: drafts.map((d) => d.para), ...this.space(drafts) };
  }

  /** The look most of a row is in. */
  private look(row: Row): Look {
    return mostly(row.pieces, (p) => p.look.key, (p) => p.text.length)!.look;
  }

  /**
   * A date tabbed to the right margin can land close behind the text, with a gap no wider than a
   * space or two, or on a line of its own. The other lines show what such a date looks like.
   */
  private findLateTabs(rows: Row[], region: Region): void {
    const tabbed = new Set<string>();
    for (const r of rows) {
      if (r.tabs.at(-1)?.align !== 'right') continue;
      const at = r.pieces.findIndex((p) => p.text.includes('\t'));
      for (const p of r.pieces.slice(at)) tabbed.add(p.look.key);
    }
    for (const r of rows) {
      if (r.tabs.length || Math.abs(r.x1 - region.right) > 1.2 || r.pieces.length < 2) continue;
      const p = r.pieces.at(-1)!;
      const before = r.pieces.at(-2)!;
      if (!tabbed.has(p.look.key) || p.x0 - before.x1 < 0.35 * p.look.size) continue;
      before.text = before.text.trimEnd();
      p.text = `\t${p.text}`;
      r.tabs.push({ x: region.right, align: 'right' });
    }
    for (let i = rows.length - 1; i > 0; i--) {
      const [prev, r] = [rows[i - 1], rows[i]];
      if (r.page !== prev.page || r.tabs.length || prev.tabs.length || r.bullet || !r.pieces.every((p) => tabbed.has(p.look.key))) continue;
      const width = r.x1 - r.x0;
      if (Math.abs(r.x1 - region.right) > 1.2 || r.x0 - region.left < (region.right - region.left) * 0.4 || prev.x1 + width < region.right - 2 || r.y - prev.y > 1.7 * single(this.look(r))) continue;
      r.pieces[0].text = `\t${r.pieces[0].text}`;
      prev.pieces.push(...r.pieces);
      prev.end = r.y;
      if (r.shade) prev.shade = r.shade;
      prev.tabs.push({ x: region.right, align: 'right' });
      rows.splice(i, 1);
    }
  }

  /** Each rule becomes a border of the text it sits closest to. */
  private attachRules(rows: Row[], region: Region): void {
    this.layout.pages.forEach((page, n) => {
      const here = rows.filter((r) => r.page === n);
      if (!here.length) return;
      for (const rule of page.rules) {
        const width = Math.min(rule.x1, region.right) - Math.max(rule.x0, region.left);
        if (this.used.has(rule) || rule.color === 'FFFFFF' || width < (region.right - region.left) * 0.4 || rule.x1 > region.right + 40 || rule.x0 < region.left - 40) continue;
        const prev = here.filter((r) => r.y <= rule.y).at(-1);
        const next = here.find((r) => r.y > rule.y);
        const up = prev ? rule.y - prev.y - this.look(prev).descent * this.look(prev).size : Infinity;
        const down = next ? next.y - rule.y - this.look(next).ascent * this.look(next).size : Infinity;
        if (prev && !prev.below && (up <= down + 6 || !next) && up < 31) prev.below = rule;
        else if (next && !next.above && down < 31) next.above = rule;
        else continue;
        this.used.add(rule);
      }
    });
  }

  /** Whether the first word of `next` would not have fitted at the end of `prev`. */
  private full(prev: Row, next: Row, region: Region, centered: boolean): boolean {
    const word = next.pieces.map((p) => p.text).join('').split(/[\s-]/)[0].length;
    const chars = next.pieces.map((p) => p.text).join('').length;
    const wide = ((next.x1 - next.x0) / Math.max(1, chars)) * word;
    const space = /-$/.test(prev.pieces.at(-1)!.text) ? 0 : 0.25 * this.look(prev).size;
    // Average letter widths are an estimate, so half a letter of slack.
    const need = wide + space + 0.3 * this.look(next).size;
    return centered ? prev.x1 - prev.x0 + need > region.right - region.left : prev.x1 + need > region.right;
  }

  private centered(r: Row, region: Region): boolean {
    const [l, rr] = [r.x0 - region.left, region.right - r.x1];
    return !r.bullet && l > 6 && Math.abs(l - rr) < Math.max(3, (l + rr) * 0.02);
  }

  /** Line pitch within paragraphs, by font and size: the tightest pitch between wrapped lines. */
  private pitch(rows: Row[], region: Region): Map<string, number> {
    const out = this.pitches ?? new Map<string, number>();
    for (let i = 1; i < rows.length; i++) {
      const [a, b] = [rows[i - 1], rows[i]];
      const l = this.look(b);
      const pitch = (b.y - a.y) / single(l);
      if (a.page !== b.page || b.bullet || a.tabs.length || pitch < 0.75 || pitch > 2.1 || this.look(a).size !== l.size || !this.full(a, b, region, false)) continue;
      const key = `${l.family}|${l.size}`;
      out.set(key, Math.min(out.get(key) ?? Infinity, pitch));
    }
    return (this.pitches = out);
  }

  private drafts(rows: Row[], region: Region): Draft[] {
    const pitches = this.pitch(rows, region);
    const drafts: Draft[] = [];
    for (const row of rows) {
      const open = drafts.at(-1);
      if (open && this.continues(open.rows, row, region, pitches)) open.rows.push(row);
      else drafts.push({ rows: [row], para: { kind: 'para', runs: [], left: 0, before: 0, line: 1 }, line: 1 });
    }
    const usual = mostly([...pitches.values()], (p) => Math.round(p * 20)) ?? 1;
    for (const d of drafts) {
      const l = this.look(d.rows[0]);
      const inside = d.rows.slice(1).map((r, i) => (r.page === d.rows[i].page ? (r.y - d.rows[i].y) / single(this.look(r)) : 0)).filter((p) => p > 0.7);
      d.line = inside.length ? inside.reduce((a, b) => a + b, 0) / inside.length : pitches.get(`${l.family}|${l.size}`) ?? usual;
      if (Math.abs(d.line - 1) < 0.04) d.line = 1;
      d.para = this.toPara(d, region);
    }
    return drafts;
  }

  private continues(rows: Row[], next: Row, region: Region, pitches: Map<string, number>): boolean {
    const prev = rows.at(-1)!;
    if (next.bullet || next.tabs.length || prev.tabs.length || prev.below || next.above || prev.shade?.color !== next.shade?.color) return false;
    const [a, b] = [prev.pieces.at(-1)!.look, next.pieces[0].look];
    if (a.size !== b.size || a.family !== b.family || (a.color !== b.color && !prev.pieces.some((p) => p.look.color === b.color))) return false;
    const middle = this.centered(prev, region) && this.centered(next, region);
    const flush = Math.abs(prev.x1 - region.right) < 1.5 && prev.x0 - region.left > 20 && Math.abs(next.x1 - region.right) < 1.5;
    if (!middle && !flush) {
      const start = rows.length > 1 ? rows[1].x0 : rows[0].x0;
      const indented = rows.length === 1 && !prev.bullet && Math.abs(next.x0 - start) < 40 && next.x0 >= region.left - 1 && Math.abs(next.x0 - start) > 2;
      if (Math.abs(next.x0 - start) > 2 && !(indented && this.full(prev, next, region, false) && !/^[A-Z]/.test(next.pieces[0].text))) return false;
    }
    if (!this.full(prev, next, region, middle)) return false;
    if (prev.page !== next.page) return /^[a-z(]/.test(next.pieces[0].text) || /[,a-z]$/.test(prev.pieces.at(-1)!.text.trim());
    const usual = (pitches.get(`${b.family}|${b.size}`) ?? 1) * single(b);
    return next.y - prev.y > 0 && next.y - prev.y < usual + Math.max(1, 0.08 * b.size);
  }

  private toPara({ rows, line }: Draft, region: Region): Para {
    const first = rows[0];
    const para: Para = { kind: 'para', runs: [], left: 0, before: 0, line };
    rows.forEach((row, i) => {
      row.pieces.forEach((p, j) => {
        let { text } = p;
        const prev = para.runs.at(-1);
        // Lines rejoin with a space, unless the line broke at a hyphen or slash.
        if (i > 0 && j === 0 && prev && !/[-/\s]$/.test(prev.text)) prev.text += ' ';
        const look = p.look;
        if (prev && !p.icon && (prev as any).key === look.key && prev.link === p.link && !!prev.underline === !!p.underline && (prev as any).box === p.shade && (prev.tracking ?? 0) === p.tracking) prev.text += text;
        else para.runs.push({ text, font: look.family, face: look.face, size: look.size, bold: look.bold, italic: look.italic, color: look.color, underline: p.underline, shade: p.shade && chip(p, p.shade), tracking: p.tracking || undefined, link: p.link, lineHeight: look.ascent + look.descent, generic: look.generic, icon: p.icon, key: look.key, box: p.shade } as Run);
      });
    });
    for (const r of para.runs as any[]) { delete r.key; delete r.box; }

    const width = region.right - region.left;
    const body = rows.slice(0, -1);
    if (first.bullet) {
      const b = first.bullet;
      const left = first.x0 - region.left;
      para.bullet = { char: b.char, icon: b.icon, font: b.look.family, face: b.look.face, size: b.look.size, color: b.look.color, bold: b.look.bold, italic: b.look.italic, hanging: snap(first.x0 - b.x) };
      para.left = snap(left);
    } else if (!first.tabs.length && rows.every((r) => this.centered(r, region))) para.align = 'center';
    else if (!first.tabs.length && rows.every((r) => Math.abs(r.x1 - region.right) < 1.5) && first.x0 - region.left > width * 0.3) para.align = 'right';
    else {
      const hang = rows.length > 1 ? rows[1].x0 : first.x0;
      const left = hang - region.left;
      para.left = left > 1 ? snap(left) : 0;
      if (Math.abs(first.x0 - hang) > 2) para.firstLine = snap(first.x0 - hang);
    }
    if (body.length > 1 && body.every((r) => Math.abs(r.x1 - region.right) < 0.8)) para.align = 'both';
    if (first.tabs.length) para.tabs = first.tabs.map((t) => ({ at: t.x - region.left, align: t.align }));
    const out = (b: { x0: number; x1: number }, from: number) => ({ outLeft: Math.max(0, from - b.x0), outRight: b.x1 - region.right });
    if (first.shade) para.shade = { color: first.shade.color, ...out(first.shade, region.left + (para.left ?? 0)), padTop: 0, padBottom: 0 };
    const border = (rule: Rule, space: number): Border => ({ width: rule.width, space: Math.max(0, space), color: rule.color, ...out(rule, region.left) });
    const last = rows.at(-1)!;
    if (first.above) para.top = border(first.above, first.y - rowAscent(first) - first.above.y - first.above.width / 2);
    if (last.below) para.bottom = border(last.below, last.below.y - last.below.width / 2 - (last.end ?? last.y) - rowDescent(last));
    return para;
  }

  /** Space between paragraphs: what is left of the gap once both lines' own height is taken off. */
  private space(drafts: Draft[]): { start: Spot; end: Spot } {
    // CSS puts half of a line's extra height above the text and half below.
    const lead = (d: Draft) => ((d.line - 1) * single(this.look(d.rows[0]))) / 2;
    let start: Spot | null = null;
    const kind = (d: Draft) => `${this.look(d.rows[0]).key}|${d.para.bullet ? 'b' : ''}|${d.para.shade?.color}|${d.rows[0].tabs.length}`;
    const seen = new Map<string, number[]>();
    const starts: Draft[] = [];
    drafts.forEach((d, i) => {
      const first = d.rows[0];
      const before = drafts[i - 1];
      const prev = before?.rows.at(-1);
      let top = first.y - rowAscent(first) - lead(d);
      const box = first.shade;
      const shared = !!box && !!prev?.shade && prev.page === first.page && box.color === prev.shade.color && !prev.below && !first.above && box.y0 - prev.shade.y1 < 1;
      if (box && !shared) {
        d.para.shade!.padTop = Math.max(0, snap(top - box.y0));
        top = Math.min(top, box.y0);
      }
      if (first.above) top = first.above.y - first.above.width / 2;
      let end = prev ? (prev.end ?? prev.y) + rowDescent(prev) + lead(before) : 0;
      if (prev?.shade && !shared) {
        before.para.shade!.padBottom = Math.max(0, snap(prev.shade.y1 - end));
        end = Math.max(end, prev.shade.y1);
      }
      if (prev?.below) end = prev.below.y + prev.below.width / 2;
      start ??= { page: first.page, y: top };
      if (!prev || prev.page !== first.page) { starts.push(d); return; }
      const gap = snap(top - end);
      d.para.before = gap > 0.4 ? gap : 0;
      d.para.joined = shared && d.para.before > 0;
      seen.set(kind(d), [...(seen.get(kind(d)) ?? []), d.para.before]);
    });
    const final = drafts.at(-1)!;
    const last = final.rows.at(-1)!;
    let y = (last.end ?? last.y) + rowDescent(last) + lead(final);
    if (last.shade) {
      final.para.shade!.padBottom = Math.max(0, snap(last.shade.y1 - y));
      y = Math.max(y, last.shade.y1);
    }
    if (last.below) y = last.below.y + last.below.width / 2;
    // The space above a paragraph that opens a page can't be seen; its siblings show it.
    for (const d of starts) {
      if (d === drafts[0]) continue;
      const like = (seen.get(kind(d)) ?? []).sort((a, b) => a - b);
      d.para.before = like[Math.floor(like.length / 2)] ?? 0;
    }
    return { start: start!, end: { page: last.page, y } };
  }
}

/** Letters set apart evenly are one word with letter spacing, not letters with spaces between. */
function spreadLetters(glyphs: Glyph[]): void {
  for (let i = 0; i < glyphs.length;) {
    let end = i + 1;
    while (end < glyphs.length && glyphs[end].look.key === glyphs[i].look.key) end++;
    const run = glyphs.slice(i, end);
    const gaps = run.slice(1).map((g, j) => (g.text === ' ' || run[j].text === ' ' ? NaN : g.x0 - run[j].x1)).filter((g) => !Number.isNaN(g)).sort((a, b) => a - b);
    const even = gaps[Math.floor(gaps.length * 0.3)] ?? 0;
    const size = run[0].look.size;
    const tracking = !run[0].icon && gaps.length >= 3 && gaps[Math.floor(gaps.length * 0.1)] > 0.03 * size && even > 0.04 * size && even < 0.6 * size ? Math.round(even * 10) / 10 : 0;
    for (const g of run) g.tracking = tracking;
    i = end;
  }
}

/** How far a box behind a few words reaches past them. */
function chip(p: Piece, box: Box): Run['shade'] {
  const [x, y] = [Math.min(p.x0 - box.x0, box.x1 - p.x1), (box.y1 - box.y0 - single(p.look)) / 2];
  return { color: box.color, x: x > 0.6 ? snap(x) : 0, y: y > 0.6 ? snap(y) : 0 };
}

const rowAscent = (r: Row) => Math.max(...r.pieces.map((p) => p.look.ascent * p.look.size));
const rowDescent = (r: Row) => Math.max(...r.pieces.map((p) => p.look.descent * p.look.size));
/** To the half point: measured positions wobble by less than that. */
const snap = (n: number) => Math.round(n * 2) / 2;
const quarter = (n: number) => Math.round(n * 4) / 4;
