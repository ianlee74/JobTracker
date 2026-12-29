import { beforeEach, describe, expect, test, vi } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const generate = vi.fn();
vi.mock("../src/providers/index.js", () => ({ generate, aiReady: async () => true }));

/**
 * The PDFs are printed from made-up resumes: `classic` (Times, centered head, justified
 * text, links, drawn bullets, two pages), `sidebar` (a dark full-height column, A4) and `banner`
 * (a full-width colored head, words on colored boxes, typed dashes as bullets) and `icons` (contact icons as outlines, on a
 * disc and as an image, check marks and an icon font as bullets, a rating in dots) and `margins`
 * (bold and italic fonts named as the regular one, a short first page with wider margins).
 */
const fixture = (name: string) => path.resolve("test/fixtures/resumes", `${name}.pdf`);

async function open() {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "jt-source-"));
  fs.mkdirSync(path.join(home, "data"));
  process.env.JOBTRACKER_HOME = home;
  process.env.JOBTRACKER_DATA_DIR = path.join(home, "data");
  vi.resetModules();
  const db = await import("../src/core/db.js");
  const gen = await import("../src/core/generate.js");
  const src = await import("../src/core/resume-source.js");
  const print = await import("../src/core/pdf-print.js");
  const [person] = db.listPeople() as any[];
  const jobFor = (resume: string) => {
    db.updatePerson(person.id, { resume_path: resume, documents_dir: path.join(home, "out") });
    db.addJobs([{ title: "Dispatch Lead", company: "Northline", url: "https://example.com/jobs/1" }], person.id);
    return (db.listJobs({ personId: person.id }) as any)[0] ?? (db.listJobs({ personId: person.id }) as any).jobs[0];
  };
  return { home, db, gen, src, print, jobFor };
}
const save = (home: string, name: string, text: string) => {
  const file = path.join(home, name);
  fs.writeFileSync(file, text);
  return file;
};
const css = (style: string, cls: string) => new RegExp(`\\.${cls}\\{([^}]*)\\}`).exec(style)![1];
const paraWith = (body: string, text: string) => new RegExp(`<p class="(p\\d+)">(?:(?!</p>)[\\s\\S])*${text}`).exec(body)![1];

beforeEach(() => vi.clearAllMocks());

