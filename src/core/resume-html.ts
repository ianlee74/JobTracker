import { ICON } from './pdf-icons.js';

/**
 * A PDF resume's look as an HTML page. The page is what the AI model copies the formatting from
 * and writes the new resume in, and printing it gives the new PDF. All measures are points.
 */
export interface Run {
  text: string;
  font: string;
  /** The PDF's own copy of the font. */
  face?: string;
  size: number;
  bold?: boolean;
  italic?: boolean;
  underline?: Underline;
  color: string;
  shade?: { color: string; x: number; y: number };
  /** Extra space between letters. */
  tracking?: number;
  link?: string;
  /** The font's single line height, as a multiple of its size. */
  lineHeight: number;
  generic: Generic;
  /** Drawn where the text has the character ICON. */
  icon?: Icon;
}
/** A small drawing among the text; `drop` is how far it reaches below the baseline. */
export interface Icon { src: string; width: number; height: number; drop: number; before?: number; after?: number }
/** `offset` is from the baseline to the line's upper edge. */
export interface Underline { width: number; offset: number }
export type Generic = 'serif' | 'sans-serif' | 'monospace';
/** `out*`: how far it reaches past the text column on each side. */
export interface Border { width: number; space: number; color: string; outLeft: number; outRight: number }
export interface Shade { color: string; outLeft: number; outRight: number; padTop: number; padBottom: number }
export interface Bullet { char: string; icon?: Icon; font: string; face?: string; size: number; color: string; bold?: boolean; italic?: boolean; hanging: number }
export interface Para {
  kind: 'para';
  /** A tab in the text moves to the next of `tabs`. */
  runs: Run[];
  align?: 'left' | 'center' | 'right' | 'both';
  left: number;
  firstLine?: number;
  before: number;
  /** The space above belongs to the shading it shares with the paragraph before. */
  joined?: boolean;
  /** Starts a page of its own. */
  newPage?: boolean;
  /** Extra margins on a page that has wider ones than the others. */
  inset?: { left: number; right: number };
  line: number;
  top?: Border;
  bottom?: Border;
  shade?: Shade;
  tabs?: { at: number; align: 'left' | 'right' }[];
  bullet?: Bullet;
}
export interface Columns { kind: 'columns'; before: number; cells: { width: number; gap: number; blocks: Para[] }[] }
export type Block = Para | Columns;
export interface Picture { x: number; y: number; width: number; height: number; src: string }
/** A font from the PDF itself, with the characters it has. */
export interface FontFace { family: string; bold: boolean; italic: boolean; chars: string; src: string }
export interface PageContent {
  blocks: Block[];
  page: { width: number; height: number; top: number; firstTop: number; right: number; bottom: number; left: number };
  /** Colored panels behind the whole page or a full-height sidebar. */
  panels: { from: number; to: number; color: string }[];
  pictures: Picture[];
  header: Para[];
  footer: Para[];
  pages: number;
  faces: FontFace[];
}
export interface ResumeHtml {
  /** Everything up to and including <body>: fixed for every document made from this resume. */
  head: string;
  /** The resume itself, between <body> and </body>. */
  body: string;
  /** What closes the page after the body. */
  tail: string;
  /** Running header and footer, as the PDF printer takes them. */
  header: string;
  footer: string;
}

const pt = (n: number) => `${Math.round(n * 100) / 100}pt`;
export const escapeHtml = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const cssString = (s: string) => `"${s.replace(/[\\"<\n]/g, (c) => `\\${c.charCodeAt(0).toString(16)} `)}"`;
const family = (r: { font: string; face?: string }, generic: Generic) => `${r.face ? `${cssString(r.face)},` : ''}${cssString(r.font)},${r.face ? `${cssString(`${r.face} Any`)},` : ''}${generic}`;

/** Declarations as short class names, each distinct set defined once. */
class Classes {
  private names = new Map<string, string>();
  constructor(private prefix: string) {}
  name(css: string): string {
    if (!this.names.has(css)) this.names.set(css, `${this.prefix}${this.names.size + 1}`);
    return this.names.get(css)!;
  }
  rules(): string {
    return [...this.names].map(([css, name]) => css.split('||').map((part, i) => `.${name}${i ? '::before' : ''}{${part}}`).join('')).join('\n');
  }
}

// An icon takes no height, so that one taller than the text doesn't push the lines apart.
const iconCss = (i: Icon) => `height:${pt(i.height)};margin-top:${pt(-i.height)};position:relative;top:${pt(i.drop)}`;

