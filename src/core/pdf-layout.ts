import { crc32, deflateSync } from 'node:zlib';
import type { FontFace, Picture } from './resume-html.js';
import { measureStroke, styleByShape, webFaces, type FontUse } from './pdf-fonts.js';
import { IconSet, dotShape, isIconFont, isSmall, placeIcons, shapeOf, type Shape } from './pdf-icons.js';
import type { Box, HeaderLine, Look, Page, PdfLayout, Rule, TextLine, Glyph } from './pdf-types.js';

/**
 * Reads what a PDF draws: every glyph with its font, size, color and position, the filled boxes
 * behind text, the horizontal rules and the icons. A PDF has no paragraphs or styles; pdf-docx.ts works
 * those out from this. Coordinates are points from the page's top left corner.
 */

type Matrix = [number, number, number, number, number, number];
const mul = (a: Matrix, b: Matrix): Matrix => [
  a[0] * b[0] + a[2] * b[1], a[1] * b[0] + a[3] * b[1],
  a[0] * b[2] + a[2] * b[3], a[1] * b[2] + a[3] * b[3],
  a[0] * b[4] + a[2] * b[5] + a[4], a[1] * b[4] + a[3] * b[5] + a[5],
];
const at = (m: Matrix, x: number, y: number) => ({ x: m[0] * x + m[2] * y + m[4], y: m[1] * x + m[3] * y + m[5] });

export interface FontLook {
  family: string;
  face?: string;
  bold: boolean;
  italic: boolean;
  /** Line metrics as a share of the font size: single line spacing. */
  ascent: number;
  descent: number;
  generic: Look['generic'];
}

const GENERIC_NAME = /^(?:CIDFont|Font|TT|F|T|C)?[+_-]?F?\d*$/i;
const SERIF = /times|serif(?!.*sans)|georgia|garamond|cambria|book ?(?:man|antiqua)|palatino|baskerville|caslon|didot|bodoni|roman|charter|century(?! gothic)|minion|merriweather|playfair|lora|constantia|^cmr|^cmbx|latin modern/i;
const STYLE_WORDS = /[-, ]*(?:Bold|Italic|Oblique|Regular|Roman|Semi(?=Bold)|Demi(?:Bold)?|Black|Heavy|MT|PSMT|PS)+$/;

/** "ABCDEF+TimesNewRomanPS-BoldMT" as the name Word lists: "Times New Roman". */
export function familyFromPostScript(name: string): string {
  let n = name.replace(/^[A-Z]{6}\+/, '');
  for (let prev = ''; prev !== n;) { prev = n; n = n.replace(STYLE_WORDS, '') || n; }
  return n.replace(/[-_,]+/g, ' ').replace(/([a-z])([A-Z])/g, '$1 $2').trim();
}

/** The look of an embedded font: its own name table first, since the PDF may call it "CIDFont+F1". */
export function fontLook(font: { name?: string; bold?: boolean; italic?: boolean; black?: boolean; ascent?: number; descent?: number; isMonospace?: boolean; isSerifFont?: boolean; data?: Uint8Array }): FontLook {
  const pdfName = (font.name ?? '').replace(/^[A-Z]{6}\+/, '');
  const look: FontLook = {
    family: '',
    bold: !!(font.bold || font.black) || /bold|black|heavy|demi/i.test(pdfName),
    italic: !!font.italic || /italic|oblique/i.test(pdfName),
    ascent: font.ascent || 0.95,
    descent: Math.abs(font.descent || 0.25),
    generic: font.isMonospace ? 'monospace' : 'sans-serif',
  };
  try {
    if (font.data) readFontTables(Buffer.from(font.data.buffer, font.data.byteOffset, font.data.byteLength), look);
  } catch { /* a damaged font still has the name the PDF gives it */ }
  if (!look.family || GENERIC_NAME.test(look.family)) {
    look.family = GENERIC_NAME.test(pdfName) ? '' : familyFromPostScript(pdfName);
  }
  if (look.generic !== 'monospace' && SERIF.test(look.family)) look.generic = 'serif';
  if (/mono|courier|consol/i.test(look.family)) look.generic = 'monospace';
  if (!look.family) look.family = font.isMonospace ? 'Courier New' : font.isSerifFont ? 'Times New Roman' : 'Calibri';
  return look;
}

