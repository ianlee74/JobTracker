import { beforeEach, describe, expect, test, vi } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import JSZip from "jszip";
import { makeResumeDocx, SERIF, SERIF_SECT_PR } from "./helpers/resume-docx.js";

const generate = vi.fn();
vi.mock("../src/providers/index.js", () => ({ generate, aiReady: async () => true }));

const APP_NAVY = "1F3864";

async function open() {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "jt-docx-"));
  fs.mkdirSync(path.join(home, "data"));
  process.env.JOBTRACKER_HOME = home;
  process.env.JOBTRACKER_DATA_DIR = path.join(home, "data");
  vi.resetModules();
  const db = await import("../src/core/db.js");
  const gen = await import("../src/core/generate.js");
  const tpl = await import("../src/core/docx-template.js");
  const [person] = db.listPeople() as any[];
  const resume = path.join(home, "resume.docx");
  fs.writeFileSync(resume, await makeResumeDocx());
  return { home, db, gen, tpl, person, resume };
}

/** A person with this resume and one job to write documents for. */
function withJob(db: any, person: any, resumePath: string) {
  db.updatePerson(person.id, { resume_path: resumePath, documents_dir: path.join(path.dirname(resumePath), "out") });
  db.addJobs([{ title: "Dispatch Lead", company: "Northline", url: "https://example.com/jobs/1" }], person.id);
  return (db.listJobs({ personId: person.id }) as any).jobs?.[0] ?? (db.listJobs({ personId: person.id }) as any)[0];
}

// What a model might send back: the resume's look, but its own idea of the root tag, no section
// properties, and some prose around it.
const reply = (body: string) => ({
  provider: "anthropic",
  text: `Here you go:\n<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>${body}</w:body></w:document>\nDone.`,
});
const GOOD = `<w:p><w:pPr><w:pStyle w:val="Heading1"/><w:jc w:val="center"/></w:pPr><w:r><w:rPr><w:rFonts w:ascii="${SERIF.font}" w:hAnsi="${SERIF.font}"/><w:b/></w:rPr><w:t>Experience</w:t></w:r></w:p>` +
  `<w:p><w:pPr><w:numPr><w:ilvl w:val="0"/><w:numId w:val="3"/></w:numPr></w:pPr><w:hyperlink r:id="rId7"><w:r><w:t>Ran dispatch &amp; routing.</w:t></w:r></w:hyperlink></w:p>`;

beforeEach(() => vi.clearAllMocks());

describe("a Word resume as the template", () => {
  test("is read without Word's noise, with what a document may reference", async () => {
    const { tpl, resume } = await open();
    const t = (await tpl.loadResumeTemplate(resume))!;
    expect(t.fromResume).toBe(true);
    expect(t.documentXml).toContain(SERIF.font);
    expect(t.documentXml).not.toMatch(/rsid|proofErr|bookmark|w:lang|paraId/);
    // The bullet Word split into three runs is one run again, with its text intact.
    expect(t.documentXml).toContain("<w:t>Run daily dispatch for forty drivers across three depots, keeping on-time delivery above ninety six percent for four straight years.</w:t>");
    expect(t.stylesXml).toContain('w:styleId="Heading1"');
    expect(t.stylesXml).toContain('w:styleId="Normal"');
    expect(t.stylesXml).not.toMatch(/Heading7|Quote|latentStyles/);
    expect([...t.relIds]).toEqual(expect.arrayContaining(["rId7", "rId8"]));
    expect([...t.numIds]).toEqual(["3"]);
    expect(t.styleIds.has("Quote")).toBe(true);
    expect(t.pages).toBe(1);
    expect(t.headerText).toContain("References on request");
    expect(t.rootTag).toContain("mc:Ignorable");
    expect(t.sectPr).toContain('r:id="rId8"');
  });

  test("other formats, and a broken file, have no formatting to copy", async () => {
    const { tpl, home } = await open();
    fs.writeFileSync(path.join(home, "r.md"), "# Dana");
    fs.writeFileSync(path.join(home, "bad.docx"), "not a zip");
    expect(await tpl.loadResumeTemplate(path.join(home, "r.md"))).toBeNull();
    expect(await tpl.loadResumeTemplate(path.join(home, "r.pdf"))).toBeNull();
    expect(await tpl.loadResumeTemplate(path.join(home, "bad.docx"))).toBeNull();
    expect(await tpl.loadResumeTemplate("")).toBeNull();
  });

  test("the word budget follows the person's own resume", async () => {
    const { tpl, resume, home } = await open();
    const one = (await tpl.loadResumeTemplate(resume))!;
    expect(tpl.resumeWordBudget(one, 920)).toBe(one.words);
    expect(tpl.resumeWordBudget({ ...one, pages: 4, words: 2000 }, 920)).toBe(1000);
    expect(tpl.resumeWordBudget({ ...one, pages: null, words: 2000 }, 920)).toBe(920);
    expect(tpl.resumeWordBudget({ ...one, pages: null, words: 400 }, 920)).toBe(400);
    expect(tpl.resumeWordBudget(null, 920)).toBe(920);
    fs.writeFileSync(path.join(home, "nopages.docx"), await makeResumeDocx({ pages: null }));
    expect((await tpl.loadResumeTemplate(path.join(home, "nopages.docx")))!.pages).toBeNull();
  });

  test("references the file doesn't have are named", async () => {
    const { tpl, resume } = await open();
    const t = (await tpl.loadResumeTemplate(resume))!;
    expect(tpl.referenceProblem(GOOD, t)).toBeNull();
    expect(tpl.referenceProblem('<w:numId w:val="0"/>', t)).toBeNull();
    const bad = '<w:hyperlink r:id="rId99"/><w:numId w:val="1"/><w:pStyle w:val="RoleHeader"/>';
    expect(tpl.referenceProblem(bad, t)).toMatch(/rId99.*numIds.*\(1\).*RoleHeader/s);
  });
});

