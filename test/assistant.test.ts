import path from "node:path";
import { expect, test } from "vitest";
import { decide, isSubmit, learnLabels, siteAllowed, stepLines, type PolicyContext } from "../src/main/assistant-policy.js";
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

test("steps are shown in Claude's own words where it gives them", () => {
  expect(stepLines("mcp__claude-in-chrome__browser_batch", { actions: [{ name: "form_input", input: { action_summary: "Sets State to TN" } }, { name: "navigate", input: { url: "https://a.com/x" } }] }))
    .toEqual(["Sets State to TN", "Opening a.com"]);
  expect(stepLines("mcp__jobtracker__finish_application", { job_id: 5, result: "needs_you" })).toEqual(["Recording job #5 as needs you"]);
});

function session() {
  const sent: any[] = [];
  const s = new AssistantSession(ctx(), (m) => sent.push(m), () => {});
  s.say("Go", { shown: "Work through my queue" });
  s.receive({ type: "system", subtype: "init", tools: ["mcp__claude-in-chrome__navigate"] });
  return { s, sent, last: () => sent.at(-1)?.response?.response };
}
const text = (t: string) => ({ type: "assistant", message: { content: [{ type: "text", text: t }] } });
const delta = (t: string) => ({ type: "stream_event", event: { type: "content_block_delta", delta: { type: "text_delta", text: t } } });

test("streamed text becomes one message, and the turn's end leaves it ready", () => {
  const { s } = session();
  for (const e of [delta("Hel"), delta("lo"), text("Hello."), { type: "result", subtype: "success" }]) s.receive(e);
  expect(s.state.items.map((i: any) => [i.kind, i.text])).toEqual([["user", "Work through my queue"], ["assistant", "Hello."]]);
  expect(s.state.status).toBe("idle");
});

test("a question waits for its answer, picked or typed", () => {
  const { s, sent, last } = session();
  const questions = [{ question: "Colour?", options: [{ label: "Blue" }] }];
  s.receive({ type: "control_request", request_id: "a", request: { subtype: "can_use_tool", tool_name: "AskUserQuestion", input: { questions } } });
  expect(s.state.pending).toMatchObject([{ id: "a:0", kind: "question" }]);
  expect(sent).toHaveLength(1);
  s.answer("a:0", "Blue");
  expect(last()).toEqual({ behavior: "allow", updatedInput: { questions, answers: { "Colour?": "Blue" } } });
  s.answer("a:0", "Red");
  expect(sent).toHaveLength(2);

  s.receive({ type: "control_request", request_id: "b", request: { subtype: "can_use_tool", tool_name: "AskUserQuestion", input: { questions } } });
  s.reply("Neither");
  expect(last()).toMatchObject({ behavior: "deny", message: expect.stringContaining("Neither") });
  expect(s.state.pending).toEqual([]);
});

test("questions asked together are answered one at a time, without holding Claude up", () => {
  const { s, sent, last } = session();
  const questions = [{ question: "#1 colour?", header: "#1" }, { question: "#2 size?", header: "#2" }, { question: "#3 why?", header: "#3" }];
  const ask = (id: string, qs: any[]) => s.receive({ type: "control_request", request_id: id, request: { subtype: "can_use_tool", tool_name: "AskUserQuestion", input: { questions: qs } } });
  ask("a", questions);
  s.answer("a:1", "Large");
  expect(last().updatedInput.answers).toEqual({ "#1 colour?": expect.stringContaining("Not answered yet"), "#2 size?": "Large", "#3 why?": expect.stringContaining("Not answered yet") });
  expect(s.state.pending.map((p) => p.id)).toEqual(["a:0", "a:2"]);

  s.answer("a:0", "Teal");
  expect(sent.at(-1)).toMatchObject({ type: "user", message: { content: 'My answer to your earlier question "#1 colour?": Teal' } });
  // What the person types now is a message, not an answer to the question left on screen.
  s.reply("Hello");
  expect(sent.at(-1)).toMatchObject({ type: "user", message: { content: "Hello" } });
  s.interrupt();
  expect(s.state.pending.map((p) => p.id)).toEqual(["a:2"]);
  ask("b", [questions[2]]);
  expect(s.state.pending.map((p) => p.id)).toEqual(["b:0"]);
  s.answer("b:0", "");
  expect(last().updatedInput.answers["#3 why?"]).toContain("skipped");
  expect(s.state.pending).toEqual([]);
});

test("a message typed while several questions are open leaves them all open", () => {
  const { s, sent } = session();
  s.receive({ type: "control_request", request_id: "a", request: { subtype: "can_use_tool", tool_name: "AskUserQuestion", input: { questions: [{ question: "A?" }, { question: "B?" }] } } });
  s.reply("Skip the first job");
  expect(sent.at(-2).response.response.behavior).toBe("allow");
  expect(sent.at(-1).message.content).toBe("Skip the first job");
  expect(s.state.pending.map((p) => p.id)).toEqual(["a:0", "a:1"]);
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
  for (const e of [delta("No ch"), text("No change"), { type: "result", subtype: "success" }]) s.receive(e);
  expect(s.state.items).toHaveLength(before);
  s.say("check", { check: true });
  s.receive({ type: "assistant", message: { content: [{ type: "tool_use", id: "t", name: "mcp__jobtracker__finish_application", input: { job_id: 5, result: "applied" } }] } });
  s.receive(text("#5 is in."));
  expect(s.state.items).toHaveLength(before + 2);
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
