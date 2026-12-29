import type { FontLook } from './pdf-layout.js';
import type { FontFace } from './resume-html.js';

/**
 * The fonts inside a PDF, made usable for a new document: a resume's own lettering seldom exists
 * on another computer. A PDF only holds the letters it uses, so a face lists the ones it has and
 * the browser takes the rest from the installed font of that name, or the nearest standard one.
 */

/** One character of a PDF font as it is used in the document; `width` is in ems. */
interface Char { fontChar: string; width: number }
export interface FontUse {
  id: string;
  /** What the PDF calls it. */
  name: string;
  chars: Map<string, Char>;
  /** How far letters were moved apart, by pair, in ems. */
  pairs: Map<string, number[]>;
  outline(fontChar: string): ArrayLike<number> | null;
}

// ---------------------------------------------------------------- weight and slant

export interface Stroke { stem: number; slant: number }
// Letters whose leftmost stroke is an upright stem.
const STEMMED = 'HIlhnrkbpKLEFDPRBNmi';

/** How thick and how slanted a font's upright strokes are, measured on its letters; null when it has too few. */
export function measureStroke(font: FontUse): Stroke | null {
  const stems: number[] = [];
  const slants: number[] = [];
  for (const letter of STEMMED) {
    const char = font.chars.get(letter);
    const path = char && font.outline(char.fontChar);
    if (!path?.length) continue;
    const lines = flatten(path);
    // Between the serifs and below the arch of an n.
    const [low, high] = [0.14, 0.32].map((y) => firstStroke(lines, y));
    if (!low || !high) continue;
    stems.push((low.x1 - low.x0 + high.x1 - high.x0) / 2);
    slants.push((high.x0 + high.x1 - low.x0 - low.x1) / 2 / 0.18);
  }
  if (stems.length < 2) return null;
  const middle = (list: number[]) => list.sort((a, b) => a - b)[Math.floor(list.length / 2)];
  return { stem: middle(stems), slant: middle(slants) };
}

type Line = [number, number, number, number];
function flatten(path: ArrayLike<number>): Line[] {
  const out: Line[] = [];
  let [x, y, startX, startY] = [0, 0, 0, 0];
  const to = (nx: number, ny: number) => { out.push([x, y, nx, ny]); [x, y] = [nx, ny]; };
  for (let i = 0; i < path.length;) {
    const op = path[i++];
    if (op === 0) { to(startX, startY); [x, y] = [startX, startY] = [path[i], path[i + 1]]; i += 2; }
    else if (op === 1) { to(path[i], path[i + 1]); i += 2; }
    else if (op === 2 || op === 3) {
      const n = op === 2 ? 3 : 2;
      const p = [x, y, ...Array.from({ length: n * 2 }, (_, k) => path[i + k])];
      i += n * 2;
      for (let s = 1; s <= 8; s++) {
        const [t, u] = [s / 8, 1 - s / 8];
        const k = n === 3 ? [u * u * u, 3 * u * u * t, 3 * u * t * t, t * t * t] : [u * u, 2 * u * t, t * t];
        to(k.reduce((sum, w, j) => sum + w * p[j * 2], 0), k.reduce((sum, w, j) => sum + w * p[j * 2 + 1], 0));
      }
    } else if (op === 4) to(startX, startY);
    else return [];
  }
  to(startX, startY);
  return out;
}

function firstStroke(lines: Line[], y: number): { x0: number; x1: number } | null {
  const hits = lines.filter(([, a, , b]) => (a <= y) !== (b <= y))
    .map(([ax, ay, bx, by]) => ({ x: ax + ((y - ay) / (by - ay)) * (bx - ax), turn: by > ay ? 1 : -1 })).sort((a, b) => a.x - b.x);
  let depth = 0;
  for (const h of hits) {
    depth += h.turn;
    if (!depth) return { x0: hits[0].x, x1: h.x };
  }
  return null;
}

/**
 * Some programs embed every weight of a font under the regular one's name. Among fonts that share
 * a name, the clearly thicker ones are bold and the slanted ones italic.
 */
