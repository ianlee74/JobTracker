import type { Icon } from './resume-html.js';
import type { Box, Glyph, Look } from './pdf-types.js';

/**
 * The small drawings in a resume: contact icons, check marks used as bullets. A PDF has them as
 * outlines, as characters of an icon font, or as little images. Each becomes an SVG and takes a
 * place in its line of text, like a character.
 */

/** The character that stands for an icon in the text. */
export const ICON = '\ufffc';
/** The largest icon, in points. */
export const MAX_ICON = 40;
// More small shapes than this on a page is a chart or a pattern.
const MAX_SHAPES = 1500;

/** One painted path or image. `ops` are SVG commands, each with this many of `at`'s numbers, in page points. */
export interface Shape extends Box {
  ops: string;
  at: number[];
  /** SVG attributes that paint it. */
  paint: string;
  /** Data URL, when it is an image instead of a path. */
  image?: string;
  /** What to do with it when it turns out to be no part of an icon: a dot, a box or a rule. */
  plain?: () => void;
}
interface Drawing extends Box { shapes: Shape[] }

/** Fonts whose characters are all pictures. */
export const isIconFont = (name: string) => /awesome|icon|icomoon|octicon|typicon|entypo|feather|material ?(?:design|symbols)|webding/i.test(name);

// Path commands as pdf.js encodes them.
const COMMANDS: Record<number, [string, number]> = { 0: ['M', 2], 1: ['L', 2], 2: ['C', 6], 3: ['Q', 4], 4: ['Z', 0] };

/** A pdf.js path as a shape, with `place` taking its coordinates to the page's. */
export function shapeOf(path: ArrayLike<number>, place: (x: number, y: number) => { x: number; y: number }, paint: string, color: string, lineWidth = 0): Shape | null {
  let ops = '';
  const out: number[] = [];
  const box = { x0: Infinity, x1: -Infinity, y0: Infinity, y1: -Infinity };
  const reach = (x: number, y: number) => {
    box.x0 = Math.min(box.x0, x); box.x1 = Math.max(box.x1, x);
    box.y0 = Math.min(box.y0, y); box.y1 = Math.max(box.y1, y);
  };
  for (let i = 0; i < path.length;) {
    const command = COMMANDS[path[i++]];
    if (!command) return null;
    const [letter, count] = command;
    const points = out.slice(-2);
    for (let j = 0; j < count; j += 2) {
      const p = place(path[i + j], path[i + j + 1]);
      out.push(p.x, p.y);
      points.push(p.x, p.y);
    }
    i += count;
    ops += letter;
    if (letter === 'M' || letter === 'L') reach(points.at(-2)!, points.at(-1)!);
    // A curve stays inside its control points, but seldom reaches them.
    else if (count) for (let t = 0.125; t <= 1; t += 0.125) reach(bezier(points, 0, t), bezier(points, 1, t));
  }
  if (!(box.x1 >= box.x0)) return null;
  const half = lineWidth / 2;
  return { ops, at: out, paint, color, x0: box.x0 - half, x1: box.x1 + half, y0: box.y0 - half, y1: box.y1 + half };
}

/** A circle or square filling its box. */
export function dotShape({ x0, x1, y0, y1, color, round }: Box & { round: boolean }): Shape {
  const [x, y, k] = [(x0 + x1) / 2, (y0 + y1) / 2, ((x1 - x0) / 2) * 0.5523];
  return {
    x0, x1, y0, y1, color, paint: `fill="#${color}"`,
    ops: round ? 'MCCCCZ' : 'MLLLZ',
    at: round
      ? [x1, y, x1, y + k, x + k, y1, x, y1, x - k, y1, x0, y + k, x0, y, x0, y - k, x - k, y0, x, y0, x + k, y0, x1, y - k, x1, y]
      : [x0, y0, x1, y0, x1, y1, x0, y1],
  };
}

