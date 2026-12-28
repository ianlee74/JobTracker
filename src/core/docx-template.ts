import JSZip from 'jszip';
import { readFile } from 'node:fs/promises';
import path from 'node:path';

/**
 * A .docx used as the formatting template for generated documents: a new document is a copy of
 * the package with word/document.xml replaced, so styles, numbering, theme, headers and page
 * setup carry over. Two kinds exist: the person's own standard resume, when it is a Word file
 * (`fromResume`; resume-source.ts has the other formats), and the app's neutral template (for a
 * resume whose look can't be read, and for skills that don't match the resume).
 */
export interface DocxTemplate {
  file: string;
  buffer: Buffer;
  /** word/document.xml as shown to the model (slimmed when it comes from a real resume). */
  documentXml: string;
  /** word/styles.xml as shown to the model (only the styles in use, for a real resume). */
  stylesXml: string;
  fromResume: boolean;
  /** The root <w:document ...> tag and the body's final <w:sectPr>: copied onto every output. */
  rootTag: string;
  sectPr: string;
  /** What the output may reference: anything else makes a file Word repairs or refuses. */
  relIds: Set<string>;
  numIds: Set<string>;
  styleIds: Set<string>;
  /** Visible words in the body, and the page count Word last saved (null when not recorded). */
  words: number;
  pages: number | null;
  /** Visible text of the header and footer parts, which stay in the package as they are. */
  headerText: string;
}

/** Words of visible text in a document.xml: the measure the length instruction gives the model. */
export function visibleWordCount(xml: string): number {
  return visibleText(xml).split(/\s+/).filter(Boolean).length;
}

function visibleText(xml: string): string {
  return [...xml.matchAll(/<w:t(?:\s[^>]*)?>([^<]*)<\/w:t>/g)].map((m) => m[1]).join(' ');
}

const ROOT_TAG = /<w:document\b[^>]*>/;
// The body's last section properties: the <w:sectPr> directly before </w:body>.
const FINAL_SECT_PR = /<w:sectPr\b(?:[^>]*\/>|[^>]*>(?:(?!<w:sectPr\b)[\s\S])*?<\/w:sectPr>)(?=\s*<\/w:body>)/;

const RUN = /<w:r>(<w:rPr>(?:(?!<\/w:rPr>)[\s\S])*<\/w:rPr>)?<w:t(?: xml:space="preserve")?>([^<]*)<\/w:t><\/w:r>/g;

// Word splits one phrase into many runs (spell-check marks, edit sessions). Neighbouring text
// runs with identical formatting are one run again, which is most of the size of a real resume.
function mergeRuns(xml: string): string {
  let out = '';
  let last = 0;
  let open: { rPr: string; text: string; end: number } | null = null;
  const flush = () => {
    if (!open) return;
    const space = /^\s|\s$/.test(open.text) ? ' xml:space="preserve"' : '';
    out += `<w:r>${open.rPr}<w:t${space}>${open.text}</w:t></w:r>`;
    last = open.end;
    open = null;
  };
  for (const m of xml.matchAll(RUN)) {
    const rPr = m[1] ?? '';
    const start = m.index!;
    if (open && open.end === start && open.rPr === rPr) {
      open.text += m[2];
      open.end = start + m[0].length;
      continue;
    }
    flush();
    out += xml.slice(last, start);
    open = { rPr, text: m[2], end: start + m[0].length };
  }
  flush();
  return out + xml.slice(last);
}

/**
 * A real resume's document.xml without what carries no formatting: revision ids, spell-check
 * marks, bookmarks and language tags. Several times smaller, so it fits the prompt and the model
 * copies less noise into its output.
 */
