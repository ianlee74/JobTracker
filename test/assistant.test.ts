import path from "node:path";
import { expect, test } from "vitest";
import { decide, isSubmit, learnLabels, outcomeLine, siteAllowed, type PolicyContext } from "../src/main/assistant-policy.js";
import { AssistantSession } from "../src/main/assistant-session.js";
import { questionAnswer } from "../src/renderer/bulk.js";

// The built-in assistant: what it may do by itself (main/assistant-policy.ts) and how the
// conversation with Claude Code is kept (main/assistant-session.ts).
const docs = path.resolve("/docs/Ann");
const ctx = (): PolicyContext => ({ sites: new Set(["boards.greenhouse.io"]), files: [docs], labels: new Map() });
const chrome = (name: string, input: any, host = "boards.greenhouse.io") => ({
  tool_name: `mcp__claude-in-chrome__${name}`,
  input,
  permission_suggestions: [{ type: "addRules", rules: [{ toolName: "ClaudeInChromeDomain", ruleContent: host }] }],
});
const act = (request: any, c = ctx()) => decide(request, c).act;

test("filling in a queued job's form needs no asking; another site does", () => {
  expect(act(chrome("form_input", { ref: "ref_1", value: "Ann" }))).toBe("allow");
  expect(act(chrome("navigate", { url: "https://job-boards.greenhouse.io/acme" }, "job-boards.greenhouse.io"))).toBe("allow");
  expect(decide(chrome("navigate", { url: "https://evil.example/x" }, "boards.greenhouse.io"), ctx())).toMatchObject({ act: "ask", sites: ["evil.example"] });
  expect(act(chrome("read_page", {}, "evil.example"))).toBe("ask");
  expect(act(chrome("browser_batch", { actions: [{ name: "find", input: {} }, { name: "navigate", input: { url: "evil.example" } }] }))).toBe("ask");
  expect(siteAllowed("b.co.uk", new Set(["a.co.uk"]))).toBe(false);
});

test("pressing Submit always asks, by the click's description or the button's own name", () => {
  const c = ctx();
  learnLabels('textbox "Full name" [ref_1]\n button "Submit application" type="submit" [ref_9]', 7, c.labels);
  const click = (input: any) => chrome("computer", { action: "left_click", tabId: 7, ...input });
  expect(act(click({ ref: "ref_1", action_summary: "Focuses Full name" }), c)).toBe("allow");
  expect(act(click({ ref: "ref_9", action_summary: "Clicks the button" }), c)).toBe("ask");
  expect(act(click({ coordinate: [1, 2], action_summary: "Submits the form" }), c)).toBe("ask");
  expect(act(chrome("browser_batch", { actions: [{ name: "computer", input: { action: "left_click", tabId: 7, ref: "ref_9" } }] }), c)).toBe("ask");
  expect(isSubmit("Checks the form without submitting")).toBe(false);
});

test("files outside the person's documents, page scripts and other tools ask; passwords are refused", () => {
  expect(act(chrome("file_upload", { paths: [path.join(docs, "1", "resume.docx")] }))).toBe("allow");
  expect(act(chrome("file_upload", { paths: [path.join(docs, "..", "secret.txt")] }))).toBe("ask");
  expect(act(chrome("file_upload", {}))).toBe("ask");
  expect(act(chrome("javascript_tool", { text: "1" }))).toBe("ask");
  expect(act(chrome("brand_new_tool", {}))).toBe("ask");
  expect(act({ tool_name: "Bash", input: { command: "dir" } })).toBe("ask");
  expect(act({ tool_name: "mcp__jobtracker__delete_job", input: { job_id: 1 } })).toBe("ask");
  expect(act({ tool_name: "mcp__jobtracker__list_jobs", input: {} })).toBe("allow");
  expect(act(chrome("form_input", { value: "x", action_summary: "Fills in the password" }))).toBe("deny");
});