function bezier(points: number[], axis: number, t: number): number {
  let level = points.filter((_, i) => i % 2 === axis);
  while (level.length > 1) level = level.slice(1).map((p, i) => level[i] + (p - level[i]) * t);
  return level[0];
}

export const isSmall = (b: Box) => b.x1 - b.x0 <= MAX_ICON && b.y1 - b.y0 <= MAX_ICON;
const cover = (a: Box, b: Box): Box => ({ x0: Math.min(a.x0, b.x0), x1: Math.max(a.x1, b.x1), y0: Math.min(a.y0, b.y0), y1: Math.max(a.y1, b.y1), color: a.color });
const near = (a: Box, b: Box, gap: number) => a.x0 - b.x1 < gap && b.x0 - a.x1 < gap && a.y0 - b.y1 < gap && b.y0 - a.y1 < gap;
const share = (from: number, to: number, min: number, max: number) => (to - from < 0.01 ? Number(from >= min && from <= max) : Math.max(0, Math.min(to, max) - Math.max(from, min)) / (to - from));
/** Whether most of `a` lies in `b`. */
const inside = (a: Box, b: Box) => share(a.x0, a.x1, b.x0, b.x1) > 0.6 && share(a.y0, a.y1, b.y0, b.y1) > 0.6;

/**
 * The page's small shapes put together into drawings. Dots, boxes and rules only belong to one
 * when they lie in it or behind it; the rest are left as what they are.
 */
function drawings(shapes: Shape[]): Drawing[] {
  if (shapes.length > MAX_SHAPES) { shapes.forEach((s) => s.plain?.()); return []; }
  const found: Drawing[] = [];
  const add = (shape: Shape, belongs: (d: Drawing) => boolean): boolean => {
    const mine = found.filter((d) => belongs(d) && isSmall(cover(d, shape)));
    let whole: Drawing = { ...shape, shapes: [shape] };
    for (const d of mine) {
      const both = cover(whole, d);
      if (!isSmall(both)) continue;
      whole = { ...both, shapes: [...whole.shapes, ...d.shapes] };
      found.splice(found.indexOf(d), 1);
    }
    if (whole.shapes.length > 1 || !shape.plain) found.push(whole);
    return whole.shapes.length > 1;
  };
  for (const s of shapes) if (!s.plain) add(s, (d) => near(s, d, 1.2));
  for (const s of shapes) if (s.plain && !add(s, (d) => inside(s, d) || (s.color !== 'FFFFFF' && inside(d, s)))) s.plain();
  // Painted in the order the page paints them.
  const order = new Map(shapes.map((s, i) => [s, i]));
  for (const d of found) d.shapes.sort((a, b) => order.get(a)! - order.get(b)!);
  return found;
}

/** Icons seen so far, so that one used again and again is the same image each time. */
export class IconSet {
  private known: { kind: string; at: number[]; icon: { src: string; width: number; height: number } }[] = [];

  icon(d: Drawing): { src: string; width: number; height: number } {
    const kind = d.shapes.map((s) => `${s.ops}|${s.paint}|${s.image ?? ''}`).join('\n');
    const at = d.shapes.flatMap((s) => s.at.map((n, i) => n - (i % 2 ? d.y0 : d.x0)));
    // Positions on the page are rounded, so two copies differ by a hair.
    const same = this.known.find((k) => k.kind === kind && k.at.every((n, i) => Math.abs(n - at[i]) < 0.1));
    if (same) return same.icon;
    const n = (v: number) => String(Math.round(v * 100) / 100);
    const [width, height] = [Math.ceil((d.x1 - d.x0) * 100) / 100, Math.ceil((d.y1 - d.y0) * 100) / 100];
    let from = 0;
    const parts = d.shapes.map((s) => {
      const points = at.slice(from, (from += s.at.length));
      if (s.image) return `<image x="${n(points[0])}" y="${n(points[1])}" width="${n(points[2] - points[0])}" height="${n(points[3] - points[1])}" preserveAspectRatio="none" href="${s.image}"/>`;
      let i = 0;
      const path = [...s.ops].map((c) => c + points.slice(i, (i += { M: 2, L: 2, C: 6, Q: 4 }[c] ?? 0)).map(n).join(' ')).join('');
      return `<path d="${path}" ${s.paint}/>`;
    });
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${width}pt" height="${height}pt" viewBox="0 0 ${width} ${height}">${parts.join('')}</svg>`;
    const icon = { src: `data:image/svg+xml;base64,${Buffer.from(svg).toString('base64')}`, width, height };
    this.known.push({ kind, at, icon });
    return icon;
  }
}