export function styleByShape(fonts: { name: string; stroke: Stroke | null }[]): { bold: boolean; italic: boolean }[] {
  return fonts.map(({ name, stroke }) => {
    const same = fonts.filter((f) => f.stroke && f.name === name).map((f) => f.stroke!);
    if (!stroke || same.length < 2) return { bold: false, italic: false };
    const upright = same.reduce((a, b) => (Math.abs(b.slant) < Math.abs(a.slant) ? b : a)).slant;
    return { bold: stroke.stem > 1.25 * Math.min(...same.map((s) => s.stem)), italic: stroke.slant - upright > 0.08 };
  });
}

// ---------------------------------------------------------------- web fonts

/** The faces of one family, weight and slant: a PDF often splits a font into several subsets. */
export function webFaces(fonts: FontUse[], look: FontLook): FontFace[] {
  const { bold, italic } = look;
  const taken = new Set<string>();
  const faces = fonts.flatMap((font) => {
    const chars = new Map([...font.chars].filter(([c]) => !taken.has(c)));
    if (!chars.size) return [];
    try {
      const made = webFont({ ...font, chars }, look);
      if (!made) return [];
      made.chars.forEach((c) => taken.add(c));
      return [{ family: look.face!, bold, italic, chars: made.chars.join(''), src: `data:font/ttf;base64,${made.data.toString('base64')}` }];
    } catch {
      return []; // a damaged font: the installed one is used
    }
  });
  // CSS takes a line's height from the first font that covers the space.
  if (faces.length && !taken.has(' ')) faces[0].chars += ' ';
  return faces;
}

// Units per em of the fonts made here.
const EM = 4096;

/**
 * A TrueType font of the characters the PDF shows, drawn from their outlines: what is embedded can
 * be in any format, with its characters under codes of its own.
 */
function webFont(font: FontUse, look: FontLook): { data: Buffer; chars: string[] } | null {
  const drawn: { char: string; body: Buffer; box: number[]; points: number; contours: number; width: number }[] = [];
  for (const [char, { fontChar, width }] of font.chars) {
    const path = font.outline(fontChar);
    if (!path?.length && char !== ' ') continue;
    drawn.push({ char, width: Math.round(width * EM), ...glyphOf(char === ' ' ? [] : path!) });
  }
  if (!drawn.some((g) => g.contours)) return null;
  const all = [{ char: '', width: EM / 2, ...glyphOf([]) }, ...drawn];
  const glyphs = new Map(drawn.map((g, i) => [g.char, i + 1]));
  const inked = all.filter((g) => g.contours);
  const box = [0, 1, 2, 3].map((i) => (i < 2 ? Math.min : Math.max)(...inked.map((g) => g.box[i])));
  // The line metrics the page's measures are worked out with, wherever a program looks for them.
  const [up, down] = [Math.round(look.ascent * EM), Math.round(look.descent * EM)];
  const widest = Math.max(...all.map((g) => g.width));
  const [weight, style] = [look.bold ? 700 : 400, (look.bold ? 1 : 0) | (look.italic ? 2 : 0)];
  const codes = drawn.map((g) => g.char.codePointAt(0)!);
  let at = 0;
  const loca = longs(...all.map((g) => (at += g.body.length) - g.body.length), at);
  const tables = new Map<string, Buffer>([
    ['head', Buffer.concat([longs(0x10000, 0x10000, 0, 0x5f0f3cf5), words(3, EM), longs(0, 0, 0, 0), words(...box, style, 6, 2, 1, 0)])],
    ['hhea', Buffer.concat([longs(0x10000), words(up, -down, 0, widest, 0, 0, box[2], 1, 0, 0, 0, 0, 0, 0, 0, all.length)])],
    ['maxp', Buffer.concat([longs(0x10000), words(all.length, Math.max(...all.map((g) => g.points)), Math.max(...all.map((g) => g.contours)), 0, 0, 1, 0, 0, 0, 0, 0, 0, 0, 0)])],
    ['OS/2', Buffer.concat([
      words(4, EM / 2, weight, 5, 0, EM * 0.65, EM * 0.6, 0, EM * 0.075, EM * 0.65, EM * 0.6, 0, EM * 0.35, EM * 0.05, EM * 0.26, 0), Buffer.alloc(10), longs(1, 0, 0, 0), Buffer.from('NONE'),
      words((look.italic ? 1 : 0) | (look.bold ? 0x20 : 0) | (style ? 0 : 0x40), Math.min(...codes, 0xffff), Math.min(Math.max(...codes), 0xffff), up, -down, 0, up, down), longs(1, 0), words(EM * 0.5, EM * 0.7, 0, 32, 1),
    ])],
    ['hmtx', words(...all.flatMap((g) => [g.width, g.box[0]]))],
    ['cmap', writeCmap([...glyphs].map(([c, id]) => [c.codePointAt(0)!, id]))],
    ['loca', loca],
    ['glyf', Buffer.concat(all.map((g) => g.body))],
    ['name', writeName(font.name)],
    ['post', Buffer.concat([longs(0x30000, look.italic ? -12 * 65536 : 0), words(-EM * 0.1, EM * 0.05), longs(0, 0, 0, 0, 0)])],
  ]);
  const kern = writeKern(font, glyphs);
  if (kern) tables.set('kern', kern);
  return { data: writeFont(tables), chars: [...glyphs.keys()] };
}

