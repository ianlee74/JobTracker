import mammoth from 'mammoth';
import JSZip from 'jszip';
import { XMLValidator } from 'fast-xml-parser';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { adoptTemplateFrame, loadResumeTemplate, referenceProblem, visibleWordCount, type DocxTemplate } from './docx-template.js';
import { ICON } from './pdf-icons.js';
import { pdfToContent } from './pdf-content.js';
import { printPdf } from './pdf-print.js';
import { contentToHtml, escapeHtml, fontCss } from './resume-html.js';

/**
 * What a generated document is modelled on, in any file format. The rule is the same for all of
 * them: the model is shown the standard resume as it is written, writes the new document the same
 * way, and the result is a file of the same format that looks like the original.
 */
export interface ResumeSource {
  /** The new file's extension. */
  ext: '.docx' | '.pdf' | '.html' | '.md' | '.txt';
  /** What the model writes, as named in its instructions. */
  writes: string;
  /** The resume as the model sees it, and anything needed to read it. */
  shown: { title: string; text: string }[];
  /** How this format is written: syntax only, since the rules on style are shared. */
  syntax: string[];
  /** The same for a cover letter's paragraphs. */
  letterSyntax: string;
  words: number;
  /** Pages the resume takes, when the format has pages. */
  pages: number | null;
  /** Visible text of running headers and footers, which stay as they are. */
  headerText: string;
  /** The file the model's output makes, or what is wrong with it. */
  finish(raw: string, limits: { pages: number }): Promise<Finished>;
}
export interface Finished {
  data?: Buffer | string;
  /** The document as plain text. */
  text?: string;
  words: number;
  problem?: string;
  /** Set when the document is sound but longer than its pages allow. */
  overPages?: number;
  /** What was checked, saved for diagnosis when it is rejected. */
  checked: string;
}

// Below this a PDF, Word or web page "resume" is a scan or a few text boxes: nothing to model a
// layout on. Markdown and plain text are what they say at any length.
const MIN_SOURCE_WORDS = 100;
// The largest page shown to the model, in characters.
const MAX_SHOWN = 200_000;

const countWords = (text: string) => text.split(/\s+/).filter(Boolean).length;

/** The person's standard resume as the model for new documents; null when its look can't be read. */
export async function loadResumeSource(resumePath: string): Promise<ResumeSource | null> {
  const ext = path.extname(resumePath || '').toLowerCase();
  if (!resumePath) return null;
  if (ext === '.docx') {
    const template = await loadResumeTemplate(resumePath);
    return template && docxSource(template);
  }
  try {
    const data = await readFile(resumePath);
    let source: ResumeSource | null;
    if (ext === '.pdf') source = await pdfSource(data);
    else if (ext === '.html' || ext === '.htm') source = htmlSource(data.toString('utf8'));
    else return textSource(data.toString('utf8'), ext === '.md' || ext === '.markdown' ? '.md' : '.txt');
    return source.words >= MIN_SOURCE_WORDS && source.shown.reduce((n, s) => n + s.text.length, 0) <= MAX_SHOWN ? source : null;
  } catch (err) {
    console.error(`[generate] the look of ${resumePath} can't be read (${err.message}); using the app's template.`);
    return null;
  }
}

// ---------------------------------------------------------------- Word

export function docxSource(template: DocxTemplate): ResumeSource {
  return {
    ext: '.docx',
    writes: "the complete contents of the new document's word/document.xml (WordprocessingML). It replaces word/document.xml inside a copy of the candidate's own resume file; everything else in that file (styles, numbering definitions, theme, headers and footers, page setup) is kept as it is",
    shown: [
      { title: "The standard resume's document.xml (the formatting to reproduce)", text: template.documentXml },
      { title: 'The styles it uses (from its styles.xml)', text: template.stylesXml },
    ],
    syntax: [
      "Start with the same XML declaration and <w:document> element (identical namespace declarations) as the resume's document.xml, and end the body with its final <w:sectPr> unchanged.",
      "To format an element like its model, copy the model's <w:pPr> and each run's <w:rPr> verbatim (style references, fonts, sizes, bold/italic, colors, capitalization, spacing, indents, alignment, borders, tab stops, list numbering), changing only the text.",
      'Use no style, numId, or r:id that does not appear in the XML above. A hyperlink may reuse a <w:hyperlink r:id="…"> from the resume only for the same address; write any other address as plain text.',
      'Do not write revision or proofing markup (w:rsid… attributes, w:proofErr, bookmarks, w:lang).',
      XML_TEXT_RULE,
    ],
    letterSyntax: "Take the run properties of the resume's plain prose or bullet text, with no list numbering, no indent, and <w:pPr><w:spacing w:after=\"160\"/></w:pPr> for paragraph spacing (plus the style's line spacing, if the resume's body text sets one).",
    words: template.words,
    pages: template.pages,
    headerText: template.headerText,
    finish: (raw) => finishDocx(raw, template),
  };
}