test("a recorded result is told only when it holds something the person should know", () => {
  expect(outcomeLine({ job_id: 5, result: "ready" })).toBe("");
  expect(outcomeLine({ job_id: 5, result: "needs_you", note: "Sign in" })).toBe("");
  expect(outcomeLine({ job_id: 5, result: "ready", note: "I chose Remote." })).toBe("**#5 is ready to submit.** I chose Remote.");
  expect(outcomeLine({ job_id: 5, result: "closed", note: "Page gone." })).toBe("**#5 is no longer available.** Page gone.");
});

function session() {
  const sent: any[] = [];
  const s = new AssistantSession(ctx(), (m) => sent.push(m), () => {});
  s.say("Go", { shown: "Work through my queue" });
  s.receive({ type: "system", subtype: "init", tools: ["mcp__claude-in-chrome__navigate"] });
  return { s, sent, last: () => sent.at(-1)?.response?.response };
}
const text = (t: string) => ({ type: "assistant", message: { content: [{ type: "text", text: t }] } });
const use = (id: string, name: string, input: any = {}) => ({ type: "assistant", message: { content: [{ type: "tool_use", id, name, input }] } });
const finish = (id: string, input: any) => use(id, "mcp__jobtracker__finish_application", input);
const result = (id: string, is_error = false) => ({ type: "user", message: { content: [{ type: "tool_result", tool_use_id: id, is_error, content: "x" }] } });
const end = { type: "result", subtype: "success" };
const said = (s: AssistantSession) => s.state.items.filter((i) => i.kind === "assistant").map((i) => i.text);

test("the panel leaves out actions and what is said between them, and keeps decisions and last words", () => {
  const { s } = session();
  for (const e of [text("Looking for the form."), use("1", "mcp__claude-in-chrome__read_page"), result("1"), text("Recording it."),
    finish("2", { job_id: 5, result: "ready", note: "I chose Remote." })]) s.receive(e);
  expect(said(s)).toEqual([]);
  for (const e of [result("2"), finish("3", { job_id: 6, result: "applied" }), result("3", true), text("Check the salary on #5."), end]) s.receive(e);
  expect(said(s)).toEqual(["**#5 is ready to submit.** I chose Remote.", "Check the salary on #5."]);
  expect(s.state.status).toBe("idle");
  s.say("more");
  for (const e of [text("Done."), end]) s.receive(e);
  expect(said(s)).toHaveLength(2);
});

test("a reply to what the person typed is shown, even when Claude goes on working", () => {
  const { s } = session();
  s.reply("What salary did you put?");
  for (const e of [end, text("120,000."), use("1", "mcp__claude-in-chrome__read_page"), end, text("Narration"), use("2", "mcp__claude-in-chrome__read_page"), end]) s.receive(e);
  expect(said(s)).toEqual(["120,000."]);
});

const ask = (id: string, questions: any[]) => ({ type: "control_request", request_id: id, request: { subtype: "can_use_tool", tool_name: "AskUserQuestion", input: { questions } } });
const sentText = (m: any) => m?.message?.content;

test("questions stay on screen while Claude goes on, and each answer reaches it as a message", () => {
  const { s, sent, last } = session();
  const questions = [{ question: "#1 colour?", header: "#1" }, { question: "#2 size?", header: "#2" }, { question: "#12 why?", header: "#12" }];
  s.receive(ask("a", questions));
  expect(last()).toMatchObject({ behavior: "allow", updatedInput: { questions, answers: { "#1 colour?": expect.stringContaining("will come as a message") } } });
  s.answer("a:1", "Large");
  expect(sentText(sent.at(-1))).toBe('My answer to your question "#2 size?": Large');
  s.answer("a:1", "Small");
  expect(sentText(sent.at(-1))).toContain("Large");
  s.reply("Hello");
  expect(sentText(sent.at(-1))).toBe("Hello");
  s.interrupt();
  expect(s.state.pending.map((p) => p.id)).toEqual(["a:0", "a:2"]);
  // Asked again: replaced. Its job finished: gone, and #12 is not #1.
  s.receive(ask("b", [questions[0]]));
  expect(s.state.pending.map((p) => p.id)).toEqual(["a:2", "b:0"]);
  for (const e of [finish("f", { job_id: 1, result: "ready" }), result("f")]) s.receive(e);
  expect(s.state.pending.map((p) => p.id)).toEqual(["a:2"]);
  s.answer("a:2", "");
  expect(sentText(sent.at(-1))).toContain("skipped");
  expect(s.state.pending).toEqual([]);
});

