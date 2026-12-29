import type { FontFace, Generic, Icon, Picture } from './resume-html.js';

/** How a piece of text looks. Two glyphs with the same `key` look the same. */
export interface Look {
  key: string;
  family: string;
  /** The name its embedded font goes by in the new document. */
  face?: string;
  bold: boolean;
  italic: boolean;
  /** Points, to the nearest half point. */
  size: number;
  /** RRGGBB. */
  color: string;
  ascent: number;
  descent: number;
  generic: Generic;
}
/** One drawn character, or an icon in its place; `y` is its baseline. All coordinates are points from the top left. */
export interface Glyph { text: string; x0: number; x1: number; y: number; look: Look; tracking: number; link?: string; icon?: Icon }
export interface Box { x0: number; x1: number; y0: number; y1: number; color: string }
export interface Rule { x0: number; x1: number; y: number; width: number; color: string }
export interface Page { width: number; height: number; glyphs: Glyph[]; boxes: Box[]; rules: Rule[]; pictures: Picture[] }
export interface PdfLayout { pages: Page[]; faces: FontFace[] }
export interface TextLine { page: number; y: number; x0: number; x1: number; size: number; glyphs: Glyph[] }
/** A line of the running header or footer; `paged` when a page number in it changes. */
export interface HeaderLine { line: TextLine; paged: boolean; page: number }