export function slimDocumentXml(xml: string): string {
  const cleaned = xml
    .replace(/\s+w:rsid\w*="[^"]*"/g, '')
    .replace(/\s+w14:(?:paraId|textId)="[^"]*"/g, '')
    .replace(/<w:proofErr\b[^>]*\/>/g, '')
    .replace(/<w:bookmark(?:Start|End)\b[^>]*\/>/g, '')
    .replace(/<w:lastRenderedPageBreak\/>/g, '')
    .replace(/<w:lang\b[^>]*\/>/g, '')
    .replace(/<w:rPr>\s*<\/w:rPr>/g, '')
    .replace(/<w:rPr\/>/g, '');
  return mergeRuns(cleaned);
}

const STYLE = /<w:style\b[^>]*>[\s\S]*?<\/w:style>/g;

/**
 * styles.xml cut down to the document defaults and the styles the document uses (with the styles
 * those are based on). Word writes hundreds of unused built-in styles into every file.
 */
export function usedStylesXml(stylesXml: string, documentXml: string): string {
  if (!stylesXml) return '';
  const styles = new Map<string, string>();
  const keep = new Set<string>();
  for (const [style] of stylesXml.matchAll(STYLE)) {
    const id = /w:styleId="([^"]*)"/.exec(style)?.[1];
    if (!id) continue;
    styles.set(id, style);
    if (/^<w:style\b[^>]*w:default="(?:1|true)"/.test(style)) keep.add(id);
  }
  for (const m of documentXml.matchAll(/<w:(?:pStyle|rStyle|tblStyle) w:val="([^"]*)"/g)) keep.add(m[1]);
  for (const id of keep) {
    for (const ref of styles.get(id)?.matchAll(/<w:(?:basedOn|link) w:val="([^"]*)"/g) ?? []) keep.add(ref[1]);
  }
  const firstStyle = stylesXml.search(/<w:style\b/);
  if (firstStyle < 0) return stylesXml;
  const head = stylesXml.slice(0, firstStyle).replace(/<w:latentStyles\b[\s\S]*?<\/w:latentStyles>/, '');
  const body = [...styles].filter(([id]) => keep.has(id)).map(([, style]) => style.replace(/\s+w:rsid\w*="[^"]*"/g, '')).join('');
  return `${head}${body}</w:styles>`;
}

async function partText(zip: JSZip, name: string): Promise<string> {
  return (await zip.file(name)?.async('string')) ?? '';
}

/** Reads a .docx package as a template. Throws when it isn't a Word document. */
export async function readDocxTemplate(file: string, buffer: Buffer, fromResume: boolean): Promise<DocxTemplate> {
  const zip = await JSZip.loadAsync(buffer);
  const rawDocument = await partText(zip, 'word/document.xml');
  if (!ROOT_TAG.test(rawDocument)) throw new Error('it has no word/document.xml');
  const rawStyles = await partText(zip, 'word/styles.xml');
  const documentXml = fromResume ? slimDocumentXml(rawDocument) : rawDocument;

  const headers: string[] = [];
  for (const name of Object.keys(zip.files).filter((n) => /^word\/(?:header|footer)\d*\.xml$/.test(n)).sort()) {
    const text = visibleText(await partText(zip, name)).replace(/\s+/g, ' ').trim();
    if (text) headers.push(text);
  }
  const pages = Number(/<Pages>(\d+)<\/Pages>/.exec(await partText(zip, 'docProps/app.xml'))?.[1]);
  const ids = (xml: string, re: RegExp) => new Set([...xml.matchAll(re)].map((m) => m[1]));

  return {
    file,
    buffer,
    documentXml,
    stylesXml: fromResume ? usedStylesXml(rawStyles, documentXml) : rawStyles,
    fromResume,
    rootTag: ROOT_TAG.exec(documentXml)![0],
    sectPr: FINAL_SECT_PR.exec(documentXml)?.[0] ?? '',
    relIds: ids(await partText(zip, 'word/_rels/document.xml.rels'), /<Relationship\b[^>]*\bId="([^"]*)"/g),
    numIds: ids(await partText(zip, 'word/numbering.xml'), /<w:num\b[^>]*w:numId="([^"]*)"/g),
    styleIds: ids(rawStyles, /<w:style\b[^>]*w:styleId="([^"]*)"/g),
    words: visibleWordCount(documentXml),
    pages: pages > 0 ? pages : null,
    headerText: headers.join(' | '),
  };
}

