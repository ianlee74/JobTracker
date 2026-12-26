import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { getPerson, listJobDocuments, DB_PATH } from './db.js';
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
    + 'Use these answers when filling out job application forms for me. If neither my resume nor this file covers a question, or the wording changes the meaning, ask me before answering. Never enter passwords, and never click Submit for me.\n\n'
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

/** Adds question/answer rows to the answers file. Existing lines are never changed. */
export function addAnswers(person, entries: { question: string; answer: string; section?: string }[]) {
  const { path: file } = ensureAnswersFile(person);
  const raw = readFileSync(file, 'utf8');
  const eol = raw.includes('\r\n') ? '\r\n' : '\n'; // keep the file's own line endings
  const lines = raw.replace(/\s+$/, '').split(/\r?\n/);
  const added: string[] = [];
  for (const e of entries) {
    const question = cell(e.question);
    if (!question) continue;
    insertRow(lines, (e.section || 'Added while applying').trim(), `| ${question} | ${cell(e.answer)} |`);
    added.push(question);
  }
  writeFileSync(file, lines.join(eol) + eol);
  return { path: file, added };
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

/** Everything needed to fill in one job's application form, for the MCP tools. */
export async function applicationProfile(job) {
  const person = getPerson(job.person_id);
  const answers = readAnswers(person);
  const documents: Record<string, string> = jobDocumentPaths(job);
  const resume = documents.resume || person.resume_path;
  // A tailored resume leaves things out, and the standard answers don't repeat the resume.
  const standard = documents.resume && person.resume_path ? await documentText(path.resolve(person.resume_path)) : null;
  return {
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