test("a job left as needing the person without a question makes Claude ask, once", () => {
  const { s, sent } = session();
  s.receive(ask("a", [{ question: "#5 colour?", header: "#5" }]));
  for (const e of [finish("1", { job_id: 5, result: "needs_you", note: "Colour" }), result("1"), end]) s.receive(e);
  expect(sent).toHaveLength(2);
  expect(s.state.status).toBe("idle");
  s.say("go on");
  for (const e of [finish("2", { job_id: 6, result: "needs_you", note: "Size" }), result("2"), end]) s.receive(e);
  expect(sentText(sent.at(-1))).toMatch(/#6 as needs_you without asking/);
  expect(s.state.status).toBe("working");
  s.receive(end);
  expect(s.state.status).toBe("idle");
  expect(sent).toHaveLength(4);
});

test("an allowed site is not asked about again, and a cancelled request goes away", () => {
  const { s, last } = session();
  const ask = (id: string) => s.receive({ type: "control_request", request_id: id, request: { subtype: "can_use_tool", ...chrome("read_page", {}, "careers.acme.com") } });
  ask("a");
  expect(s.state.pending).toHaveLength(1);
  s.approve("a", true);
  expect(last().behavior).toBe("allow");
  ask("b");
  expect(s.state.pending).toEqual([]);
  s.receive({ type: "control_request", request_id: "c", request: { subtype: "can_use_tool", tool_name: "Bash", input: {} } });
  s.receive({ type: "control_cancel_request", request_id: "c" });
  expect(s.state.pending).toEqual([]);
});

test("Stop answers what was waiting and keeps the conversation", () => {
  const { s, sent } = session();
  s.receive({ type: "control_request", request_id: "a", request: { subtype: "can_use_tool", tool_name: "Bash", input: {} } });
  s.interrupt();
  expect(sent.at(-2).response.response.behavior).toBe("deny");
  expect(sent.at(-1).request.subtype).toBe("interrupt");
  s.receive({ type: "result", subtype: "error_during_execution", is_error: true });
  expect(s.state.items.some((i) => i.kind === "error")).toBe(false);
  expect(s.state.status).toBe("idle");
});

test("a check that finds nothing leaves no trace; one that finds something does", () => {
  const { s } = session();
  s.receive({ type: "result", subtype: "success" });
  const before = s.state.items.length;
  s.say("check", { check: true });
  for (const e of [text("Looking."), use("r", "mcp__claude-in-chrome__read_page"), text("No change"), end]) s.receive(e);
  expect(s.state.items).toHaveLength(before);
  s.say("check", { check: true });
  for (const e of [finish("t", { job_id: 5, result: "applied" }), result("t"), text("Done"), end]) s.receive(e);
  expect(s.state.items).toHaveLength(before + 1);
});

test("Claude stopping by itself says why and drops what was waiting", () => {
  const { s } = session();
  s.receive({ type: "control_request", request_id: "a", request: { subtype: "can_use_tool", tool_name: "Bash", input: {} } });
  s.ended("exit 1");
  expect(s.state).toMatchObject({ status: "stopped", pending: [] });
  expect(s.state.items.at(-1)).toMatchObject({ kind: "error", text: "exit 1" });
});

test("an answer combines choices with the person's own words", () => {
  expect(questionAnswer([], " ")).toBe("");
  expect(questionAnswer(["y", "z"], " mine ")).toBe("y, z, mine");
});