export const XML_TEXT_RULE = 'All visible text goes in <w:t> elements; escape & < > as XML entities, and add xml:space="preserve" to any <w:t> whose text starts or ends with a space.';

/** A Word file from the model's document.xml: the template package with that part swapped in. */
export async function finishDocx(raw: string, template: DocxTemplate): Promise<Finished> {
  const xml = adoptTemplateFrame(repairDocxXml(stripFences(raw)), template);
  const words = visibleWordCount(xml);
  const problem = docXmlProblem(xml) ?? referenceProblem(xml, template);
  if (problem) return { problem, words, checked: xml };
  const zip = await JSZip.loadAsync(template.buffer);
  zip.file('word/document.xml', xml);
  const data = await zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' });
  return { data, text: (await mammoth.extractRawText({ buffer: data })).value, words, checked: xml };
}

// Well-formedness gate for generated document.xml — Word refuses files with
// broken XML, so catch it here (and let the model retry) instead. The
// returned problem includes a snippet around the offending spot so retries
// (and humans reading the error) can see what was actually wrong.
function docXmlProblem(xml) {
  if (!/<w:document[\s>]/.test(xml)) return 'the output is not a <w:document> WordprocessingML file';
  const result = XMLValidator.validate(xml);
  if (result === true) return null;
  const { msg, line, col } = result.err;
  const errLine = xml.split('\n')[line - 1] ?? '';
  const at = Number.isInteger(col) ? Math.max(0, col - 60) : 0;
  const snippet = errLine.slice(at, at + 120).trim();
  return `the XML is not well-formed: ${msg} (line ${line})${snippet ? ` near: …${snippet}…` : ''}`;
}

export function stripFences(text: string): string {
  return text.replace(/^\s*```[a-z]*\s*\n/i, '').replace(/\n```\s*$/, '').trim();
}

// XML defines only five named entities; anything else the model borrows from
// HTML (or a bare &) makes the file ill-formed. Word-safe numeric equivalents
// for the HTML entities models actually emit in resumes.
const HTML_ENTITY_CODES = {
  nbsp: 160, copy: 169, reg: 174, deg: 176, middot: 183, trade: 8482,
  ndash: 8211, mdash: 8212, lsquo: 8216, rsquo: 8217, ldquo: 8220,
  rdquo: 8221, bull: 8226, hellip: 8230
};
const XML_ENTITIES = new Set(['amp', 'lt', 'gt', 'quot', 'apos']);

// Mechanical cleanup of the damage models most often inflict on otherwise
// good WordprocessingML: prose/fences around the document, HTML-only named
// entities, and unescaped ampersands. Conservative by construction — valid
// XML passes through unchanged — so it runs on every attempt before
// validation, saving a retry (and its API cost) when the output is trivially
// fixable.
export function repairDocxXml(text) {
  // Keep only the document element itself: everything before <w:document> or
  // after </w:document> is commentary the model added despite instructions.
  const start = text.search(/<w:document[\s>]/);
  const end = text.lastIndexOf('</w:document>');
  let xml = start >= 0 && end > start ? text.slice(start, end + '</w:document>'.length) : text;
  // Rewrite entity references: numeric and the five XML ones pass through,
  // known HTML names become numeric, and any other & is escaped.
  xml = xml.replace(/&(#\d+;|#x[0-9a-fA-F]+;|[a-zA-Z][a-zA-Z0-9]*;)?/g, (match, ref) => {
    if (!ref) return '&amp;';
    if (ref.startsWith('#')) return match;
    const name = ref.slice(0, -1);
    if (XML_ENTITIES.has(name)) return match;
    const code = HTML_ENTITY_CODES[name.toLowerCase()];
    return code ? `&#${code};` : `&amp;${name};`;
  });
  if (!xml.startsWith('<?xml')) xml = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n' + xml;
  return xml;
}

// ---------------------------------------------------------------- HTML and PDF