/** An outline as a TrueType glyph, which knows only quadratic curves. */
function glyphOf(path: ArrayLike<number>): { body: Buffer; box: number[]; points: number; contours: number } {
  type Point = { x: number; y: number; on: boolean };
  const contours: Point[][] = [];
  const add = (x: number, y: number, on: boolean) => contours.at(-1)?.push({ x: Math.round(x * EM), y: Math.round(y * EM), on });
  let [x, y] = [0, 0];
  for (let i = 0; i < path.length;) {
    const op = path[i++];
    const p = Array.from({ length: [2, 2, 6, 4, 0][op] ?? 0 }, (_, k) => path[i + k]);
    i += p.length;
    if (op === 0) contours.push([]);
    if (op < 2) add(p[0], p[1], true);
    else if (op === 3) { add(p[0], p[1], false); add(p[2], p[3], true); }
    else if (op === 2) {
      // Four quadratic pieces follow a cubic curve to within a hair.
      const on = (a: number, b: number, c: number, d: number, t: number) => (1 - t) ** 3 * a + 3 * (1 - t) ** 2 * t * b + 3 * (1 - t) * t * t * c + t ** 3 * d;
      const slope = (a: number, b: number, c: number, d: number, t: number) => 3 * ((1 - t) ** 2 * (b - a) + 2 * (1 - t) * t * (c - b) + t * t * (d - c));
      const [cx, cy] = [[x, p[0], p[2], p[4]], [y, p[1], p[3], p[5]]] as [number, number, number, number][];
      for (let n = 0; n < 4; n++) {
        const [t, u] = [n / 4, (n + 1) / 4];
        // The control point that keeps the piece's direction at both ends, on average.
        const control = (c: [number, number, number, number]) => (on(...c, t) + on(...c, u)) / 2 + (slope(...c, t) - slope(...c, u)) / 16;
        add(control(cx), control(cy), false);
        add(on(...cx, u), on(...cy, u), true);
      }
    }
    if (p.length) [x, y] = p.slice(-2);
  }
  // A contour closes by itself; drawing back to its start would double the point.
  for (const c of contours) while (c.length > 1 && c.at(-1)!.on && c.at(-1)!.x === c[0].x && c.at(-1)!.y === c[0].y) c.pop();
  const real = contours.filter((c) => c.length > 2);
  const flat = real.flat();
  if (!flat.length) return { body: Buffer.alloc(0), box: [0, 0, 0, 0], points: 0, contours: 0 };
  const box = [Math.min(...flat.map((p) => p.x)), Math.min(...flat.map((p) => p.y)), Math.max(...flat.map((p) => p.x)), Math.max(...flat.map((p) => p.y))];
  let end = -1;
  const steps = (key: 'x' | 'y') => words(...flat.map((p, i) => p[key] - (flat[i - 1]?.[key] ?? 0)));
  const body = Buffer.concat([words(real.length, ...box, ...real.map((c) => (end += c.length)), 0), Buffer.from(flat.map((p) => Number(p.on))), steps('x'), steps('y')]);
  return { body: Buffer.concat([body, Buffer.alloc(-body.length & 3)]), box, points: flat.length, contours: real.length };
}

