import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { companiesAtLimit, getCompany, getPerson, listJobDocuments, DB_PATH } from './db.js';
import { documentsDir, fileText, loadSkill } from './generate.js';
import { pdfText } from '../providers/text.js';

// Filling in online job applications. Each person has a standard answers file: a Markdown file
// of the answers they give on application forms (contact details, work authorization, salary,
// screening questions), kept anywhere on the PC. JobTracker points to it, creates it when it is
// missing, and builds the prompt that has Claude in Chrome fill a job's application from it.

export const ANSWERS_FILE_NAME = 'Job_Application_Standard_Answers.md';

const SECTIONS = ['Personal / Contact', 'Current Employment', 'Preferences', 'Screening Questions', 'Work Authorization'];

function template(name: string) {
  const table = '| Question | Answer |\n| -------- | ------ |\n';
  return `# Job Application Standard Answers — ${name}\n\n`
    + 'Use these answers when filling out job application forms for me. If neither my resume nor this file covers a question, or the wording changes the meaning, ask me before answering. Where an answer here is a date or an amount, work out what the form asks from it ("since March 2025" answers "at least 6 months?"). Never enter passwords, and never click Submit for me.\n\n'
    + SECTIONS.map(s => `## ${s}\n\n${table}`).join('\n');
}

// A resume dropped the old way lives in the data folder's postings/ snapshot store; the answers
// file should not land there.
function isSnapshot(file: string) {
  const postings = path.resolve(path.dirname(DB_PATH), 'postings').toLowerCase() + path.sep;
  return path.resolve(file).toLowerCase().startsWith(postings);
}

/** The answers file a person uses: the saved path, else next to their resume, else in their documents folder. */
export function answersPath(person): string {
  if (person?.answers_path) return path.resolve(person.answers_path);
  const resume = person?.resume_path ? path.resolve(person.resume_path) : '';
  const dir = resume && !isSnapshot(resume) ? path.dirname(resume) : documentsDir(person);
  return path.join(dir, ANSWERS_FILE_NAME);
}

/** The answers file's path, created from the blank template first if it doesn't exist yet. Never overwrites. */
export function ensureAnswersFile(person): { path: string; created: boolean } {
  const file = answersPath(person);
  if (existsSync(file)) return { path: file, created: false };
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(file, template(person.preferred_name || person.name), { flag: 'wx' });
  return { path: file, created: true };
}

export function readAnswers(person) {
  const { path: file, created } = ensureAnswersFile(person);
  return { path: file, created, text: readFileSync(file, 'utf8') };
}

export const cell = (s: string) => String(s ?? '').replace(/\r?\n/g, ' ').replace(/\|/g, '\\|').trim();

