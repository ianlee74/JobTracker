import path from "node:path";
import { expect, test } from "vitest";
import { MAX_QUESTIONS, interviewInstruction, parseTurn, type InterviewSoFar, type InterviewTurn } from "../src/core/answer-interview.js";
import { loadSkill } from "../src/core/generate.js";
import { AssistantSession, type SavedSession } from "../src/main/assistant-session.js";
import { canInterview, lengthText } from "../src/renderer/bulk.js";

// The interview about one written question: what Claude is told and how its reply is read
// (core/answer-interview.ts), and the conversation kept with the question (main/assistant-session.ts).
const question = { header: "#5", question: "#5 Acme: Walk us through one project you owned.", options: [{ label: "Draft: the billing move", description: "I moved billing." }] };
const ask = (id: string, q: any = question) => ({ type: "control_request", request_id: id, request: { subtype: "can_use_tool", tool_name: "AskUserQuestion", input: { questions: [q] } } });
const finish = (id: string, input: any) => [
  { type: "assistant", message: { content: [{ type: "tool_use", id, name: "mcp__jobtracker__finish_application", input }] } },
  { type: "user", message: { content: [{ type: "tool_result", tool_use_id: id, content: "x" }] } },
];

function session(saved: SavedSession | null = null) {
  const sent: any[] = [];
  const asked: { jobId: number; so: InterviewSoFar }[] = [];
  let settle: { resolve: (t: InterviewTurn) => void; reject: (e: Error) => void };
  const s = new AssistantSession(
    { sites: new Set(), files: [path.resolve("/docs")], labels: new Map(), salaryOk: new Set() }, (m) => sent.push(m), () => {}, undefined, saved,
    (jobId, _q, so) => {
      asked.push({ jobId, so: structuredClone(so) });
      return new Promise((resolve, reject) => (settle = { resolve, reject }));
    },
  );
  if (!saved) s.receive(ask("a"));
  const tick = () => new Promise((r) => setTimeout(r));
  return {
    s, sent, asked, iv: () => s.state.pending[0]?.interview,
    says: (t: InterviewTurn) => (settle.resolve(t), tick()),
    fails: (m: string) => (settle.reject(new Error(m)), tick()),
  };
}

test("an interview ends in a draft the person edits, and that very text goes to Claude", async () => {
  const { s, sent, asked, iv, says } = session();
  const before = sent.length;
  s.interview("a:0");
  expect(iv()).toMatchObject({ busy: true, turns: [] });
  s.interview("a:0", { text: "too soon" });
  await says({ ask: "What happened?" });
  s.interview("a:0"); // opened again: nothing new is asked
  expect(asked).toHaveLength(1);
  s.interview("a:0", { text: " We moved billing. " });
  expect(asked[1]).toEqual({ jobId: 5, so: { turns: [{ who: "claude", text: "What happened?" }, { who: "person", text: "We moved billing." }], draft: undefined, write: false } });
  await says({ draft: "First", note: "Add a number" });
  expect(iv()).toMatchObject({ busy: false, draft: { version: 1, text: "First", note: "Add a number" } });
  s.interview("a:0", { text: "Shorter", draft: { text: "First, edited", version: 1 } });
  expect(asked[2]!.so.draft).toBe("First, edited");
  await says({ draft: "Second", note: "" });
  s.saveInterview("a:0", undefined, { text: "late edit of the old draft", version: 1 });
  expect(iv()!.draft).toEqual({ version: 2, text: "Second", note: "" });
  // Claude in Chrome heard nothing of all this until the person approved the text.
  expect(sent).toHaveLength(before);
  s.answer("a:0", "Second,\n\nedited", true);
  expect(sent.at(-1).message.content).toMatch(/exactly as it is[\s\S]*\n---\nSecond,\n\nedited\n---$/);
  expect(s.state.pending).toEqual([]);
});

test("a failed turn keeps what was said and can be repeated", async () => {
  const { s, asked, iv, says, fails } = session();
  s.interview("a:0");
  await says({ ask: "What happened?" });
  s.interview("a:0", { text: "My story", write: true });
  await fails("usage limit");
  expect(iv()).toMatchObject({ busy: false, error: "usage limit", turns: [{}, { text: "My story" }] });
  s.interview("a:0");
  expect(asked[2]!.so).toEqual(asked[1]!.so);
  expect(asked[2]!.so.write).toBe(true);
  await says({ draft: "Done", note: "" });
  expect(iv()).toMatchObject({ error: "", write: false, draft: { text: "Done" } });
});