/**
 * Puts each icon in the line of text it stands beside, and returns the ones that stand alone.
 * `glyphs` and `boxes` are the page's, and `glyphs` is added to.
 */
export function placeIcons(shapes: Shape[], glyphs: Glyph[], boxes: Box[], looks: Map<string, Look>, set: IconSet): { drawing: Box; src: string }[] {
  const alone: { drawing: Box; src: string }[] = [];
  const text = glyphs.filter((g) => g.text !== ' ' && !g.icon);
  const anchors = glyphs.filter((g) => g.text !== ' ');
  const gone = new Set<Glyph>();
  // Left to right, so that each in a row of them can follow the one before.
  for (const d of drawings(shapes).sort((a, b) => a.x0 - b.x0)) {
    const [width, height] = [d.x1 - d.x0, d.y1 - d.y0];
    const middle = (d.y0 + d.y1) / 2;
    const spare = () => d.shapes.forEach((s) => s.plain?.());
    // Specks and hairlines, white on white, and frames around text are no icons.
    if (Math.max(width, height) < 2 || Math.min(width, height) < 1) { spare(); continue; }
    if (d.shapes.every((s) => s.color === 'FFFFFF') && !boxes.some((b) => b.color !== 'FFFFFF' && inside(d, b))) continue;
    const covers = (g: Glyph) => (g.x0 + g.x1) / 2 > d.x0 && (g.x0 + g.x1) / 2 < d.x1 && g.y - g.look.size * 0.35 > d.y0 && g.y - g.look.size * 0.35 < d.y1;
    if (text.some(covers)) { spare(); continue; }
    const { src } = set.icon(d);

    const apart = (g: Glyph) => Math.max(g.x0 - d.x1, d.x0 - g.x1, 0);
    const off = (g: Glyph) => Math.abs(middle - (g.y - g.look.size * 0.35)) * 3 + apart(g);
    const beside = anchors.filter((g) => apart(g) < 40 && d.y1 > g.y - g.look.size * 0.8 && d.y0 < g.y);
    if (!beside.length) { alone.push({ drawing: d, src }); continue; }
    const next = beside.reduce((a, b) => (off(b) < off(a) ? b : a));
    const key = `icon|${src}|${next.look.key.split('|').slice(-5).join('|')}`;
    if (!looks.has(key)) looks.set(key, { ...next.look, key });
    // Some programs leave room for an icon with spaces.
    for (const g of glyphs) if (g.text === ' ' && Math.abs(g.y - next.y) < 1 && g.x1 > d.x0 + 0.1 && g.x0 < d.x1 - 0.1) gone.add(g);
    const icon: Icon = { src, width: Math.round(width * 100) / 100, height: Math.round(height * 100) / 100, drop: Math.round((d.y1 - next.y) * 4) / 4 };
    const placed: Glyph = { text: ICON, x0: d.x0, x1: d.x1, y: next.y, look: looks.get(key)!, tracking: 0, icon };
    glyphs.push(placed);
    anchors.push(placed);
  }
  if (gone.size) glyphs.splice(0, glyphs.length, ...glyphs.filter((g) => !gone.has(g)));
  return alone;
}