/** Puts a row at the end of the table under its `## section` heading (matched ignoring case), or under a new section at the end. */
export function insertRow(lines: string[], section: string, row: string) {
  const head = lines.findIndex(l => /^##\s/.test(l) && l.replace(/^##\s+/, '').trim().toLowerCase() === section.toLowerCase());
  if (head < 0) {
    lines.push('', `## ${section}`, '', '| Question | Answer |', '| -------- | ------ |', row);
    return;
  }
  let end = head + 1;
  while (end < lines.length && !/^#{1,2}\s/.test(lines[end])) end++;
  // After the section's last table row; a section with no table gets one.
  let last = -1;
  for (let i = head + 1; i < end; i++) if (lines[i].trim().startsWith('|')) last = i;
  if (last < 0) lines.splice(head + 1, 0, '', '| Question | Answer |', '| -------- | ------ |', row);
  else lines.splice(last + 1, 0, row);
}

/** The date on this PC, which answers such as "since March 2025" are worked out from. */
export const today = (now = new Date()) => now.toLocaleDateString('en-US', { year: 'numeric', month: 'long', day: 'numeric' });

/** Where the answers file has this question, and its answer as written there. Only plain two-column rows count. */
function findRows(lines: string[], question: string) {
  const key = (s: string) => s.replace(/\\\|/g, '|').replace(/\s+/g, ' ').trim().toLowerCase();
  return lines.flatMap((l, line) => {
    const cells = l.trim().match(/^\|((?:\\.|[^\\|])*)\|((?:\\.|[^\\|])*)\|$/);
    return cells && key(cells[1]!) === key(question) ? [{ line, answer: cells[2]!.trim() }] : [];
  });
}

/** The saved answer to exactly this question, or null. Never creates the file. */
export function savedAnswer(person, question: string): string | null {
  const file = answersPath(person);
  return existsSync(file) ? findRows(readFileSync(file, 'utf8').split(/\r?\n/), question)[0]?.answer ?? null : null;
}

/**
 * Adds question/answer rows to the answers file. Each goes at the end of the table under its
 * `## section` heading (matched ignoring case), or under a new section at the end of the file.
 * One with `replaces`, the question of a saved row, takes that row's place instead. No other line
 * is changed, and nothing is written if a row to replace isn't there exactly once.
 */
export function addAnswers(person, entries: { question: string; answer: string; section?: string; replaces?: string }[]) {
  const { path: file } = ensureAnswersFile(person);
  const raw = readFileSync(file, 'utf8');
  const eol = raw.includes('\r\n') ? '\r\n' : '\n'; // keep the file's own line endings
  const lines = raw.replace(/\s+$/, '').split(/\r?\n/);
  const added: string[] = [];
  const replaced: { question: string; answer: string }[] = [];
  for (const e of entries) {
    const question = cell(e.question);
    if (!question) continue;
    const row = `| ${question} | ${cell(e.answer)} |`;
    if (e.replaces?.trim()) {
      const rows = findRows(lines, e.replaces);
      if (rows.length !== 1) throw new Error(`Nothing was saved: the answers file has ${rows.length || 'no'} rows with the question "${e.replaces}". Give \`replaces\` exactly as the file has it, or leave it out to add a row.`);
      lines[rows[0]!.line] = row;
      replaced.push({ question: e.replaces, answer: rows[0]!.answer });
      added.push(question);
      continue;
    }
    insertRow(lines, (e.section || 'Added while applying').trim(), row);
    added.push(question);
  }
  writeFileSync(file, lines.join(eol) + eol);
  return { path: file, added, replaced };
}

/** The generated documents for a job, as absolute paths (the person's documents folder holds them). */
export function jobDocumentPaths(job) {
  const base = documentsDir(getPerson(job.person_id));
  return Object.fromEntries(listJobDocuments(job.id).map(d => [d.kind, path.resolve(base, d.path)]));
}

export async function documentText(file: string): Promise<string | null> {
  try {
    return /\.pdf$/i.test(file) ? await pdfText(readFileSync(file).toString('base64')) : await fileText(file);
  } catch {
    return null;
  }
}

const limitNote = (c) => `Maximum applications already submitted to ${c.name}: you have ${c.open_applications} open and it allows ${c.max_open_applications}`;

/** Why the person can't apply for this job now because of its company's limit on open applications, or ''. A job already applied for is past that. */
export function limitRefusal(job): string {
  if (!['new', 'Interested'].includes(job.status)) return '';
  const company = getCompany(job.company, { personId: job.person_id });
  return company.at_application_limit ? limitNote(company) : '';
}

/** Throws when the company's limit is reached. Call before writing documents; the ways to apply use applyRefusal. */
export function refuseAtLimit(job) {
  const reason = limitRefusal(job);
  if (reason) throw new Error(`${reason}. Try again once one of them closes, or change the limit on the company's page.`);
}

/** Adds application_limit for the pages: the limit note on every job of a company where its person has reached the limit, else ''. */
export function withLimitNotes(jobs: any[]): any[] {
  const notes = new Map<number, Map<string, string>>();
  for (const { person_id } of jobs) {
    if (!notes.has(person_id)) notes.set(person_id, new Map(companiesAtLimit(person_id).map(c => [c.name, limitNote(c)])));
  }
  return jobs.map(job => ({ ...job, application_limit: notes.get(job.person_id)!.get(job.company) ?? '' }));
}

/** Why this job must not be applied to from JobTracker, or '' when it may be. */
export const applyRefusal = (job) => (job.via_recruiter ? 'You are working with a recruiter on this job, so don\'t apply for it yourself' : limitRefusal(job));

export function refuseApply(job) {
  const reason = applyRefusal(job);
  if (reason) throw new Error(`Job ${job.id}: ${reason}.`);
}

/** Everything needed to fill in one job's application form, for the MCP tools. */
export async function applicationProfile(job) {
  refuseApply(job);
  const person = getPerson(job.person_id);
  const answers = readAnswers(person);
  const documents: Record<string, string> = jobDocumentPaths(job);
  const resume = documents.resume || person.resume_path;
  // A tailored resume leaves things out, and the standard answers don't repeat the resume.
  const standard = documents.resume && person.resume_path ? await documentText(path.resolve(person.resume_path)) : null;
  return {
    today: today(),
    job: { id: job.id, title: job.title, company: job.company, url: job.url, status: job.status, posted_salary: job.salary || null, salary_min: job.salary_min, salary_max: job.salary_max },
    person: { name: person.name, preferred_name: person.preferred_name, email: person.email },
    answers_path: answers.path,
    answers_file_created: answers.created,
    answers: answers.text,
    documents,
    standard_resume: person.resume_path || null,
    // For text boxes on the form. Claude can attach a Word file but not read one.
    resume_text: resume ? await documentText(path.resolve(resume)) : null,
    standard_resume_text: standard,
    cover_letter_text: documents.cover_letter ? await documentText(documents.cover_letter) : null
  };
}

/** The job's web address to apply at, or '' for a local posting. A bare host ("example.com/job") gets https://, as the UI's links do. */
export function applyUrl(url: string) {
  const u = String(url || '').trim();
  if (/^https?:\/\//i.test(u)) return u;
  if (!/^[a-z][\w+.-]*:/i.test(u) && /^[\w-]+(\.[\w-]+)+(\/|$)/.test(u)) return 'https://' + u;
  return '';
}

/**
 * The self-contained prompt pasted into Claude in Chrome. The side panel (a Cowork session) has the
 * user's plugins and connectors but may not reach JobTracker's local stdio MCP server, so everything
 * it needs travels in the prompt: the job, the files
 * to attach, the job-application-filler skill (the filling rules; editable in Settings → Skills),
 * the answers file and the standard resume's text, since the answers don't repeat the resume.
 */
export async function applicationPrompt(job) {
  refuseApply(job);
  const person = getPerson(job.person_id);
  const answers = readAnswers(person);
  const skill = await loadSkill('job-application-filler');
  const docs = jobDocumentPaths(job);
  const resume = person.resume_path ? await documentText(path.resolve(person.resume_path)) : null;
  const files = [
    docs.resume ? `- Tailored resume: ${docs.resume}` : person.resume_path && `- Resume: ${path.resolve(person.resume_path)}`,
    docs.cover_letter && `- Cover letter: ${docs.cover_letter}`,
  ].filter(Boolean);
  return `Please help me fill out this job application in my browser. I'm ${person.preferred_name || person.name}.

Job: ${job.title} at ${job.company} (JobTracker job #${job.id}, person "${person.name}")
Application page: ${applyUrl(job.url)}
Today's date: ${today()}
Posted salary: ${job.salary || 'not known; look for it on the posting'}
${files.length ? `Files to attach:\n${files.join('\n')}\n` : ''}My standard answers file: ${answers.path}

Follow these instructions:

<instructions>
${skill.instructions}
</instructions>

My standard answers:

<answers>
${answers.text.trim()}
</answers>
${resume?.trim() ? `
My standard resume, for what the answers don't cover (attach the file listed above, not this):

<resume>
${resume.trim()}
</resume>
` : ''}`;
}
