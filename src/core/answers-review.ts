import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { cell, documentText, ensureAnswersFile, insertRow, readAnswers, today } from './application.js';
import { loadSkill } from './generate.js';
import { dataDir } from './paths.js';

// Reviewing a person's standard answers file: what Claude needs to judge it (the
// `standard-answers-review` skill), and changes to its question/answer rows. Changes name rows by
// their question and everything else in the file stays as it is, so nothing can go missing unseen.

const SKILL = 'standard-answers-review';

export interface AnswerChange {
  /** The questions of the rows to change, as the file has them. None: a new row. */
  replaces?: string[];
  /** The row that takes their place. With one row replaced, what is left out stays as it was. */
  question?: string;
  answer?: string;
  /** The heading to put it under; left out, it goes where the first replaced row was. */
  section?: string;
  /** Take the rows out, with nothing in their place. */
  remove?: boolean;
  reason?: string;
}

interface Row { line: number; section: string; question: string; answer: string; rest: string[] }
interface Planned { change: AnswerChange; before: Row[]; after: { question: string; answer: string; section: string } | null }

const key = (s: string) => s.replace(/\s+/g, ' ').trim().toLowerCase();
const isTable = (line = '') => line.trim().startsWith('|');
const isRule = (line = '') => isTable(line) && /^[|\s:-]+$/.test(line) && line.includes('-');

function rowsOf(lines: string[]): Row[] {
  const rows: Row[] = [];
  let section = '';
  lines.forEach((line, i) => {
    if (/^##\s/.test(line)) section = line.replace(/^##\s+/, '').trim();
    // The row above the |---| line is the table's header.
    if (!isTable(line) || isRule(line) || isRule(lines[i + 1])) return;
    const cells = line.trim().replace(/^\|/, '').replace(/(?<!\\)\|$/, '').split(/(?<!\\)\|/).map(c => c.replace(/\\\|/g, '|').trim());
    rows.push({ line: i, section, question: cells[0] ?? '', answer: cells[1] ?? '', rest: cells.slice(2) });
  });
  return rows;
}

/** Works out each change against the file, or throws saying what is wrong with it. */
function plan(lines: string[], changes: AnswerChange[]): Planned[] {
  if (!changes?.length) throw new Error('Give at least one change');
  const rows = rowsOf(lines);
  const taken = new Set<Row>();
  const planned = changes.map((change): Planned => {
    const before: Row[] = [];
    for (const q of change.replaces ?? []) {
      const found = rows.filter(r => key(r.question) === key(q) && !before.includes(r));
      if (!found.length) throw new Error(`The answers file has no question "${q}". Give it exactly as the file has it, once.`);
      for (const r of found) {
        if (taken.has(r)) throw new Error(`"${q}" is in more than one change. Put everything about it in one.`);
        taken.add(r);
      }
      before.push(...found);
    }
    if (change.remove) {
      if (!before.length) throw new Error('A change with remove needs the questions to remove in replaces');
      if (change.question !== undefined || change.answer !== undefined) throw new Error('A change with remove can\'t also have a question or answer');
      return { change, before, after: null };
    }
    const only = before.length === 1 ? before[0] : undefined;
    const question = change.question?.trim() || only?.question;
    const answer = change.answer?.trim() ?? only?.answer;
    if (!question || answer === undefined) throw new Error(`Give both the question and the answer ${before.length ? `that replace "${before.map(r => r.question).join('", "')}"` : 'to add'}, or remove: true`);
    before.sort((a, b) => a.line - b.line);
    return { change, before, after: { question, answer, section: change.section?.trim() || before[0]?.section || 'Added while applying' } };
  });
  const left = new Set(rows.filter(r => !taken.has(r)).map(r => key(r.question)));
  for (const { after } of planned) {
    if (!after) continue;
    if (left.has(key(after.question))) throw new Error(`The question "${after.question}" would be in the file twice. Add the row to replaces, or word it differently.`);
    left.add(key(after.question));
  }
  return planned;
}

function apply(lines: string[], planned: Planned[]): string[] {
  const swapped = new Map<number, string | null>();
  const moved: { section: string; row: string }[] = [];
  for (const { before, after } of planned) {
    for (const r of before) swapped.set(r.line, null);
    if (!after) continue;
    const row = `| ${[after.question, after.answer, ...(before[0]?.rest ?? [])].map(cell).join(' | ')} |`;
    if (before[0] && key(before[0].section) === key(after.section)) swapped.set(before[0].line, row);
    else moved.push({ section: after.section, row });
  }
  const out = lines.map((l, i) => (swapped.has(i) ? swapped.get(i)! : l)).filter(l => l !== null);
  for (const m of moved) insertRow(out, m.section, m.row);
  return out;
}

const splitFile = (raw: string) => raw.replace(/\s+$/, '').split(/\r?\n/);

/** The changes as the person sees them before agreeing: every row before and after, from the file itself. */
export function describeChanges(person, changes: AnswerChange[]): string {
  const { text } = readAnswers(person);
  return plan(splitFile(text), changes).map(({ change, before, after }, i) => {
    const kind = !after ? 'Remove' : !before.length ? 'Add' : before.length > 1 ? `Merge ${before.length} into 1` : 'Change';
    const show = (r: { question: string; answer: string }) => `${r.question}\n   ${r.answer || '(no answer)'}`;
    const under = after && (!before.length || before.some(r => key(r.section) !== key(after.section))) ? ` (under ${after.section})` : '';
    return [
      `${i + 1}. ${kind}${change.reason?.trim() ? `: ${change.reason.trim()}` : ''}`,
      ...before.map(r => `− ${show(r)}`),
      after && `+ ${show(after)}${under}`,
    ].filter(Boolean).join('\n');
  }).join('\n\n');
}

/** Makes the changes, all or none, keeping a copy of the file as it was in the data folder's backups. */
export function changeAnswers(person, changes: AnswerChange[]) {
  const { path: file } = ensureAnswersFile(person);
  const raw = readFileSync(file, 'utf8');
  const eol = raw.includes('\r\n') ? '\r\n' : '\n';
  const lines = splitFile(raw);
  const after = apply(lines, plan(lines, changes));
  const backup = path.join(dataDir(), 'backups', `answers-${person.id}-${new Date().toISOString().replace(/[:.]/g, '-')}.md`);
  mkdirSync(path.dirname(backup), { recursive: true });
  writeFileSync(backup, raw);
  writeFileSync(file, after.join(eol) + eol);
  return { path: file, backup, changes: changes.length, answers_before: rowsOf(lines).length, answers_now: rowsOf(after).length };
}

/** Everything needed to review the answers, for the MCP tool. */
export async function answersForReview(person) {
  const answers = readAnswers(person);
  const skill = await loadSkill(SKILL);
  const resume = person.resume_path ? path.resolve(person.resume_path) : null;
  return {
    today: today(),
    person: person.name,
    instructions: skill.instructions,
    answers_path: answers.path,
    answers: answers.text,
    resume_path: resume,
    // null: there is none, or it can't be read, so nothing can be called a repeat of it.
    resume_text: resume ? await documentText(resume) : null,
  };
}