describe("generating documents", () => {
  test("a Word resume's own look is what the model is shown and what the file is built on", async () => {
    const { db, gen, person, resume } = await open();
    const job = withJob(db, person, resume);
    generate.mockResolvedValue(reply(GOOD));
    const out = await gen.generateJobDocuments({ id: job.id });
    expect(out.documents.map((d: any) => d.kind)).toEqual(["resume", "cover_letter"]);

    for (const [request] of generate.mock.calls) {
      expect(request.instruction).toContain(SERIF.font);
      expect(request.instruction).toContain(SERIF.accent);
      expect(request.instruction).not.toContain(APP_NAVY);
      expect(request.instruction).not.toContain("RoleHeader");
      expect(request.instruction).toContain("References on request");
    }
    // The resume's budget is its own length, not the app template's 920.
    const words = generate.mock.calls[0][0].instruction.match(/at most (\d+) words/)[1];
    expect(Number(words)).toBeLessThan(400);

    const file = path.join(path.dirname(resume), "out", out.documents[0].path);
    const zip = await JSZip.loadAsync(fs.readFileSync(file));
    const xml = await zip.file("word/document.xml")!.async("string");
    expect(xml).toContain("mc:Ignorable");
    expect(xml).toContain(SERIF_SECT_PR.replace(/ w:rsidR="[^"]*"/, ""));
    expect(xml).not.toMatch(/Here you go|Done\./);
    expect(await zip.file("word/styles.xml")!.async("string")).toContain(SERIF.font);
    expect(zip.file("word/footer1.xml")).toBeTruthy();
  });

  test("a document that references something the resume file lacks is sent back", async () => {
    const { db, gen, person, resume } = await open();
    const job = withJob(db, person, resume);
    generate
      .mockResolvedValueOnce(reply('<w:p><w:pPr><w:pStyle w:val="RoleHeader"/></w:pPr><w:r><w:t>Northline</w:t></w:r></w:p>'))
      .mockResolvedValue(reply(GOOD));
    await gen.generateJobDocuments({ id: job.id });
    expect(generate.mock.calls[1][0].instruction).toMatch(/# Correction[\s\S]*styles that are not in the template \(RoleHeader\)/);
  });

  test("a resume that isn't a Word file gets the app's template with its own sections", async () => {
    const { db, gen, person, home } = await open();
    const md = path.join(home, "resume.md");
    fs.writeFileSync(md, "# Dana Okafor\n\n## Experience\n\nOperations Manager");
    const job = withJob(db, person, md);
    generate.mockResolvedValue(reply('<w:p><w:pPr><w:pStyle w:val="Name"/></w:pPr><w:r><w:t>Dana Okafor</w:t></w:r></w:p>'));
    const out = await gen.generateJobDocuments({ id: job.id });
    const { instruction } = generate.mock.calls[0][0];
    expect(instruction).toContain(APP_NAVY);
    expect(instruction).toContain("at most 920 words");
    expect(instruction).toContain("standard resume's own sections");
    expect(out.documents[0].path).toMatch(/resume\.docx$/);
  });

  test("a customized skill written for the app's template keeps it", async () => {
    const { db, gen, person, resume, home } = await open();
    const job = withJob(db, person, resume);
    const bundled = fs.readFileSync("skills/tailored-resume/SKILL.md", "utf8");
    fs.mkdirSync(path.join(home, "data", "skills", "tailored-resume"), { recursive: true });
    fs.writeFileSync(path.join(home, "data", "skills", "tailored-resume", "SKILL.md"), bundled.replace(/^match_resume:.*\r?\n/m, ""));
    generate.mockResolvedValue(reply('<w:p><w:pPr><w:pStyle w:val="Name"/></w:pPr><w:r><w:t>Dana Okafor</w:t></w:r></w:p>'));
    await gen.generateJobDocuments({ id: job.id }).catch(() => {});
    expect(generate.mock.calls[0][0].instruction).toContain(APP_NAVY);
  });
});