const lookOf = (r: Run) => [r.face ?? r.font, r.size, !!r.bold, !!r.italic].join('|');
/** The run a paragraph's class is made from: its ordinary text, or else the longest. */
function mainRun(p: Para, plain?: Run): Run {
  const longest = (runs: Run[]) => runs.reduce((a, b) => (b.text.length > a.text.length ? b : a));
  const ordinary = plain ? p.runs.filter((r) => !r.icon && lookOf(r) === lookOf(plain) && r.text.trim().length > 3) : [];
  if (ordinary.length) return longest(ordinary);
  // A job title is bold, however long the note after it.
  const main = longest(p.runs);
  const bold = p.runs.filter((r) => r.bold && !r.icon && r.size === main.size && r.text.trim().length > 3);
  return longest(bold.length ? bold : p.runs);
}

function runCss(r: Run, main: Run, line: number): string {
  const css: string[] = [];
  if ((r.face ?? r.font) !== (main.face ?? main.font)) css.push(`font-family:${family(r, r.generic)}`);
  if (r.size !== main.size) css.push(`font-size:${pt(r.size)}`);
  if ((r.face ?? r.font) !== (main.face ?? main.font) || r.size !== main.size) css.push(`line-height:${(r.lineHeight * line).toFixed(3)}`);
  if (!!r.bold !== !!main.bold) css.push(`font-weight:${r.bold ? 700 : 400}`);
  if (!!r.italic !== !!main.italic) css.push(`font-style:${r.italic ? 'italic' : 'normal'}`);
  if (r.color !== main.color) css.push(`color:#${r.color}`);
  if (r.underline) css.push(`text-decoration:underline ${pt(r.underline.width)};text-underline-offset:${pt(r.underline.offset)}`);
  if (r.shade) css.push(`background:#${r.shade.color}${r.shade.x || r.shade.y ? `;padding:${pt(r.shade.y)} ${pt(r.shade.x)}` : ''}`);
  if ((r.tracking ?? 0) !== (main.tracking ?? 0)) css.push(`letter-spacing:${pt(r.tracking ?? 0)}`);
  return css.join(';');
}

function paraCss(p: Para, m: Run): string {
  const edge = p.shade ?? p.bottom ?? p.top;
  const [outL, outR] = edge ? [Math.max(0, edge.outLeft), Math.max(0, edge.outRight)] : [0, 0];
  const padTop = (p.shade?.padTop ?? 0) + (p.joined ? p.before : 0) + (p.top?.space ?? 0);
  const padBottom = (p.shade?.padBottom ?? 0) + (p.bottom?.space ?? 0);
  const css = [
    `font-family:${family(m, m.generic)}`, `font-size:${pt(m.size)}`, `line-height:${(m.lineHeight * p.line).toFixed(3)}`, `color:#${m.color}`,
  ];
  if (m.bold) css.push('font-weight:700');
  if (m.italic) css.push('font-style:italic');
  if (m.tracking) css.push(`letter-spacing:${pt(m.tracking)}`);
  if (p.align && p.align !== 'left') css.push(`text-align:${p.align === 'both' ? 'justify' : p.align}`);
  // Measured widths are a hair off, and a line that just fits must not wrap.
  const slack = !edge && !p.tabs && (!p.align || p.align === 'left') ? 0.75 : 0;
  const { inset = { left: 0, right: 0 } } = p;
  css.push(`margin:${pt(p.joined ? 0 : p.before)} ${pt(inset.right - outR - slack)} 0 ${pt(inset.left + (p.shade ? p.left - outL : -outL))}`);
  css.push(`padding:${pt(padTop)} ${pt(outR)} ${pt(padBottom)} ${pt(p.shade ? outL : p.left + outL)}`);
  if (p.firstLine) css.push(`text-indent:${pt(p.firstLine)}`);
  if (p.shade) css.push(`background:#${p.shade.color}`);
  if (p.top) css.push(`border-top:${pt(p.top.width)} solid #${p.top.color}`);
  if (p.bottom) css.push(`border-bottom:${pt(p.bottom.width)} solid #${p.bottom.color}`);
  if (p.tabs?.at(-1)?.align === 'right') css.push('display:flex;flex-wrap:wrap;align-items:baseline');
  if (p.newPage) css.push('break-before:page');
  if (p.bottom || (p.tabs && m.bold)) css.push('break-after:avoid');
  if (p.bullet) {
    const b = p.bullet;
    css.push(`text-indent:${pt(-b.hanging)}`);
    if (b.icon) css.push(`||content:"";display:inline-block;width:${pt(b.hanging)};text-indent:0;${iconCss(b.icon)};background:url("${b.icon.src}") 0 0/${pt(b.icon.width)} ${pt(b.icon.height)} no-repeat`);
    else css.push(`||content:${cssString(b.char)};display:inline-block;width:${pt(b.hanging)};text-indent:0;font:${b.italic ? 'italic ' : ''}${b.bold ? 700 : 400} ${pt(b.size)}/1 ${family(b, 'sans-serif')};color:#${b.color}`);
  }
  return css.join(';').replace(';||', '||');
}

