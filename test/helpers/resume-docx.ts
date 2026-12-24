import JSZip from "jszip";

/**
 * A resume .docx the way Word saves one: direct formatting, revision ids, runs split by the spell
 * checker, a hyperlink, a list, a footer and a recorded page count. Its look (Georgia, maroon,
 * centred headings, no skills section) shares nothing with the app's own template, so a test can
 * tell which of the two a generated document was built on.
 */
export const SERIF = { font: "Georgia", accent: "7B2D26" };

const W = "http://schemas.openxmlformats.org/wordprocessingml/2006/main";
const R = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
const DECL = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n';

const rPr = (extra = "") => `<w:rPr><w:rFonts w:ascii="${SERIF.font}" w:hAnsi="${SERIF.font}"/>${extra}<w:lang w:val="en-US"/></w:rPr>`;
const run = (text: string, extra = "") => `<w:r w:rsidRPr="00AB12CD">${rPr(extra)}<w:t xml:space="preserve">${text}</w:t></w:r>`;
const para = (pPr: string, ...runs: string[]) => `<w:p w:rsidR="00F1A2B3" w:rsidRDefault="00F1A2B3" w14:paraId="1A2B3C4D">${pPr ? `<w:pPr>${pPr}</w:pPr>` : ""}${runs.join("")}</w:p>`;
const heading = (text: string) =>
  para(`<w:pStyle w:val="Heading1"/><w:jc w:val="center"/>`, run(text, `<w:b/><w:caps/><w:color w:val="${SERIF.accent}"/><w:sz w:val="26"/>`));
const bullet = (text: string) => {
  // Split the way a spell-check pass leaves it: three runs, one formatting.
  const cut = Math.floor(text.length / 3);
  return para(`<w:numPr><w:ilvl w:val="0"/><w:numId w:val="3"/></w:numPr><w:ind w:left="540" w:hanging="270"/>`,
    run(text.slice(0, cut), '<w:sz w:val="20"/>'), '<w:proofErr w:type="spellStart"/>', run(text.slice(cut, 2 * cut), '<w:sz w:val="20"/>'), '<w:proofErr w:type="spellEnd"/>', run(text.slice(2 * cut), '<w:sz w:val="20"/>'));
};
const role = (title: string, employer: string, dates: string, bullets: string[]) => [
  para('<w:tabs><w:tab w:val="right" w:pos="9360"/></w:tabs><w:spacing w:before="160"/>', run(title, '<w:b/><w:sz w:val="22"/>'), run(`, ${employer}`, '<w:i/><w:sz w:val="22"/>'), `<w:r>${rPr('<w:sz w:val="20"/>')}<w:tab/><w:t>${dates}</w:t></w:r>`),
  ...bullets.map(bullet),
].join("");

export const SERIF_SECT_PR = '<w:sectPr w:rsidR="00F1A2B3"><w:footerReference w:type="default" r:id="rId8"/><w:pgSz w:w="12240" w:h="15840"/><w:pgMar w:top="1440" w:right="1440" w:bottom="1440" w:left="1440" w:header="720" w:footer="720" w:gutter="0"/></w:sectPr>';

const documentXml = DECL +
  `<w:document xmlns:w="${W}" xmlns:r="${R}" xmlns:w14="http://schemas.microsoft.com/office/word/2010/wordml" xmlns:mc="http://schemas.openxmlformats.org/markup-compatibility/2006" mc:Ignorable="w14"><w:body>` +
  para('<w:jc w:val="center"/>', '<w:bookmarkStart w:id="0" w:name="_GoBack"/><w:bookmarkEnd w:id="0"/>', run("Dana Okafor", `<w:b/><w:color w:val="${SERIF.accent}"/><w:sz w:val="44"/>`)) +
  para('<w:jc w:val="center"/>', run("Portland, OR | 503-555-0142 | ", '<w:sz w:val="20"/>'), `<w:hyperlink r:id="rId7">${run("dana.okafor@example.com", '<w:sz w:val="20"/>')}</w:hyperlink>`) +
  heading("Experience") +
  role("Operations Manager", "Cascade Freight Cooperative", "2019 – Present", [
    "Run daily dispatch for forty drivers across three depots, keeping on-time delivery above ninety six percent for four straight years.",
    "Cut fuel spend eleven percent by rebuilding the route plan around backhaul loads and renegotiating two carrier contracts.",
    "Hired and trained a team of six dispatchers and wrote the onboarding handbook that the cooperative still uses today.",
  ]) +
  role("Logistics Coordinator", "Willamette Produce Company", "2014 – 2019", [
    "Scheduled inbound produce from sixty growers into a single cold-storage warehouse with fewer than one percent spoilage claims.",
    "Moved order tracking from paper tickets to a shared spreadsheet system, which halved the time spent answering customer status calls.",
  ]) +
  heading("Education") +
  para("", run("B.S. Supply Chain Management, Portland State University, 2014", '<w:sz w:val="20"/>')) +
  heading("Volunteer") +
  para("", run("Board treasurer, Sellwood Community Food Pantry, 2020 – Present", '<w:sz w:val="20"/>')) +
  SERIF_SECT_PR + "</w:body></w:document>";