const words = (...n: number[]) => { const b = Buffer.alloc(n.length * 2); n.forEach((v, i) => b.writeUInt16BE(Math.round(v) & 0xffff, i * 2)); return b; };
const longs = (...n: number[]) => { const b = Buffer.alloc(n.length * 4); n.forEach((v, i) => b.writeUInt32BE(v >>> 0, i * 4)); return b; };

function writeCmap(map: [number, number][]): Buffer {
  const sorted = map.sort((a, b) => a[0] - b[0]);
  const low = [...sorted.filter(([c]) => c < 0xffff), [0xffff, 0]];
  const n = low.length;
  const log = Math.floor(Math.log2(n));
  const search = 2 * 2 ** log;
  const four = Buffer.concat([
    words(4, 16 + 8 * n, 0, 2 * n, search, log, 2 * n - search), words(...low.map(([c]) => c)), words(0),
    words(...low.map(([c]) => c)), words(...low.map(([c, id]) => (c === 0xffff ? 1 : id - c))), words(...low.map(() => 0)),
  ]);
  const twelve = Buffer.concat([words(12, 0), longs(16 + 12 * sorted.length, 0, sorted.length), ...sorted.map(([c, id]) => longs(c, c, id))]);
  return Buffer.concat([words(0, 2, 3, 1), longs(20), words(3, 10), longs(20 + four.length), four, twelve]);
}

/** What the new PDF calls the font: its own name, without the marks of a subset. */
function writeName(name: string): Buffer {
  const [family, style = 'Regular'] = name.split('-');
  const rows = [[1, family], [2, style], [4, name], [6, name]].map(([id, text]) => ({ id: id as number, text: Buffer.from(text as string, 'utf16le').swap16() }));
  let at = 0;
  const heads = rows.map(({ id, text }) => { at += text.length; return words(3, 1, 0x409, id, text.length, at - text.length); });
  return Buffer.concat([words(0, rows.length, 6 + 12 * rows.length), ...heads, ...rows.map((r) => r.text)]);
}

/** Kerning as the PDF applies it: subsets lose the font's own table. */
function writeKern(font: FontUse, glyphs: Map<string, number>): Buffer | null {
  const all = [...font.pairs.values()].flat();
  // Moving most letters is letter spacing or justified text, not kerning.
  if (all.filter((n) => Math.abs(n) > 0.002).length > all.length * 0.5) return null;
  const rows: [number, number, number][] = [];
  for (const [pair, moves] of font.pairs) {
    const [a, b] = [...pair].map((c) => glyphs.get(c));
    const move = [...moves].sort((x, y) => x - y)[Math.floor(moves.length / 2)];
    if (a && b && Math.abs(move) > 0.002 && Math.abs(move) < 0.25) rows.push([a, b, Math.round(move * EM)]);
  }
  if (!rows.length) return null;
  rows.sort((x, y) => x[0] - y[0] || x[1] - y[1]);
  const once = rows.filter((r, i) => !i || r[0] !== rows[i - 1][0] || r[1] !== rows[i - 1][1]);
  const log = Math.floor(Math.log2(once.length));
  const search = 6 * 2 ** log;
  return Buffer.concat([words(0, 1, 0, 14 + 6 * once.length, 1, once.length, search, log, 6 * once.length - search), ...once.map((r) => words(...r))]);
}

function writeFont(tables: Map<string, Buffer>): Buffer {
  const list = [...tables].sort(([a], [b]) => (a < b ? -1 : 1));
  const log = Math.floor(Math.log2(list.length));
  const search = 16 * 2 ** log;
  let at = 12 + 16 * list.length;
  const heads: Buffer[] = [];
  const bodies: Buffer[] = [];
  for (const [tag, body] of list) {
    const padded = Buffer.concat([body, Buffer.alloc(-body.length & 3)]);
    let sum = 0;
    for (let i = 0; i < padded.length; i += 4) sum = (sum + padded.readUInt32BE(i)) >>> 0;
    heads.push(Buffer.from(tag, 'latin1'), longs(sum, at, body.length));
    bodies.push(padded);
    at += padded.length;
  }
  return Buffer.concat([longs(0x10000), words(list.length, search, log, 16 * list.length - search), ...heads, ...bodies]);
}