function readFontTables(d: Buffer, look: FontLook): void {
  const tables = new Map<string, number>();
  for (let i = 0; i < d.readUInt16BE(4); i++) {
    const o = 12 + 16 * i;
    tables.set(d.toString('latin1', o, o + 4), d.readUInt32BE(o + 8));
  }
  const name = tables.get('name');
  if (name !== undefined) {
    const strings = name + d.readUInt16BE(name + 4);
    // 16 is the typographic family, but Word lists fonts by 1; English wins over other languages.
    let best = 0;
    for (let i = 0; i < d.readUInt16BE(name + 2); i++) {
      const r = name + 6 + 12 * i;
      if (d.readUInt16BE(r + 6) !== 1) continue;
      const windows = d.readUInt16BE(r) !== 1;
      const start = strings + d.readUInt16BE(r + 10);
      const raw = d.subarray(start, start + d.readUInt16BE(r + 8));
      const text = (windows ? Buffer.from(raw).swap16().toString('utf16le') : raw.toString('latin1')).replace(/\0/g, '').trim();
      const score = windows && d.readUInt16BE(r + 4) === 0x409 ? 3 : windows ? 2 : 1;
      if (text && !/^[A-Z]{6}\+/.test(text) && score > best) { best = score; look.family = text; }
    }
  }
  const head = tables.get('head');
  if (head === undefined) return;
  const mac = d.readUInt16BE(head + 44);
  look.bold ||= !!(mac & 1);
  look.italic ||= !!(mac & 2);
  const em = d.readUInt16BE(head + 18) || 1000;
  const hhea = tables.get('hhea');
  const os2 = tables.get('OS/2');
  if (hhea === undefined || os2 === undefined) return;
  look.bold ||= d.readUInt16BE(os2 + 4) >= 600;
  // Word's single line: the Windows ascent and descent, plus what the line gap adds beyond them.
  const win = d.readUInt16BE(os2 + 74) + d.readUInt16BE(os2 + 76);
  const natural = d.readInt16BE(hhea + 4) - d.readInt16BE(hhea + 6);
  const gap = Math.max(0, d.readInt16BE(hhea + 8) - (win - natural));
  if (win / em > 0.8 && win / em < 2.5) {
    look.ascent = (d.readUInt16BE(os2 + 74) + gap) / em;
    look.descent = d.readUInt16BE(os2 + 76) / em;
  }
}



export async function readPdfLayout(data: Uint8Array): Promise<PdfLayout> {
  const { getDocumentProxy, getResolvedPDFJS } = await import('unpdf');
  const { OPS } = await getResolvedPDFJS();
  const pdf = await getDocumentProxy(data, { fontExtraProperties: true, disableFontFace: true, verbosity: 0 } as any);
  try {
    const pages: Page[] = [];
    const icons = new IconSet();
    const drawn: { page: any; ops: any }[] = [];
    for (let n = 1; n <= pdf.numPages; n++) {
      const page: any = await pdf.getPage(n);
      drawn.push({ page, ops: await page.getOperatorList() });
    }
    const { fonts, faces } = await readFonts(drawn, OPS);
    for (const { page, ops } of drawn) pages.push(await readPage(page, ops, OPS, icons, fonts));
    return { pages, faces };
  } finally {
    await (pdf as any).loadingTask?.destroy?.();
  }
}

// pdf.js turns pure black ink into a bluish 2C2E35; every PDF viewer shows this.
const PRINT_BLACK = '231F20';

interface PdfFont { id: string; icons: boolean; fontMatrix?: number[]; look: FontLook }