/**
 * The person's own standard resume as the template, when it is a Word file with real content.
 * Null for any other format and for a file that can't be read as one: the caller then uses the
 * app's template.
 */
export async function loadResumeTemplate(resumePath: string): Promise<DocxTemplate | null> {
  if (path.extname(resumePath || '').toLowerCase() !== '.docx') return null;
  try {
    const template = await readDocxTemplate(resumePath, await readFile(resumePath), true);
    return template.words >= MIN_SOURCE_WORDS ? template : null;
  } catch (err) {
    console.error(`[generate] ${resumePath} can't be used as the formatting template (${err.message}); using the app's template.`);
    return null;
  }
}

// Below this a "resume" is a scan or a few text boxes: nothing to model a layout on.
const MIN_SOURCE_WORDS = 100;

/**
 * The output with the template's own root tag and final section properties. Both must match the
 * package (the namespace prefixes it declares; the page size, margins and header references), so
 * they are copied mechanically instead of trusting the model to reproduce them.
 */
export function adoptTemplateFrame(xml: string, template: DocxTemplate): string {
  let out = xml.replace(ROOT_TAG, () => template.rootTag);
  if (!template.sectPr) return out;
  if (FINAL_SECT_PR.test(out)) out = out.replace(FINAL_SECT_PR, () => template.sectPr);
  else out = out.replace(/<\/w:body>/, () => `${template.sectPr}</w:body>`);
  return out;
}

/**
 * What the output references that the template package doesn't have, or null. A relationship id
 * with no target makes a file Word won't open; an unknown list or style silently loses the
 * formatting the document was meant to have.
 */
export function referenceProblem(xml: string, template: DocxTemplate): string | null {
  const missing = (re: RegExp, known: Set<string>, skip?: string) =>
    [...new Set([...xml.matchAll(re)].map((m) => m[1]))].filter((id) => id !== skip && !known.has(id));
  const problems: string[] = [];
  const rels = missing(/\br:(?:id|embed|link|pict)="([^"]*)"/g, template.relIds);
  if (rels.length) problems.push(`relationship ids that are not in the template (${rels.slice(0, 5).join(', ')}) — a link or image must reuse an r:id from the template's document.xml unchanged, or be written as plain text`);
  const nums = missing(/<w:numId w:val="([^"]*)"/g, template.numIds, '0');
  if (nums.length) problems.push(`list numIds that are not in the template (${nums.slice(0, 5).join(', ')})`);
  const styles = missing(/<w:(?:pStyle|rStyle|tblStyle) w:val="([^"]*)"/g, template.styleIds);
  if (styles.length) problems.push(`styles that are not in the template (${styles.slice(0, 5).join(', ')})`);
  return problems.length ? `it references ${problems.join('; and ')}` : null;
}

/**
 * The resume's word budget. With the app's template it is the skill's `max_words`, calibrated to
 * that template's two pages. A resume modelled on the person's own keeps its font and margins, so
 * the measure is the standard resume itself: as many words as it has, scaled down to two pages
 * when it takes more. Without a page count, the skill's figure still caps it.
 */
export function resumeWordBudget(source: { words: number; pages: number | null; fromResume?: boolean } | null, skillMax: number | null): number | null {
  // A resume of a few lines says nothing about how long a tailored one should be.
  if (!source || source.fromResume === false || source.words < MIN_SOURCE_WORDS) return skillMax;
  if (source.pages) return Math.round(source.words * Math.min(source.pages, 2) / source.pages);
  return skillMax ? Math.min(source.words, skillMax) : source.words;
}