describe("reading a PDF's look", () => {
  test("fonts, sizes, alignment, spacing and links", async () => {
    const { src } = await open();
    const s = (await src.loadResumeSource(fixture("classic")))!;
    const [body, style] = s.shown.map((x) => x.text);
    expect(s.ext).toBe(".pdf");
    expect(s.pages).toBe(2);
    const name = css(style, paraWith(body, "DANA OKAFOR"));
    expect(name).toContain('"Times New Roman PDF","Times New Roman","Times New Roman PDF Any",serif');
    expect(name).toContain("font-size:20pt");
    expect(name).toContain("letter-spacing:2pt");
    expect(name).toContain("text-align:center");
    expect(css(style, paraWith(body, "Operations leader"))).toContain("text-align:justify");
    expect(css(style, paraWith(body, "EXPERIENCE"))).toMatch(/border-bottom:0.75pt solid #000000/);
    expect(body).toContain('<a href="mailto:dana@example.com">');
    // Wrapped lines are one paragraph again, and the date is set against the right margin.
    expect(body).toContain("keeping on-time delivery above ninety six percent for four straight years.</p>");
    expect(body).toMatch(/<span class="r\d+">Cascade Freight Cooperative<\/span><\/span><span class="right">Portland, OR/);
  });

  test("drawn bullets become list items", async () => {
    const { src } = await open();
    const s = (await src.loadResumeSource(fixture("classic")))!;
    const cls = paraWith(s.shown[0].text, "Cut fuel spend");
    expect(s.shown[1].text).toContain(`.${cls}::before{content:"•"`);
  });

  test("a sidebar stays a column on its colored panel", async () => {
    const { src } = await open();
    const s = (await src.loadResumeSource(fixture("sidebar")))!;
    const [body, style] = s.shown.map((x) => x.text);
    const [left, right] = body.split(/<\/div>\n<div class="t\d+">/);
    expect(left).toMatch(/Contact[\s\S]*Skills[\s\S]*Education/);
    expect(left).not.toContain("Dana Okafor");
    expect(right).toMatch(/Dana Okafor[\s\S]*Experience/);
    expect(s.letterSyntax).toContain("columns");
  });

  test("a colored head and words on colored boxes", async () => {
    const { src } = await open();
    const s = (await src.loadResumeSource(fixture("banner")))!;
    const [body, style] = s.shown.map((x) => x.text);
    expect(css(style, paraWith(body, "Dana Okafor"))).toContain("background:#2F5D50");
    expect(style).toMatch(/\.r\d+\{background:#E3EFEA;padding:/);
    expect(style).toContain('content:"–"');
  });

  test("icons are kept as drawings", async () => {
    const { src } = await open();
    const s = (await src.loadResumeSource(fixture("icons")))!;
    const [body, style] = s.shown.map((x) => x.text);
    const img = (n: number) => `<img class="i\\d+" src="resume-data-${n}" alt="">`;
    expect(body).toMatch(new RegExp(`${img(1)} dana@example.com +${img(2)} 555 0100 +${img(3)} dana.example.com`));
    // Four full dots are one image, the empty one another.
    expect(body).toMatch(new RegExp(`Spanish(?: ${img(4)}){4} ${img(5)}</p>`));
    // Icons that start several lines are bullets, whether outlines or characters of an icon font.
    for (const text of ["Cut fuel spend", "Safety prize"]) {
      expect(style).toMatch(new RegExp(`\\.${paraWith(body, text)}::before\\{content:"";[^}]*background:url\\("icon"\\)`));
    }
    // Neither the image data nor the icon font's private characters reach the model.
    expect(body + style).not.toMatch(/base64|[\ue000-\uf8ff\ufffc]/);
    expect(s.syntax.join(" ")).toContain("<img>");
    expect(style).toContain("background:#DBEAFE");
  });

  test("bold and italic fonts that share the regular one's name", async () => {
    const { src } = await open();
    const s = (await src.loadResumeSource(fixture("margins")))!;
    const [body, style] = s.shown.map((x) => x.text);
    const [, bold] = /Operations leader with <span class="(r\d+)">twelve years of experience <\/span>building/.exec(body)!;
    expect(css(style, bold)).toBe("font-weight:700");
    // A bullet that is mostly bold is still ordinary text with bold words.
    expect(css(style, paraWith(body, "Known for"))).not.toContain("font-weight");
    expect(css(style, paraWith(body, "Dispatch Lead"))).toContain("font-weight:700");
    const place = css(style, paraWith(body, "Cascade Freight"));
    expect(place).toContain("font-style:italic");
    expect(place).not.toContain("font-weight");
  });

  test("a page keeps its own margins and where it starts", async () => {
    const { src } = await open();
    const s = (await src.loadResumeSource(fixture("margins")))!;
    const [body, style] = s.shown.map((x) => x.text);
    const [first, second] = [...body.matchAll(/<p class="(p\d+)">Dana Okafor/g)].map((m) => css(style, m[1]));
    expect(first).toMatch(/margin:0pt 35.25pt 0 36pt/);
    expect(first).not.toContain("break-before");
    expect(second).toMatch(/margin:0pt -0.75pt 0 0pt.*break-before:page/);
    // Lines wrapped at the wider margins are whole paragraphs again.
    expect(body).toContain("that carriers and customers both trust every day of the year</p>");
    expect(css(style, "letter")).toContain("margin:10pt 36pt 10pt 36pt");
    expect(s.syntax.join(" ")).toContain("starts a new page");
    expect((await src.loadResumeSource(fixture("classic")))!.syntax.join(" ")).not.toContain("starts a new page");
  });

  test("the PDF's own fonts travel along", async () => {
    const { src, print } = await open();
    const s = (await src.loadResumeSource(fixture("margins")))!;
    let html = "";
    print.setPdfPrinter(async (p) => { html = p.html; return fs.readFileSync(fixture("margins")); });
    await s.finish(s.shown[0].text, { pages: 2 });
    const faces = [...html.matchAll(/@font-face\{font-family:"([^"]+)";font-weight:(\d+);font-style:(\w+);src:url\("data:font\/ttf;base64,([^"]+)"\);unicode-range:([^}]+)\}/g)];
    expect(faces.map((f) => f.slice(1, 4).join(" ")).sort()).toEqual(expect.arrayContaining(["Example Sans PDF 400 normal", "Example Sans PDF 700 normal", "Example Sans PDF 400 italic", "Example Sans PDF Any 400 normal"]));
    for (const f of faces) {
      const font = Buffer.from(f[4], "base64");
      const tags = Array.from({ length: font.readUInt16BE(4) }, (_, i) => font.toString("latin1", 12 + 16 * i, 16 + 16 * i));
      expect(tags).toEqual(expect.arrayContaining(["cmap", "glyf", "head", "hhea", "hmtx", "loca", "maxp", "name", "post"]));
      expect(f[5]).toContain("U+20");
    }
    // The model needs the look of the page, not the fonts.
    expect(s.shown.map((x) => x.text).join("")).not.toMatch(/base64|@font-face/);
  });

  test("a scan has no look to copy", async () => {
    const { src, home } = await open();
    vi.spyOn(console, "error").mockImplementation(() => {});
    expect(await src.loadResumeSource(save(home, "scan.pdf", "not a pdf"))).toBeNull();
    expect(await src.loadResumeSource("")).toBeNull();
  });
});

describe("the new document has the resume's own format", () => {
  test("a PDF resume gives PDFs printed in its style", async () => {
    const { gen, print, jobFor, home } = await open();
    const job = jobFor(fixture("classic"));
    const jobs: any[] = [];
    print.setPdfPrinter(async (p) => { jobs.push(p); return fs.readFileSync(fixture("sidebar")); });
    generate.mockResolvedValue({ text: 'Here:\n<body><p class="p1" style="color:red" onclick="x()">DANA OKAFOR</p><script>x()</script><img src="https://evil.example/x.png"></body>' });
    const out = await gen.generateJobDocuments({ id: job.id });
    expect(out.documents.map((d: any) => path.basename(d.path))).toEqual(["resume.pdf", "cover-letter.pdf"]);
    expect(fs.readFileSync(path.join(home, "out", out.documents[0].path)).subarray(0, 5).toString()).toBe("%PDF-");
    expect(jobs[0].html).toContain('<p class="p1">DANA OKAFOR</p>');
    expect(jobs[0].html).toContain('"Times New Roman"');
    expect(jobs[0].html).not.toMatch(/<script|evil|onclick|color:red|Here:/);
    expect(generate.mock.calls[0][0].instruction).not.toContain("w:document");
  });

  test("the resume's icons are drawn in the new document", async () => {
    const { gen, print, jobFor } = await open();
    const job = jobFor(fixture("icons"));
    const jobs: any[] = [];
    print.setPdfPrinter(async (p) => { jobs.push(p); return fs.readFileSync(fixture("icons")); });
    generate.mockResolvedValue({ text: '<body><p class="p2"><img class="i1" src="resume-data-1" alt=""> dana@example.com</p></body>' });
    await gen.generateJobDocuments({ id: job.id });
    const [, data] = /<img class="i1" src="data:image\/svg\+xml;base64,([^"]+)" alt=""> dana@example.com/.exec(jobs[0].html)!;
    expect(Buffer.from(data, "base64").toString()).toMatch(/^<svg [^>]*>(?:<path d="M[^"]+" fill="none" stroke="#1D4ED8" [^>]*stroke-linecap="round"[^>]*\/>){2}<\/svg>$/);
    expect(jobs[0].html).toMatch(/::before\{content:"";[^}]*url\("data:image\/svg\+xml;base64,/);
  });

  test("an unknown class and too many pages are sent back", async () => {
    const { gen, print, jobFor } = await open();
    vi.spyOn(console, "error").mockImplementation(() => {});
    const job = jobFor(fixture("sidebar"));
    const pdfs = [fixture("classic"), fixture("sidebar"), fixture("sidebar")];
    print.setPdfPrinter(async () => fs.readFileSync(pdfs.shift()!));
    generate.mockResolvedValueOnce({ text: '<body><p class="nope">Dana</p></body>' }).mockResolvedValue({ text: '<body><p class="p1">Dana</p></body>' });
    await gen.generateJobDocuments({ id: job.id });
    expect(generate.mock.calls[1][0].instruction).toMatch(/# Correction[\s\S]*classes that are not in the style sheet \(nope\)/);
    expect(generate.mock.calls[2][0].instruction).toMatch(/# Correction[\s\S]*takes 2 pages, over the limit of 1/);
  });

  test("Markdown gives Markdown", async () => {
    const { gen, jobFor, home } = await open();
    const job = jobFor(save(home, "resume.md", "Dana Okafor\r\n===\r\n\r\n* **Dispatch** lead\r\n"));
    generate.mockResolvedValue({ text: "```markdown\nDana Okafor\n===\n\n* **Routes** lead\n```" });
    const out = await gen.generateJobDocuments({ id: job.id });
    expect(out.documents.map((d: any) => path.basename(d.path))).toEqual(["resume.md", "cover-letter.md"]);
    expect(fs.readFileSync(path.join(home, "out", out.documents[0].path), "utf8")).toBe("Dana Okafor\r\n===\r\n\r\n* **Routes** lead\r\n");
    expect(generate.mock.calls[0][0].instruction).toContain("Dana Okafor\n===\n\n* **Dispatch** lead");
  });

  test("standing cover letter instructions go to the letter only, before this job's own", async () => {
    const { db, gen, jobFor, home } = await open();
    const job = jobFor(save(home, "resume.md", "# Dana Okafor\n"));
    db.updatePerson(job.person_id, { cover_letter_instructions: "Mention my volunteering." });
    generate.mockResolvedValue({ text: "# Dana Okafor" });
    await gen.generateJobDocuments({ id: job.id, instructions: "Lead with Kubernetes." });
    const [resume, letter] = generate.mock.calls.map(([c]: any) => c.instruction);
    expect(resume).toContain("Lead with Kubernetes.");
    expect(resume).not.toContain("Mention my volunteering.");
    expect(letter).toMatch(/Mention my volunteering\.[\s\S]*Lead with Kubernetes\./);
  });

  test("plain text stays plain text, with its own conventions", async () => {
    const { gen, jobFor, home } = await open();
    vi.spyOn(console, "error").mockImplementation(() => {});
    const job = jobFor(save(home, "resume.txt", "        DANA OKAFOR\n\nEXPERIENCE\n----------\n  o Ran dispatch\n"));
    generate.mockResolvedValueOnce({ text: "# DANA OKAFOR\n\n**Experience**" }).mockResolvedValue({ text: "\n        DANA OKAFOR\n\nEXPERIENCE\n----------\n  o Planned routes\n" });
    const out = await gen.generateJobDocuments({ id: job.id });
    expect(out.documents[0].path).toMatch(/resume\.txt$/);
    expect(generate.mock.calls[1][0].instruction).toMatch(/# Correction[\s\S]*uses Markdown/);
    expect(fs.readFileSync(path.join(home, "out", out.documents[0].path), "utf8")).toBe("        DANA OKAFOR\n\nEXPERIENCE\n----------\n  o Planned routes\n");
  });

  test("lines are broken only when the resume breaks them", async () => {
    const { src, home } = await open();
    const rules = async (name: string, text: string) => (await src.loadResumeSource(save(home, name, text)))!.syntax.join(" ");
    const line = "Ran daily dispatch for forty drivers across three";
    expect(await rules("a.txt", `DANA OKAFOR\n\n${line} depots,\nand kept every one of them on time.\n`)).toContain("to 57 characters or fewer");
    expect(await rules("b.md", `# Dana\n\n${line} depots.\n\n- One\n- Two\n`)).toContain("does not break lines");
  });

  test("a web page keeps its own head and images", async () => {
    const { gen, jobFor, home } = await open();
    const long = "Ran daily dispatch for forty drivers. ".repeat(20);
    const page = `<html><head><style>.n{color:teal}</style></head><body class="cv"><h1 class="n">Dana</h1><img src="data:image/png;base64,AAAA"><p>${long}</p></body></html>`;
    const job = jobFor(save(home, "resume.html", page));
    generate.mockResolvedValue({ text: '<body><h1 class="n">Dana</h1><img src="resume-data-1"><p>Planned routes.</p></body>' });
    const out = await gen.generateJobDocuments({ id: job.id });
    const html = fs.readFileSync(path.join(home, "out", out.documents[0].path), "utf8");
    expect(html).toContain('<style>.n{color:teal}</style></head><body class="cv">');
    expect(html).toContain('<img src="data:image/png;base64,AAAA">');
    expect(html).toMatch(/<\/body><\/html>$/);
    expect(generate.mock.calls[0][0].instruction).not.toContain("base64");
  });

  test("every format is written to the same rules", async () => {
    const { gen, print, jobFor, home } = await open();
    const { makeResumeDocx } = await import("./helpers/resume-docx.js");
    fs.writeFileSync(path.join(home, "r.docx"), await makeResumeDocx());
    print.setPdfPrinter(async () => fs.readFileSync(fixture("sidebar")));
    generate.mockRejectedValue(new Error("stop"));
    const shared: string[] = [];
    for (const file of [path.join(home, "r.docx"), fixture("classic"), save(home, "r.md", "# Dana"), save(home, "r.txt", "DANA")]) {
      const job = jobFor(file);
      await gen.generateJobDocuments({ id: job.id }).catch(() => {});
      const { instruction } = generate.mock.calls.at(-1)![0];
      shared.push(/- Write every element[\s\S]*?you chose to write\./.exec(instruction)![0]);
    }
    expect(new Set(shared).size).toBe(1);
  });
});