/** Every font of the document, looked at together: only side by side do some show their weight. */
async function readFonts(drawn: { page: any; ops: any }[], OPS: Record<string, number>): Promise<{ fonts: Map<string, PdfFont>; faces: FontFace[] }> {
  const found = new Map<string, FontUse & { font: any }>();
  for (const { page, ops } of drawn) {
    let id = '';
    const stack: string[] = [];
    for (let i = 0; i < ops.fnArray.length; i++) {
      const [op, a] = [ops.fnArray[i], ops.argsArray[i]];
      if (op === OPS.save || op === OPS.paintFormXObjectBegin) stack.push(id);
      else if (op === OPS.restore || op === OPS.paintFormXObjectEnd) id = stack.pop() ?? id;
      else if (op === OPS.setFont) {
        id = a[0];
        if (found.has(id)) continue;
        const store = id.startsWith('g_') ? page.commonObjs : page.objs;
        const font: any = await new Promise((resolve) => store.get(id, resolve));
        found.set(id, {
          id, font, name: (font?.name ?? '').replace(/^[A-Z]{6}\+/, ''), chars: new Map(), pairs: new Map(),
          outline: (c) => { const key = `${font?.loadedName}_path_${c}`; return store.has(key) ? store.get(key)?.path ?? null : null; },
        });
      } else if (op === OPS.showText && found.has(id)) countText(found.get(id)!, a[0]);
    }
  }
  const uses = [...found.values()];
  const strokes = uses.map(measureStroke);
  const styles = styleByShape(uses.map((u, i) => ({ name: u.name, stroke: strokes[i] })));
  const fonts = new Map<string, PdfFont>();
  const groups: { look: FontLook; name: string; stem: number; uses: FontUse[] }[] = [];
  uses.forEach((u, i) => {
    const look = fontLook(u.font ?? {});
    look.bold ||= styles[i].bold;
    look.italic ||= styles[i].italic;
    const icons = isIconFont(u.name);
    fonts.set(u.id, { id: u.font?.loadedName, icons, fontMatrix: u.font?.fontMatrix, look });
    if (icons || !u.font?.data) return;
    const stem = strokes[i]?.stem ?? 0;
    const alike = groups.filter((g) => g.look.family === look.family && g.look.bold === look.bold && g.look.italic === look.italic);
    let group = alike.find((g) => g.name === u.name && Math.abs(g.stem - stem) < 0.012);
    if (!group) {
      // Fonts that CSS would take for one, such as a medium and a regular, need names of their own.
      look.face = `${look.family} PDF${alike.length ? ` ${alike.length + 1}` : ''}`;
      groups.push((group = { look, name: u.name, stem, uses: [] }));
    }
    look.face = group.look.face;
    group.uses.push(u);
  });
  const faces = groups.flatMap((g) => webFaces(g.uses, g.look));
  // A font that couldn't be made into a web font goes by its family name alone.
  for (const { look } of fonts.values()) if (!faces.some((f) => f.family === look.face)) look.face = undefined;
  return { fonts, faces };
}

/** Which characters a font draws, and how far apart it sets each pair. */
function countText(use: FontUse & { font: any }, items: any[]): void {
  let before = '';
  let move = 0;
  for (const g of items) {
    if (typeof g === 'number') { move -= g / 1000; continue; }
    if (!g) continue;
    const text = cleanText(g.unicode ?? '');
    const char = [...text].length === 1 ? text : '';
    if (char && !use.chars.has(char)) use.chars.set(char, { fontChar: g.fontChar, width: (g.width ?? 0) * (use.font.fontMatrix?.[0] ?? 0.001) });
    if (before && char) use.pairs.set(before + char, [...(use.pairs.get(before + char) ?? []), move]);
    before = char;
    move = 0;
  }
}