const stylesXml = DECL + `<w:styles xmlns:w="${W}">` +
  `<w:docDefaults><w:rPrDefault><w:rPr><w:rFonts w:ascii="${SERIF.font}" w:hAnsi="${SERIF.font}"/><w:sz w:val="22"/></w:rPr></w:rPrDefault></w:docDefaults>` +
  '<w:latentStyles w:defLockedState="0" w:count="2"><w:lsdException w:name="Normal" w:uiPriority="0"/><w:lsdException w:name="heading 9" w:uiPriority="9"/></w:latentStyles>' +
  '<w:style w:type="paragraph" w:default="1" w:styleId="Normal"><w:name w:val="Normal"/><w:pPr><w:spacing w:after="60"/></w:pPr></w:style>' +
  `<w:style w:type="paragraph" w:styleId="Heading1"><w:name w:val="heading 1"/><w:basedOn w:val="Normal"/><w:pPr><w:pBdr><w:bottom w:val="double" w:sz="4" w:space="1" w:color="${SERIF.accent}"/></w:pBdr><w:spacing w:before="240"/></w:pPr></w:style>` +
  '<w:style w:type="paragraph" w:styleId="Heading7"><w:name w:val="heading 7"/><w:basedOn w:val="Normal"/></w:style>' +
  '<w:style w:type="paragraph" w:styleId="Quote"><w:name w:val="Quote"/></w:style>' +
  "</w:styles>";

const numberingXml = DECL + `<w:numbering xmlns:w="${W}"><w:abstractNum w:abstractNumId="2"><w:lvl w:ilvl="0"><w:start w:val="1"/><w:numFmt w:val="bullet"/><w:lvlText w:val="–"/><w:lvlJc w:val="left"/></w:lvl></w:abstractNum><w:num w:numId="3"><w:abstractNumId w:val="2"/></w:num></w:numbering>`;

export async function makeResumeDocx({ pages = 1 as number | null } = {}): Promise<Buffer> {
  const zip = new JSZip();
  zip.file("[Content_Types].xml", DECL + '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/>' +
    '<Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/><Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/>' +
    '<Override PartName="/word/numbering.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.numbering+xml"/><Override PartName="/word/footer1.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.footer+xml"/>' +
    '<Override PartName="/docProps/app.xml" ContentType="application/vnd.openxmlformats-officedocument.extended-properties+xml"/></Types>');
  zip.file("_rels/.rels", DECL + `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="${R}/officeDocument" Target="word/document.xml"/><Relationship Id="rId2" Type="${R}/extended-properties" Target="docProps/app.xml"/></Relationships>`);
  zip.file("word/document.xml", documentXml);
  zip.file("word/styles.xml", stylesXml);
  zip.file("word/numbering.xml", numberingXml);
  zip.file("word/footer1.xml", DECL + `<w:ftr xmlns:w="${W}"><w:p><w:pPr><w:jc w:val="center"/></w:pPr><w:r><w:t>Dana Okafor — References on request</w:t></w:r></w:p></w:ftr>`);
  zip.file("word/_rels/document.xml.rels", DECL + `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="${R}/styles" Target="styles.xml"/><Relationship Id="rId2" Type="${R}/numbering" Target="numbering.xml"/>` +
    `<Relationship Id="rId7" Type="${R}/hyperlink" Target="mailto:dana.okafor@example.com" TargetMode="External"/><Relationship Id="rId8" Type="${R}/footer" Target="footer1.xml"/></Relationships>`);
  zip.file("docProps/app.xml", DECL + `<Properties xmlns="http://schemas.openxmlformats.org/officeDocument/2006/extended-properties"><Application>Microsoft Office Word</Application>${pages ? `<Pages>${pages}</Pages>` : ""}</Properties>`);
  return zip.generateAsync({ type: "nodebuffer", compression: "DEFLATE" });
}