export function paraHtml(p: Para, paras: Classes, runs: Classes, tabs: Classes, icons: Classes, plain?: Run): string {
  const main = mainRun(p, plain);
  // The text between tabs, each a list of runs.
  const parts: string[] = [''];
  for (const r of p.runs) {
    r.text.split('\t').forEach((text, i) => {
      if (i) parts.push('');
      if (!text) return;
      const css = r.icon ? '' : runCss(r, main, p.line);
      let html = escapeHtml(text);
      if (r.icon) html = html.replace(ICON, `<img class="${icons.name(`width:${pt(r.icon.width)};${iconCss(r.icon)}${r.icon.before ? `;margin-left:${pt(r.icon.before)}` : ''}${r.icon.after ? `;margin-right:${pt(r.icon.after)}` : ''}`)}" src="${r.icon.src}" alt="">`);
      if (css) html = `<span class="${runs.name(css)}">${html}</span>`;
      if (r.link) html = `<a href="${escapeHtml(r.link)}">${html}</a>`;
      parts[parts.length - 1] += html;
    });
  }
  let inner = parts[0];
  if (p.tabs?.length) {
    const start = p.left;
    inner = parts.map((html, i) => {
      const next = p.tabs![i];
      const isRight = p.tabs![i - 1]?.align === 'right';
      const from = i ? p.tabs![i - 1].at : start;
      if (isRight) return `<span class="right">${html}</span>`;
      if (next?.align === 'left') return `<span class="${tabs.name(`display:inline-block;min-width:${pt(next.at - from)}`)}">${html}</span>`;
      return `<span>${html}</span>`;
    }).join('');
  }
  return `<p class="${paras.name(paraCss(p, main))}">${inner}</p>`;
}

/** Page numbers in a running header or footer, as the PDF printer fills them in. */
function runningHtml(list: Para[], c: PageContent, where: 'header' | 'footer'): string {
  if (!list.length) return '<span></span>';
  const [paras, runs, tabs, icons] = [new Classes('p'), new Classes('r'), new Classes('t'), new Classes('i')];
  const html = list.map((p) => paraHtml(p, paras, runs, tabs, icons)).join('')
    .replace(/\{PAGE\}/g, '<span class="pageNumber"></span>').replace(/\{NUMPAGES\}/g, '<span class="totalPages"></span>');
  return `<style>p{margin:0}.right{margin-left:auto}\n${[paras, runs, tabs, icons].map((x) => x.rules()).filter(Boolean).join('\n')}</style>` +
    `<div style="width:100%;padding:0 ${pt(c.page.right)} 0 ${pt(c.page.left)};${where === 'footer' ? 'margin-bottom' : 'margin-top'}:4pt;-webkit-print-color-adjust:exact">${html}</div>`;
}

/** The look of ordinary text: what a cover letter's paragraphs are set in (class "letter"). */
function plainRun(blocks: Block[]): (Run & { line: number }) | undefined {
  const paras = blocks.flatMap((b) => (b.kind === 'para' ? [b] : b.cells.reduce((x, y) => (y.width > x.width ? y : x)).blocks));
  const sums = new Map<string, { n: number; run: Run & { line: number } }>();
  for (const p of paras) {
    if (p.shade || p.align === 'center') continue;
    for (const r of p.runs) {
      if (r.bold || r.italic || r.shade || r.link) continue;
      const key = `${r.face ?? r.font}|${r.size}|${r.color}`;
      const sum = sums.get(key) ?? { n: 0, run: { ...r, line: p.line } };
      sum.n += r.text.length;
      sums.set(key, sum);
    }
  }
  const best = [...sums.values()].sort((a, b) => b.n - a.n)[0]?.run;
  const any = paras.flatMap((p) => p.runs.map((r) => ({ ...r, line: p.line }))).sort((a, b) => b.text.length - a.text.length)[0];
  return best ?? any;
}