async function readPage(page: any, ops: any, OPS: Record<string, number>, icons: IconSet, fonts: Map<string, PdfFont>): Promise<Page> {
  const viewport = page.getViewport({ scale: 1 });
  const links = ((await page.getAnnotations().catch(() => [])) as any[])
    .filter((a) => a.subtype === 'Link' && /^(https?:|mailto:|tel:)/i.test(a.url ?? ''))
    .map((a) => {
      const [p, q] = [at(viewport.transform, a.rect[0], a.rect[1]), at(viewport.transform, a.rect[2], a.rect[3])];
      return { url: a.url as string, x0: Math.min(p.x, q.x), x1: Math.max(p.x, q.x), y0: Math.min(p.y, q.y), y1: Math.max(p.y, q.y) };
    });

  const glyphs: Glyph[] = [];
  const boxes: Box[] = [];
  const rules: Rule[] = [];
  const dots: Dot[] = [];
  const pictures: Picture[] = [];
  const shapes: Shape[] = [];
  const looks = new Map<string, Look>();

  let s = {
    ctm: viewport.transform as Matrix, fill: '000000', stroke: '000000', lineWidth: 1, cap: 0, join: 0, fillAlpha: 1, strokeAlpha: 1,
    font: null as any, size: 0, charSpace: 0, wordSpace: 0, hScale: 1, leading: 0, rise: 0, mode: 0,
  };
  const stack: (typeof s)[] = [];
  let tm: Matrix = [1, 0, 0, 1, 0, 0];
  let line: Matrix = tm;
  const color = (v: any) => (typeof v === 'string' && /^#[0-9a-f]{6}/i.test(v) ? v.slice(1, 7).toUpperCase().replace('2C2E35', PRINT_BLACK) : null);
  const moveLine = (x: number, y: number) => { line = mul(line, [1, 0, 0, 1, x, y]); tm = line; };

  // A character of an icon font as its outline: what it is called in the font says nothing.
  const iconGlyph = (g: any, m: Matrix, fill: string): Shape | null => {
    const code = g.unicode ?? '';
    if (!s.font.icons && (cleanText(code) || !/[\ue000-\uf8ff]/.test(code))) return null;
    const id = `${s.font.id}_path_${g.fontChar}`;
    const path = page.commonObjs.has(id) && page.commonObjs.get(id)?.path;
    if (!path?.length) return null;
    const shape = shapeOf(path, (x, y) => at(m, x * s.size * s.hScale, y * s.size + s.rise), paintOf(fill, s.fillAlpha), fill);
    return shape && isSmall(shape) ? shape : null;
  };

  const show = (items: any[]) => {
    if (!s.font) return;
    const scale = s.font.fontMatrix?.[0] ?? 0.001;
    for (const g of items) {
      if (typeof g === 'number') {
        tm = mul(tm, [1, 0, 0, 1, (-g / 1000) * s.size * s.hScale, 0]);
        continue;
      }
      if (!g) continue;
      const width = (g.width ?? 0) * scale * s.size;
      const m = mul(s.ctm, tm);
      const from = at(m, 0, s.rise);
      const to = at(m, width * s.hScale, s.rise);
      const size = Math.abs(s.size) * Math.hypot(m[2], m[3]);
      // Slanted or vertical text is decoration; modes 3 and 7 draw nothing.
      if (Math.abs(to.y - from.y) < 0.05 + Math.abs(to.x - from.x) * 0.02 && to.x >= from.x && s.mode !== 3 && s.mode !== 7 && size > 2) {
        const f: FontLook = s.font.look;
        const fill = s.mode === 1 ? s.stroke : s.fill;
        const icon = iconGlyph(g, m, fill);
        if (icon) shapes.push(icon);
        const key = `${f.face ?? f.family}|${f.bold}|${f.italic}|${Math.round(size * 2)}|${fill}`;
        let look = looks.get(key);
        if (!look) looks.set(key, (look = { key, family: f.family, face: f.face, bold: f.bold, italic: f.italic, size: Math.round(size * 2) / 2, color: fill, ascent: f.ascent, descent: f.descent, generic: f.generic }));
        if (!icon) glyphs.push({ text: cleanText(g.unicode ?? ''), x0: from.x, x1: to.x, y: from.y, look, tracking: 0 });
      }
      tm = mul(tm, [1, 0, 0, 1, (width + s.charSpace + (g.isSpace ? s.wordSpace : 0)) * s.hScale, 0]);
    }
  };

  for (let i = 0; i < ops.fnArray.length; i++) {
    const a = ops.argsArray[i];
    switch (ops.fnArray[i]) {
      case OPS.save: stack.push({ ...s }); break;
      case OPS.restore: s = stack.pop() ?? s; break;
      case OPS.transform: s.ctm = mul(s.ctm, a as Matrix); break;
      case OPS.paintFormXObjectBegin: stack.push({ ...s }); if (a[0]) s.ctm = mul(s.ctm, [...a[0]] as Matrix); break;
      case OPS.paintFormXObjectEnd: s = stack.pop() ?? s; break;
      case OPS.setFillRGBColor: s.fill = color(a[0]) ?? s.fill; break;
      case OPS.setStrokeRGBColor: s.stroke = color(a[0]) ?? s.stroke; break;
      case OPS.setLineWidth: s.lineWidth = a[0]; break;
      case OPS.setLineCap: s.cap = a[0]; break;
      case OPS.setLineJoin: s.join = a[0]; break;
      case OPS.setGState:
        for (const [name, value] of a[0]) {
          if (name === 'ca') s.fillAlpha = value;
          else if (name === 'CA') s.strokeAlpha = value;
          else if (name === 'LW') s.lineWidth = value;
          else if (name === 'LC') s.cap = value;
          else if (name === 'LJ') s.join = value;
        }
        break;
      case OPS.beginText: tm = line = [1, 0, 0, 1, 0, 0]; break;
      case OPS.setTextMatrix: { const m = a[0]?.length === 6 ? a[0] : a; tm = line = [m[0], m[1], m[2], m[3], m[4], m[5]]; break; }
      case OPS.moveText: moveLine(a[0], a[1]); break;
      case OPS.setLeadingMoveText: s.leading = -a[1]; moveLine(a[0], a[1]); break;
      case OPS.setLeading: s.leading = -a[0]; break;
      case OPS.nextLine: moveLine(0, -s.leading); break;
      case OPS.setCharSpacing: s.charSpace = a[0]; break;
      case OPS.setWordSpacing: s.wordSpace = a[0]; break;
      case OPS.setHScale: s.hScale = a[0] / 100; break;
      case OPS.setTextRise: s.rise = a[0]; break;
      case OPS.setTextRenderingMode: s.mode = a[0]; break;
      case OPS.setFont: {
        const [id, size] = a as [string, number];
        s.font = fonts.get(id);
        s.size = size;
        break;
      }
      case OPS.showText: show(a[0]); break;
      case OPS.paintImageXObject: {
        const store = String(a[0]).startsWith('g_') ? page.commonObjs : page.objs;
        const image: any = await new Promise((resolve) => store.get(a[0], resolve));
        const [p, q] = [at(s.ctm, 0, 0), at(s.ctm, 1, 1)];
        const box = { x: Math.min(p.x, q.x), y: Math.min(p.y, q.y), width: Math.abs(p.x - q.x), height: Math.abs(p.y - q.y) };
        if (box.width < 20 || box.height < 20) {
          const src = box.width > 1 && box.height > 1 && imageUrl(image);
          const edge = { x0: box.x, y0: box.y, x1: box.x + box.width, y1: box.y + box.height };
          if (src && isSmall({ ...edge, color: '' })) shapes.push({ ...edge, color: '', ops: 'ML', at: [edge.x0, edge.y0, edge.x1, edge.y1], paint: '', image: src });
          break;
        }
        // A photo or logo; anything larger is a scan or background.
        if (box.width > viewport.width * 0.5 || box.height > viewport.height * 0.35) break;
        const src = imageUrl(image);
        if (src) pictures.push({ ...box, src });
        break;
      }
      case OPS.constructPath: readPath(a, { ...s }, OPS, boxes, rules, dots, shapes); break;
    }
  }

  const visible = glyphs.filter((g) => g.text && g.x1 > 0 && g.x0 < viewport.width && g.y > 0 && g.y < viewport.height);
  // Sorts the small shapes into icons and the dots, boxes and rules that are left.
  const alone = placeIcons(shapes, visible, boxes, looks, icons);
  pictures.push(...alone.map(({ drawing: d, src }) => ({ x: d.x0, y: d.y0, width: d.x1 - d.x0, height: d.y1 - d.y0, src })));
  // A dot that starts no line is still a drawing when text is beside it, like a skill rating.
  const loose: Shape[] = [];
  for (const d of dots) {
    const bullet = drawnBullet(d, visible, looks);
    if (bullet.length) visible.push(...bullet);
    else loose.push(dotShape(d));
  }
  placeIcons(loose, visible, boxes, looks, icons);
  for (const g of visible) {
    const x = (g.x0 + g.x1) / 2;
    const y = g.y - g.look.size * 0.3;
    g.link = links.find((l) => x >= l.x0 && x <= l.x1 && y >= l.y0 && y <= l.y1)?.url;
  }
  return { width: viewport.width, height: viewport.height, glyphs: visible, boxes, rules: joinRules(rules), pictures };
}

// Ligatures as letters, odd spaces as plain ones; an icon font's private characters mean nothing
// outside that font, except the bullet Symbol and Wingdings put there.
function cleanText(text: string): string {
  return text
    .replace(/[\uf0b7\uf06c\uf09f]/g, '•').replace(/\uf0a7/g, '▪').replace(/\uf0d8/g, '➢').replace(/\uf0fc/g, '✓')
    .replace(/[\ufb00-\ufb06]/g, (c) => c.normalize('NFKC'))
    .replace(/[\s\u00a0\u2000-\u200a]/g, ' ')
    .replace(/[\u0000-\u001f\u00ad\u200b-\u200f\ufeff\ufffd\ue000-\uf8ff]/g, '');
}

// Draw commands inside a path, as pdf.js encodes them, with how many coordinates each takes.
const PATH_ARGS: Record<number, number> = { 0: 2, 1: 2, 2: 6, 3: 4, 4: 0 };

interface Pen { ctm: Matrix; fill: string; stroke: string; lineWidth: number; cap: number; join: number; fillAlpha: number; strokeAlpha: number }

/** How SVG paints a fill, a stroke or both. */
function paintOf(fill: string | null, alpha: number, stroke?: { color: string; width: number; cap: number; join: number; alpha: number }, evenOdd = false): string {
  const out = [fill ? `fill="#${fill}"` : 'fill="none"'];
  if (fill && evenOdd) out.push('fill-rule="evenodd"');
  if (fill && alpha < 1) out.push(`fill-opacity="${alpha}"`);
  if (stroke) {
    out.push(`stroke="#${stroke.color}" stroke-width="${Math.round(stroke.width * 100) / 100}"`);
    if (stroke.cap) out.push(`stroke-linecap="${stroke.cap === 1 ? 'round' : 'square'}"`);
    if (stroke.join) out.push(`stroke-linejoin="${stroke.join === 1 ? 'round' : 'bevel'}"`);
    if (stroke.alpha < 1) out.push(`stroke-opacity="${stroke.alpha}"`);
  }
  return out.join(' ');
}

function readPath(args: any[], s: Pen, OPS: Record<string, number>, boxes: Box[], rules: Rule[], dots: Dot[], small: Shape[]): void {
  const [paint, [path]] = args;
  if (!path?.length) return;
  const fills = [OPS.fill, OPS.eoFill, OPS.fillStroke, OPS.eoFillStroke, OPS.closeFillStroke, OPS.closeEOFillStroke].includes(paint);
  const strokes = [OPS.stroke, OPS.closeStroke].includes(paint);
  if (!fills && !strokes) return;
  const shapes: { points: { x: number; y: number }[]; curved: boolean }[] = [];
  for (let i = 0; i < path.length;) {
    const op = path[i++];
    const count = PATH_ARGS[op];
    if (count === undefined) return;
    if (op === 0) shapes.push({ points: [], curved: false });
    const shape = shapes.at(-1);
    if (shape && count) {
      shape.curved ||= op > 1;
      shape.points.push(at(s.ctm, path[i + count - 2], path[i + count - 1]));
    }
    i += count;
  }
  // What the path is on its own. Every part of a small one is known for sure only once the whole
  // page is read: a dot may be a bullet or an eye in an icon.
  const plain: (() => void)[] = [];
  let odd = false;
  for (const { points, curved } of shapes) {
    if (points.length < 2) continue;
    const xs = points.map((p) => p.x);
    const ys = points.map((p) => p.y);
    const box = { x0: Math.min(...xs), x1: Math.max(...xs), y0: Math.min(...ys), y1: Math.max(...ys) };
    const height = box.y1 - box.y0;
    if (strokes) {
      const width = Math.max(0.25, s.lineWidth * Math.hypot(s.ctm[0], s.ctm[1]));
      if (height < 0.5 && box.x1 - box.x0 > 4) plain.push(() => rules.push({ x0: box.x0, x1: box.x1, y: box.y0, width, color: s.stroke }));
      else odd = true;
      continue;
    }
    const width = box.x1 - box.x0;
    if (width > 1 && width < 9 && Math.abs(width - height) < 0.6) { plain.push(() => dots.push({ ...box, color: s.fill, round: curved })); continue; }
    // A rounded box still counts as one; a drawn icon or logo outline doesn't.
    const square = points.every((p) => Math.min(p.x - box.x0, box.x1 - p.x) < 0.5 || Math.min(p.y - box.y0, box.y1 - p.y) < 0.5);
    if (!square || (curved && box.x1 - box.x0 < 20)) { odd = true; continue; }
    if (height <= 3.5 && box.x1 - box.x0 > height * 3) plain.push(() => rules.push({ x0: box.x0, x1: box.x1, y: (box.y0 + box.y1) / 2, width: Math.max(0.25, height), color: s.fill }));
    else if (height > 3.5) plain.push(() => boxes.push({ ...box, color: s.fill }));
  }
  const settle = () => plain.forEach((add) => add());
  const paintsStroke = strokes || [OPS.fillStroke, OPS.eoFillStroke, OPS.closeFillStroke, OPS.closeEOFillStroke].includes(paint);
  const width = Math.max(0.25, s.lineWidth * Math.hypot(s.ctm[0], s.ctm[1]));
  const stroke = paintsStroke ? { color: s.stroke, width, cap: s.cap, join: s.join, alpha: s.strokeAlpha } : undefined;
  const closes = [OPS.closeStroke, OPS.closeFillStroke, OPS.closeEOFillStroke].includes(paint);
  const evenOdd = [OPS.eoFill, OPS.eoFillStroke, OPS.closeEOFillStroke].includes(paint);
  const shape = shapeOf(closes ? [...path, 4] : path, (x, y) => at(s.ctm, x, y), paintOf(fills ? s.fill : null, s.fillAlpha, stroke, evenOdd), fills ? s.fill : s.stroke, stroke ? width : 0);
  if (!shape || !isSmall(shape)) settle();
  else if (odd) small.push(shape);
  else if (plain.length) small.push({ ...shape, plain: settle });
}

interface Dot extends Box { round: boolean }

/** A bullet drawn as a small shape instead of typed, as a character at the start of its line. */
function drawnBullet(dot: Dot, glyphs: Glyph[], looks: Map<string, Look>): Glyph[] {
  const middle = (dot.y0 + dot.y1) / 2;
  const beside = glyphs.filter((g) => g.text !== ' ' && middle < g.y && middle > g.y - g.look.size * 0.8);
  const text = beside.filter((g) => g.x0 >= dot.x1 && g.x0 - dot.x1 < 30).sort((a, b) => a.x0 - b.x0)[0];
  if (!text || beside.some((g) => g.x1 <= dot.x0 + 0.5 && dot.x0 - g.x1 < 12)) return [];
  const key = `${text.look.key}|${dot.color}`;
  if (!looks.has(key)) looks.set(key, { ...text.look, key, bold: false, italic: false, color: dot.color });
  return [{ text: dot.round ? '•' : '▪', x0: dot.x0, x1: dot.x1, y: text.y, look: looks.get(key)!, tracking: 0 }];
}

// One rule is often drawn in pieces.
function joinRules(rules: Rule[]): Rule[] {
  const out: Rule[] = [];
  for (const r of [...rules].sort((a, b) => a.y - b.y || a.x0 - b.x0)) {
    const last = out.at(-1);
    if (last && Math.abs(last.y - r.y) < 0.6 && r.x0 <= last.x1 + 1.5 && last.color === r.color) last.x1 = Math.max(last.x1, r.x1);
    else out.push({ ...r });
  }
  return out;
}

/** Glyphs as lines of text, top to bottom, each sorted left to right without doubled glyphs. */
export function toLines(glyphs: Glyph[], page: number): TextLine[] {
  const rows: { y: number; size: number; glyphs: Glyph[] }[] = [];
  for (const g of [...glyphs].sort((a, b) => a.y - b.y)) {
    const row = rows.at(-1);
    if (row && g.y - row.y < 0.3 * Math.min(row.size, g.look.size)) {
      row.glyphs.push(g);
      if (g.look.size > row.size) row.size = g.look.size;
    } else rows.push({ y: g.y, size: g.look.size, glyphs: [g] });
  }
  return rows.flatMap((row) => {
    const sorted = row.glyphs.sort((a, b) => a.x0 - b.x0);
    // Fake bold draws a glyph twice, a hair apart.
    const once = sorted.filter((g, i) => !sorted.slice(Math.max(0, i - 3), i).some((o) => o.text === g.text && o.text !== ' ' && g.x0 - o.x0 < 0.12 * g.look.size));
    while (once[0]?.text === ' ') once.shift();
    while (once.at(-1)?.text === ' ') once.pop();
    if (!once.length) return [];
    // The baseline most of the text sits on, not a superscript's.
    const main = once.reduce((a, b) => (b.look.size > a.look.size ? b : a));
    return [{ page, y: main.y, x0: once[0].x0, x1: once.at(-1)!.x1, size: main.look.size, glyphs: once }];
  });
}

/**
 * Takes the running header and footer off the pages: lines near the top or bottom edge that
 * repeat from page to page, apart from a page number.
 */
export function takeHeaders(layout: PdfLayout): { header: HeaderLine[]; footer: HeaderLine[] } {
  const out = { header: [] as HeaderLine[], footer: [] as HeaderLine[] };
  const total = layout.pages.length;
  if (total < 2) return out;
  const text = (l: TextLine) => l.glyphs.map((g) => g.text).join('').replace(/\s+/g, '');
  const edges = layout.pages.map((p, i) => {
    const lines = toLines(p.glyphs, i);
    return { header: lines.filter((l) => l.y < p.height * 0.09), footer: lines.filter((l) => l.y > p.height * 0.91) };
  });
  const last = edges[total - 1];
  for (const where of ['header', 'footer'] as const) {
    for (const line of last[where]) {
      // A first page often has none, so the last two pages decide.
      const mask = (l: TextLine, n: number) => text(l).replace(/\d+/g, (d) => (Number(d) === n ? '#' : d));
      const wanted = mask(line, total);
      const twins = edges.map((e, i) => e[where].find((l) => Math.abs(l.y - line.y) < 3 && (mask(l, i + 1) === wanted || text(l) === text(line)
        || mask(l, i + 1).replace(new RegExp(`${total}$`), '#') === wanted)));
      if (!twins[total - 2]) continue;
      out[where].push({ line, paged: text(twins[total - 2]!) !== text(line), page: total });
      twins.forEach((t, i) => {
        if (!t) return;
        const gone = new Set(t.glyphs);
        layout.pages[i].glyphs = layout.pages[i].glyphs.filter((g) => !gone.has(g));
      });
    }
  }
  return out;
}

/** A decoded PDF image as a PNG data URL; null for the one-bit kind, which is never a photo. */
function imageUrl(image: { width: number; height: number; kind: number; data?: Uint8ClampedArray } | null): string | null {
  const channels = image?.kind === 3 ? 4 : image?.kind === 2 ? 3 : 0;
  if (!image?.data || !channels || image.width * image.height > 9_000_000) return null;
  const stride = image.width * channels;
  const rows = Buffer.alloc((stride + 1) * image.height);
  for (let y = 0; y < image.height; y++) rows.set(image.data.subarray(y * stride, (y + 1) * stride), y * (stride + 1) + 1);
  const chunk = (type: string, data: Buffer) => {
    const out = Buffer.alloc(data.length + 12);
    out.writeUInt32BE(data.length, 0);
    out.write(type, 4, 'latin1');
    data.copy(out, 8);
    out.writeUInt32BE(crc32(out.subarray(4, data.length + 8)), data.length + 8);
    return out;
  };
  const head = Buffer.alloc(13);
  head.writeUInt32BE(image.width, 0);
  head.writeUInt32BE(image.height, 4);
  head.set([8, channels === 4 ? 6 : 2, 0, 0, 0], 8);
  const png = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', head), chunk('IDAT', deflateSync(rows)), chunk('IEND', Buffer.alloc(0))]);
  return `data:image/png;base64,${png.toString('base64')}`;
}