const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', ndash: '–', mdash: '—', bull: '•', middot: '·', hellip: '…', rsquo: '’', lsquo: '‘', ldquo: '“', rdquo: '”' };

export function htmlText(html: string): string {
  return html
    .replace(/<!--[\s\S]*?-->|<(style|script|head|title)\b[\s\S]*?<\/\1>/gi, '')
    .replace(/<br\b[^>]*>|<\/(?:p|div|li|h[1-6]|tr|ul|ol|section|header|article|table)>/gi, '\n')
    .replace(/<\/(?:td|th)>|<span class="right">/gi, '\t')
    .replace(/<[^>]+>/g, '')
    .replace(/&(#x?[0-9a-f]+|[a-z]+);/gi, (m, e) => e[0] !== '#' ? ENTITIES[e.toLowerCase()] ?? m
      : String.fromCodePoint(Math.min(0x10ffff, /^#x/i.test(e) ? parseInt(e.slice(2), 16) : Number(e.slice(1))) || 32))
    .replace(/[ \u00a0]+/g, ' ').replace(/ *\n */g, '\n').replace(/\n{3,}/g, '\n\n').trim();
}

// Images travel as short names: the data is far too long to show the model or trust it to copy.
function hideImages(html: string): { html: string; images: Map<string, string> } {
  const images = new Map<string, string>();
  const names = new Map<string, string>();
  const out = html.replace(/data:[\w/+.-]+[;,][^"')\s>]+/g, (data) => {
    // An image used twice keeps one name.
    const name = names.get(data) ?? `resume-data-${images.size + 1}`;
    names.set(data, name);
    images.set(name, data);
    return name;
  });
  return { html: out, images };
}
const showImages = (html: string, images: Map<string, string>) => html.replace(/resume-data-\d+/g, (n) => images.get(n) ?? n);

// Text written from a job posting must not bring anything that runs or loads.
function cleanHtml(html: string): string {
  return html
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(/<(script|style|iframe|object|svg|form)\b[\s\S]*?<\/\1\s*>/gi, '')
    .replace(/<\/?(?:script|style|iframe|object|embed|link|meta|base|form|input|button)\b[^>]*>/gi, '')
    .replace(/<img\b(?![^>]*\bsrc\s*=\s*["']?resume-data-\d+)[^>]*>/gi, '')
    .replace(/(<[a-z][^>]*?)\s+on\w+\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/gi, '$1')
    .replace(/\bhref\s*=\s*(["'])\s*(?!https?:|mailto:|tel:|#)[^"']*\1/gi, '');
}

const VOID = new Set(['br', 'img', 'hr', 'wbr', 'col']);
function htmlProblem(html: string): string | null {
  const open: string[] = [];
  for (const m of html.matchAll(/<(\/?)([a-z][a-z0-9]*)\b[^>]*?(\/?)>/gi)) {
    const tag = m[2].toLowerCase();
    if (VOID.has(tag) || m[3]) continue;
    if (!m[1]) open.push(tag);
    else if (open.at(-1) === tag) open.pop();
    // HTML lets these end on their own.
    else {
      while (open.length && /^(?:li|p|td|th|tr|dt|dd|tbody|thead)$/.test(open.at(-1)!) && open.at(-1) !== tag) open.pop();
      if (open.pop() !== tag) return `the HTML is not balanced: </${tag}> closes nothing`;
    }
  }
  const left = open.filter((t) => !/^(?:li|p|td|th|tr|dt|dd|tbody|thead|html|body)$/.test(t));
  return left.length ? `the HTML is not balanced: <${left[0]}> is never closed` : null;
}

/** The new body from the model's output, whether or not it wrote the whole page around it. */
function bodyOf(raw: string): string {
  const text = stripFences(raw);
  const inner = /<body\b[^>]*>([\s\S]*?)(?:<\/body>|$)/i.exec(text)?.[1];
  if (inner !== undefined) return inner.trim();
  const from = text.search(/<(?:p|div|h[1-6]|header|section|table|img|ul|main|article)\b/i);
  const to = text.lastIndexOf('>');
  return from >= 0 && to > from ? text.slice(from, to + 1) : text;
}

const HTML_SYNTAX = [
  "Output one <body>…</body> element. The page's <head>, with the style sheet, is kept as it is and added around it.",
  'To format an element like its model, use the same tags, nesting and class names as the model, changing only the text.',
  'Use no class name that is not in the resume, no style attributes, and no scripts, style sheets or images of your own. A link may only go to an address in the resume.',
  'Escape & < > in text as HTML entities, and close every tag.',
];

async function pdfSource(data: Buffer): Promise<ResumeSource> {
  const content = await pdfToContent(new Uint8Array(data));
  const page = contentToHtml(content);
  const { html: body, images } = hideImages(page.body);
  const classes = new Set([...page.head.matchAll(/\.([a-z]\w*)/gi)].map((m) => m[1]));
  const columns = content.blocks.some((b) => b.kind === 'columns');
  return {
    ext: '.pdf',
    writes: "the new document as an HTML page body. It is printed to a PDF with the style sheet below, which was measured from the candidate's own PDF",
    shown: [
      { title: "The standard resume's page body (the formatting to reproduce)", text: `<body>\n${body}\n</body>` },
      { title: 'Its style sheet', text: hideImages(/<style>([\s\S]*?)<\/style>/.exec(page.head)![1].trim()).html.replace(/resume-data-\d+/g, 'icon') },
    ],
    syntax: [
      ...HTML_SYNTAX,
      'A class with a ::before rule draws the bullet itself, so type no bullet character. Classes that differ only in the space above mark the first of a group and the ones after it; use them the same way. In a line with a <span class="right">, that span holds the text set against the right margin.',
      ...(/break-before:page/.test(page.head) ? ['The class with break-before:page starts a new page, as the resume does. Use it once, in the same place, and keep what comes before it short enough for the pages it has in the resume.'] : []),
      ...(/<img\b/.test(body) ? ["An <img> is one of the resume's own icons or pictures. Copy its whole tag, src included, wherever the same kind of item appears (the phone icon by the phone number), and never use it for anything else or put text or an emoji in its place."] : []),
    ],
    letterSyntax: `Set each of these paragraphs as <p class="letter">, a class in the style sheet that is the resume's ordinary text with paragraph spacing.${columns ? ' Keep the columns: contact details stay in the column the resume has them in, and the letter goes in the wide one.' : ''}`,
    words: countWords(htmlText(page.body)),
    pages: content.pages,
    headerText: [...content.header, ...content.footer].map((p) => p.runs.map((r) => r.text).join('').replaceAll(ICON, '').replace(/\{\w+\}/g, '#').replace(/\s+/g, ' ')).join(' | '),
    async finish(raw, limits) {
      const inner = cleanHtml(bodyOf(raw)).replace(/(<[a-z][^>]*?)\s+style\s*=\s*(?:"[^"]*"|'[^']*')/gi, '$1');
      const text = htmlText(inner);
      const words = countWords(text);
      const unknown = [...new Set([...inner.matchAll(/\bclass\s*=\s*"([^"]*)"/gi)].flatMap((m) => m[1].split(/\s+/)).filter((c) => c && !classes.has(c)))];
      const problem = !words ? 'it has no text' : htmlProblem(inner) ?? (unknown.length ? `it uses classes that are not in the style sheet (${unknown.slice(0, 5).join(', ')})` : undefined);
      if (problem) return { problem, words, checked: inner };
      const title = escapeHtml(text.split('\n')[0].slice(0, 80));
      const html = page.head.replace('</head>', () => `<title>${title}</title>\n<style>${fontCss(content.faces)}</style>\n</head>`) + showImages(inner, images) + page.tail;
      const pdf = await printPdf({ html, header: page.header, footer: page.footer });
      const pages = await pdfPageCount(pdf);
      return { data: pdf, text, words, checked: inner, overPages: pages > limits.pages ? pages : undefined };
    },
  };
}

async function pdfPageCount(data: Buffer): Promise<number> {
  const { getDocumentProxy } = await import('unpdf');
  const pdf: any = await getDocumentProxy(new Uint8Array(data));
  const pages = pdf.numPages;
  await pdf.loadingTask?.destroy?.();
  return pages;
}

function htmlSource(original: string): ResumeSource {
  const { html, images } = hideImages(original.replace(/^\ufeff/, '').replace(/<script\b[\s\S]*?<\/script\s*>/gi, ''));
  const open = /<body\b[^>]*>/i.exec(html);
  // Without a <body> tag the page starts after whatever belongs in a head.
  const headEnd = open ? open.index + open[0].length : /^(?:\s*(?:<!doctype[^>]*>|<\/?html\b[^>]*>|<head\b[\s\S]*?<\/head>|<meta\b[^>]*>|<link\b[^>]*>|<title\b[\s\S]*?<\/title>|<style\b[\s\S]*?<\/style>))*/i.exec(html)![0].length;
  const head = html.slice(0, headEnd);
  const close = html.search(/<\/body>/i);
  const body = html.slice(headEnd, close < 0 ? undefined : close).replace(/<\/html>\s*$/i, '');
  const tail = close < 0 ? '\n' : html.slice(close);
  return {
    ext: '.html',
    writes: "the new document as an HTML page body. It replaces the body of a copy of the candidate's own resume page",
    shown: [
      { title: "The standard resume's page body (the formatting to reproduce)", text: `<body>\n${body.trim()}\n</body>` },
      ...(head.trim() ? [{ title: "The page's head", text: head.trim() }] : []),
    ],
    syntax: HTML_SYNTAX.map((s) => s.replace('no style attributes', 'no style attributes the resume does not use on the same kind of element')),
    letterSyntax: "Use the tag and class of the resume's ordinary paragraphs.",
    words: countWords(htmlText(body)),
    pages: null,
    headerText: '',
    async finish(raw) {
      const inner = cleanHtml(bodyOf(raw));
      const text = htmlText(inner);
      const words = countWords(text);
      const problem = !words ? 'it has no text' : htmlProblem(inner);
      if (problem) return { problem, words, checked: inner };
      return { data: showImages(`${head}\n${inner}\n${tail}`, images), text, words, checked: inner };
    },
  };
}

// ---------------------------------------------------------------- Markdown and plain text

const MARKDOWN = /^#{1,6} |\*\*[^*\n]+\*\*|^```|\[[^\]\n]+\]\([^)\n]+\)/m;

/** The width a text file breaks its paragraphs at, or null when it leaves them whole. */
function wrapWidth(text: string): number | null {
  const lines = text.split('\n');
  const width = Math.max(...lines.map((l) => l.length));
  // Broken by hand: the next line goes on with a word that would not have fit any more.
  const wraps = lines.some((l, i) => {
    const next = /^\s*([\p{L}\p{N}(][^\s]*)/u.exec(lines[i + 1] ?? '')?.[1];
    return !!next && l.length >= 40 && l.length >= width * 0.75 && l.length + 1 + next.length > width;
  });
  return wraps && width <= 120 ? width : null;
}

function textSource(original: string, ext: '.md' | '.txt'): ResumeSource {
  const source = original.replace(/^\ufeff/, '');
  const markdown = ext === '.md';
  const newline = source.includes('\r\n') ? '\r\n' : '\n';
  const shown = source.replace(/\r\n?/g, '\n').trimEnd();
  const width = wrapWidth(shown);
  return {
    ext,
    writes: markdown ? 'the new document as Markdown source' : 'the new document as plain text',
    shown: [{ title: `The standard resume's ${markdown ? 'Markdown' : 'text'} (the formatting to reproduce)`, text: shown }],
    syntax: [
      markdown
        ? 'To format an element like its model, use the same Markdown for it: the same heading levels and heading style, the same list marker and indentation, the same bold, italics, tables, rules, links and line breaks, the same blank lines around it.'
        : 'To format an element like its model, use the same characters for it: the same capitals, the same underlines, rules and boxes drawn with characters (as long as their text needs), the same bullet characters, indentation, column alignment with spaces, and blank lines.',
      ...(markdown ? [] : ['Write no Markdown or other markup that the resume itself does not use.']),
      width
        ? `The resume keeps its lines to ${width} characters or fewer. Break lines at the same width, indenting continuation lines as it does.`
        : 'The resume does not break lines inside a paragraph, so do not either.',
    ],
    letterSyntax: 'Write each as a plain paragraph with a blank line after it.',
    words: countWords(shown),
    pages: null,
    headerText: '',
    async finish(raw) {
      // Fences only around the whole document; the first line's indentation may be a centered name.
      const text = raw.replace(/\r\n?/g, '\n').replace(/^\s*```[a-z]*[ \t]*\n([\s\S]*?)\n```\s*$/i, '$1').replace(/^(?:[ \t]*\n)+/, '').trimEnd();
      const words = countWords(text);
      const problem = !words ? 'it has no text'
        : !markdown && MARKDOWN.test(text) && !MARKDOWN.test(shown) ? 'it uses Markdown, and the standard resume is plain text without any' : undefined;
      if (problem) return { problem, words, checked: text };
      return { data: `${text}\n`.replace(/\n/g, newline), text, words, checked: text };
    },
  };
}