/** The PDF's own fonts as a style sheet. */
export function fontCss(faces: FontFace[]): string {
  const rule = (f: FontFace, name: string) => `@font-face{font-family:${cssString(name)};font-weight:${f.bold ? 700 : 400};font-style:${f.italic ? 'italic' : 'normal'};src:url("${f.src}");unicode-range:${[...f.chars].map((c) => `U+${c.codePointAt(0)!.toString(16)}`).join(',')}}`;
  // Letters the bold or italic lacks: the browser thickens or slants the plain ones.
  const plain = faces.filter((f) => !f.bold && !f.italic);
  return [...faces.map((f) => rule(f, f.family)), ...plain.map((f) => rule(f, `${f.family} Any`))].join('\n');
}

export function contentToHtml(c: PageContent): ResumeHtml {
  const [paras, runs, tabs, icons] = [new Classes('p'), new Classes('r'), new Classes('t'), new Classes('i')];
  const plain = plainRun(c.blocks);
  const block = (b: Block): string => b.kind === 'para' ? paraHtml(b, paras, runs, tabs, icons, plain)
    : `<div class="columns${b.before ? ` ${tabs.name(`margin-top:${pt(b.before)}`)}` : ''}">\n${b.cells.map((cell) => `<div class="${tabs.name(`flex:0 0 ${pt(cell.width)};min-width:0;box-sizing:border-box;padding-right:${pt(cell.gap)}`)}">\n${cell.blocks.map(block).join('\n')}\n</div>`).join('\n')}\n</div>`;
  const framed = c.panels.length > 0;
  // The frame's head repeats on every page, so a deeper first page is made up inside the body.
  const frameTop = Math.min(c.page.top, c.page.firstTop);
  const extraTop = framed ? c.page.firstTop - frameTop : 0;
  const pictures = c.pictures.map((p) => `<img class="${tabs.name(`position:absolute;left:${pt(p.x)};top:${pt(p.y + extraTop)};width:${pt(p.width)};height:${pt(p.height)}`)}" src="${p.src}" alt="">`);
  const body = [...pictures, ...c.blocks.map(block)].join('\n');
  const { page } = c;
  // A letter goes under the head of the first page, within the same margins.
  const [opening] = c.blocks;
  const letterInset = (opening?.kind === 'para' && opening.inset) || { left: 0, right: 0 };
  // A fixed box is printed on every page.
  const panels = c.panels.map((p) => `<div style="position:fixed;z-index:-1;top:0;bottom:0;left:${pt(p.from)};width:${pt(p.to - p.from)};background:#${p.color}"></div>`).join('');
  // Page margins would cut a full-height panel short, so then a table's repeating head and foot
  // keep the text clear of the page edges instead.
  const css = `@page{size:${pt(page.width)} ${pt(page.height)};margin:${framed ? '0' : `${pt(page.top)} 0 ${pt(page.bottom)}`}}
${!framed && Math.abs(page.firstTop - page.top) > 0.5 ? `@page :first{margin-top:${pt(page.firstTop)}}\n` : ''}html{-webkit-print-color-adjust:exact;print-color-adjust:exact}
body{margin:0;${framed ? '' : `padding:0 ${pt(page.right)} 0 ${pt(page.left)};`}position:relative;font-kerning:normal;overflow-wrap:break-word}
p{margin:0;orphans:2;widows:2;white-space:pre-wrap}
a{color:inherit;text-decoration:inherit}
${plain ? `.letter{font-family:${family(plain, plain.generic)};font-size:${pt(plain.size)};line-height:${(plain.lineHeight * plain.line).toFixed(3)};color:#${plain.color};margin:10pt ${pt(letterInset.right)} 10pt ${pt(letterInset.left)}}\n` : ''}.right{margin-left:auto}
${framed ? `.sheet{width:100%;border-collapse:collapse}.sheet>*>tr>td{padding:0}.sheet>thead td{height:${pt(frameTop)}}.sheet>tfoot td{height:${pt(page.bottom)}}.sheet>tbody>tr>td{padding:${pt(extraTop)} ${pt(page.right)} 0 ${pt(page.left)};position:relative}\n` : ''}.columns{display:flex;align-items:flex-start}
${[paras, runs, tabs, icons].map((x) => x.rules()).filter(Boolean).join('\n')}`;
  return {
    head: `<!DOCTYPE html>\n<html>\n<head>\n<meta charset="utf-8">\n<style>\n${css}\n</style>\n</head>\n<body>${panels}${framed ? '<table class="sheet"><thead><tr><td></td></tr></thead><tfoot><tr><td></td></tr></tfoot><tbody><tr><td>' : ''}`,
    body,
    tail: `${framed ? '</td></tr></tbody></table>' : ''}</body>\n</html>\n`,
    header: runningHtml(c.header, c, 'header'),
    footer: runningHtml(c.footer, c, 'footer'),
  };
}