test("the interview outlives a repeated question and a form recorded as ready", async () => {
  const { s, sent, iv, says } = session();
  s.interview("a:0");
  await says({ ask: "What happened?" });
  s.saveInterview("a:0", "Half a sto");
  s.receive(ask("b"));
  expect(s.state.pending).toMatchObject([{ id: "a:0", interview: { typed: "Half a sto" } }]);
  for (const e of finish("f", { job_id: 5, result: "ready" })) s.receive(e);
  expect(iv()).toBeDefined();
  s.answer("a:0", "My answer", true);
  expect(sent.at(-1).message.content).toContain("I have not submitted #5");
});

test("what the person told is left in the log when the question goes away", async () => {
  const notes = (s: AssistantSession) => s.state.items.filter((i) => i.kind === "note").map((i) => i.text);
  const a = session();
  a.s.interview("a:0");
  await a.says({ ask: "What happened?" });
  a.s.interview("a:0", { text: "My story" });
  for (const e of finish("n", { job_id: 5, result: "needs_you", note: "x" })) a.s.receive(e);
  expect(notes(a.s)).toEqual([]);
  for (const e of finish("c", { job_id: 5, result: "closed", note: "Gone" })) a.s.receive(e);
  await a.says({ draft: "Too late", note: "" });
  expect(notes(a.s)).toEqual([expect.stringMatching(/You had said:\n\nMy story$/)]);
  expect(a.s.state.pending).toEqual([]);

  const b = session();
  b.s.interview("a:0", { write: true });
  await b.says({ draft: "My draft", note: "" });
  b.s.ended("", true);
  expect(notes(b.s)).toEqual([expect.stringMatching(/The draft was:\n\nMy draft$/)]);
});

test("a restart keeps the interview, and a reply that was on its way can be asked for again", async () => {
  const { s, says } = session();
  s.receive({ type: "system", subtype: "init", session_id: "s-1", tools: ["mcp__claude-in-chrome__navigate"] });
  s.interview("a:0");
  await says({ ask: "What happened?" });
  s.interview("a:0", { text: "My story" });
  s.ended();
  const next = session(s.saved());
  await says({ ask: "Late reply to the old conversation" });
  expect(next.iv()).toMatchObject({ busy: false, error: expect.stringContaining("stopped"), turns: [{}, { text: "My story" }] });
  // While paused: the interview goes on without starting Claude in Chrome.
  next.s.ended();
  next.s.interview("a:0");
  await next.says({ draft: "My draft", note: "" });
  expect(next.iv()).toMatchObject({ error: "", draft: { text: "My draft" } });
  expect(next.sent).toEqual([]);
  expect(next.s.state.status).toBe("stopped");
});

test("Claude's reply is a question or a draft; a draft must come when one is due", () => {
  const so: InterviewSoFar = { turns: [] };
  expect(parseTurn("<ask>Why us?</ask>", so)).toEqual({ ask: "Why us?" });
  expect(parseTurn("Sure.\n<draft>I \"like\"\n\nit.</draft>\n<note>Add a date.</note>", so)).toEqual({ draft: 'I "like"\n\nit.', note: "Add a date." });
  expect(parseTurn("Why us?", so)).toEqual({ ask: "Why us?" });
  expect(() => parseTurn("<ask></ask>", so)).toThrow(/didn't write/);
  expect(() => parseTurn("<ask>More?</ask>", { turns: [], write: true })).toThrow(/didn't write/);
  const many: InterviewSoFar = { turns: Array.from({ length: MAX_QUESTIONS }, () => ({ who: "claude", text: "Q" })) };
  expect(() => parseTurn("<ask>More?</ask>", many)).toThrow(/didn't write/);
  expect(interviewInstruction(question, many)).toContain("Write the answer now");
  const later = interviewInstruction(question, { turns: [{ who: "person", text: "Make it shorter" }], draft: "Edited draft" });
  for (const part of [question.question, "I moved billing.", 'Make only this change to the draft: "Make it shorter"', "Edited draft"]) expect(later).toContain(part);
});

test("the interview's skill is there, and is offered only where a written answer could be", async () => {
  expect((await loadSkill("application-answer-interview")).instructions).toContain("# Interview for one application answer");
  expect(canInterview({ question })).toBe(true);
  expect(canInterview({ question, salary: { min: 1, max: 2 } })).toBe(false);
  expect(canInterview({ question: { ...question, multiSelect: true } })).toBe(false);
  expect(canInterview({ question: { question: "#5 Sign in", options: [{ label: "Done, carry on" }] } })).toBe(false);
  expect(lengthText(" Two words ")).toBe("9 characters · 2 words");
});
