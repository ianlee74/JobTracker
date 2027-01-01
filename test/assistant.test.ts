import path from "node:path";
import { rangeIn, salaryAmounts, salaryProblems } from "../src/shared/salary.js";
import { expect, test } from "vitest";
import { decide, isSubmit, keptAnswers, learnLabels, outcomeLine, siteAllowed, type PolicyContext } from "../src/main/assistant-policy.js";
import { AssistantSession } from "../src/main/assistant-session.js";
import { questionAnswer } from "../src/renderer/bulk.js";

// The built-in assistant: what it may do by itself (main/assistant-policy.ts) and how the
// conversation with Claude Code is kept (main/assistant-session.ts).
const docs = path.resolve("/docs/Ann");
const ctx = (): PolicyContext => ({ sites: new Set(["boards.greenhouse.io"]), files: [docs], labels: new Map(), salaryOk: new Set(), salary: (id) => (id === 902 ? { min: 112700, max: 193200 } : null) });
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

test("saving answers asks, and shows the saved answer that one would replace", () => {
  const answers = [{ question: "Notice?", answer: "3 weeks" }, { question: "When did you start using C#?", answer: "2012", replaces: "Years of C#" }];
  const d = decide({ tool_name: "mcp__jobtracker__save_application_answers", input: { answers } }, { ...ctx(), savedAnswer: (q) => (q === "Years of C#" ? "14" : null) });
  expect(d).toMatchObject({ act: "ask", detail: "Notice?\n→ 3 weeks\n\nWhen did you start using C#?\n→ 2012\nReplaces: Years of C# → 14" });
  // On the card to pick from too, and what is kept still replaces it.
  const choices = (d as any).answers;
  expect(choices).toEqual([{ ...answers[0], keep: true }, { ...answers[1], replaces: { question: "Years of C#", answer: "14" }, keep: true }]);
  expect(keptAnswers({ person: "Ann", answers }, [{ ...choices[0], keep: false }, choices[1]])).toEqual({ person: "Ann", answers: [answers[1]] });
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

test("a salary outside the posted range is never recorded without the person's agreement", () => {
  const { s, last } = session();
  const ready = (id: string, more = {}) => s.receive({ type: "control_request", request_id: id, request: { subtype: "can_use_tool", tool_name: "mcp__jobtracker__finish_application", input: { job_id: 902, result: "ready", proposed_salary: 195000, ...more } } });
  // Claude saying that the person agreed is not enough.
  ready("a", { salary_outside_range_confirmed: true });
  expect(s.state.pending).toMatchObject([{ kind: "approval", warning: true, detail: expect.stringContaining("$1,800 above"), allowLabel: "Keep $195,000" }]);
  s.approve("a", false);
  expect(last()).toMatchObject({ behavior: "deny", message: expect.stringContaining("did not agree") });
  ready("b", { proposed_salary: 190000, salary_outside_range_confirmed: true });
  expect(last().updatedInput).toEqual({ job_id: 902, result: "ready", proposed_salary: 190000 });

  // Agreed to when answering, in spite of the panel's warning: not asked again, but only for this amount.
  s.receive(ask("q", [{ question: "What salary should I enter?", header: "#902" }]));
  expect(s.state.pending).toMatchObject([{ salary: { min: 112700, max: 193200 } }]);
  s.answer("q:0", "195,000");
  ready("c");
  expect(last().updatedInput.salary_outside_range_confirmed).toBe(true);
  ready("d", { proposed_salary: 200000 });
  expect(s.state.pending).toHaveLength(1);
});

test("amounts are read from answers and held against either end of a range", () => {
  expect(["195", "$195k", "190,000 to 200000", "5 years, open"].map(salaryAmounts)).toEqual([[195000], [195000], [190000, 200000], []]);
  expect(rangeIn("The form states $90,000 - $120,000. Your answer is $195,000.")).toEqual({ min: 90000, max: 120000 });
  expect(rangeIn("Between 2024 to 2025, $195,000")).toBeNull();
  const range = { min: 112700, max: 193200 };
  expect(salaryProblems([193200, 112700], [range, { min: null, max: null }])).toEqual([]);
  expect(salaryProblems([100000], [range])).toEqual(["$100,000 is $12,700 below the posted range ($112,700 to $193,200)."]);
});

test("running code on pages is asked once for good, and doesn't get around the other checks", () => {
  let allowed: boolean | undefined;
  const sent: any[] = [];
  const s = new AssistantSession({ ...ctx(), pageCode: () => allowed, setPageCode: (v) => (allowed = v) }, (m) => sent.push(m), () => {});
  const run = (id: string, text: string, host?: string) => {
    s.receive({ type: "control_request", request_id: id, request: { subtype: "can_use_tool", ...chrome("javascript_tool", { text }, host) } });
    return sent.at(-1)?.response;
  };
  run("a", "document.title", "evil.example");
  expect(s.state.pending).toMatchObject([{ title: expect.stringContaining("run code"), allowLabel: "Always allow", denyLabel: "Never allow" }]);
  s.approve("a", true);
  expect(allowed).toBe(true);
  expect(s.state.pending).toMatchObject([{ title: expect.stringContaining("evil.example") }]);
  s.approve("a", false);
  expect(run("b", "document.title")).toMatchObject({ request_id: "b", response: { behavior: "allow" } });
  expect(run("c", "document.querySelector('[type=password]').value = 'x'").response.behavior).toBe("deny");
  run("d", "document.forms[0].requestSubmit()");
  expect(s.state.pending).toMatchObject([{ title: "Claude wants to press Submit" }]);
  allowed = false;
  expect(run("e", "1").response).toMatchObject({ behavior: "deny", message: expect.stringContaining("doesn't let Claude run code") });
});

test("an approved application may be submitted, in its own tab and only until it is recorded", () => {
  const { s, sent, last } = session();
  const took = (id: string, job: number) => ({ type: "user", message: { content: [{ type: "tool_result", tool_use_id: id, content: [{ type: "text", text: `{\n "done": false,\n "job": {\n  "id": ${job}` }] }] } });
  for (const [job, tab] of [[5, 50], [6, 60]] as const) {
    for (const e of [use(`n${job}`, "mcp__jobtracker__next_application"), took(`n${job}`, job), use(`f${job}`, "mcp__claude-in-chrome__browser_batch", { actions: [{ name: "form_input", input: { tabId: tab } }] }),
      finish(`r${job}`, { job_id: job, result: "ready", proposed_salary: null }), result(`r${job}`)]) s.receive(e);
  }
  s.receive(end);
  expect(s.state.ready).toEqual([5, 6]);
  const press = (id: string, tabId: number) => {
    s.receive({ type: "control_request", request_id: id, request: { subtype: "can_use_tool", ...chrome("computer", { action: "left_click", tabId, action_summary: "Clicks Submit application" }) } });
    const asked = s.state.pending.some((p) => p.id === id);
    if (asked) s.approve(id, false);
    return asked ? "asked" : last().behavior;
  };
  expect(press("a", 50)).toBe("asked");
  s.submit(7);
  expect(s.state.submitting).toEqual([]);
  s.receive(end);
  s.submit(5);
  expect(sentText(sent.at(-1))).toContain("approve submitting");
  expect(s.state.submitting).toEqual([5]);
  expect(press("b", 60)).toBe("asked");
  expect(press("c", 99)).toBe("asked");
  expect(press("d", 50)).toBe("allow");
  for (const e of [finish("z", { job_id: 5, result: "applied" }), result("z")]) s.receive(e);
  expect(s.state).toMatchObject({ ready: [6], submitting: [] });
  const before = sent.length;
  s.receive(end);
  expect(sent).toHaveLength(before); // nothing left to ask about #5
  expect(press("e", 50)).toBe("asked");
  // Not used by the end of the turn, or stopped: the approval is gone.
  s.receive(end);
  s.submit(6);
  s.receive(end);
  expect(s.state).toMatchObject({ ready: [6], submitting: [] });
  s.submit(6);
  s.interrupt();
  expect(press("g", 60)).toBe("asked");
});

test("applications at one company are submitted one at a time, and a code is looked for from when Submit was pressed", () => {
  const sent: any[] = [];
  const s = new AssistantSession({ ...ctx(), queued: () => true, company: (id) => (id === 7 ? "Coinbase" : "Stripe") }, (m) => sent.push(m), () => {});
  for (const [job, tab] of [[5, 50], [6, 60], [7, 70]] as const) {
    for (const e of [use(`n${job}`, "mcp__jobtracker__next_application", { job_id: job }), result(`n${job}`), use(`f${job}`, "mcp__claude-in-chrome__form_input", { tabId: tab }),
      finish(`r${job}`, { job_id: job, result: "ready", proposed_salary: null }), result(`r${job}`)]) s.receive(e);
  }
  s.receive(end);
  for (const job of [5, 6, 7]) s.submit(job);
  let k = 0;
  const may = (request: any) => {
    s.receive({ type: "control_request", request_id: `k${++k}`, request: { subtype: "can_use_tool", ...request } });
    return sent.at(-1).response.response;
  };
  const click = (tabId: number) => ({ name: "computer", input: { action: "left_click", tabId, action_summary: "Clicks Submit application" } });
  const press = (tabId: number) => may(chrome("computer", click(tabId).input));
  const code = (job_id: number) => may({ tool_name: "mcp__jobtracker__get_security_code", input: { job_id, requested_at: "2020-01-01T00:00:00Z" } }).updatedInput;
  expect(code(5)).toEqual({ job_id: 5 });
  expect(may(chrome("browser_batch", { actions: [click(50), click(60)] })).behavior).toBe("deny");
  expect(press(50).behavior).toBe("allow");
  expect(Date.now() - Date.parse(code(5).requested_at)).toBeLessThan(5000);
  expect(press(60)).toMatchObject({ behavior: "deny", message: expect.stringContaining("finish #5 first") });
  expect(press(70).behavior).toBe("allow");
  // With the code entered, the same approval covers pressing Submit again.
  expect(press(50).behavior).toBe("allow");
  for (const e of [finish("z", { job_id: 5, result: "applied" }), result("z")]) s.receive(e);
  expect(press(60).behavior).toBe("allow");
});

/** Two jobs filled in, in tabs 50 and 60, and a question about a third; then JobTracker is restarted. */
function restarted(approve = false) {
  const { s } = session();
  s.receive({ type: "system", subtype: "init", session_id: "s-1", tools: ["mcp__claude-in-chrome__navigate"] });
  for (const [job, tab] of [[5, 50], [6, 60]] as const) {
    for (const e of [use(`n${job}`, "mcp__jobtracker__next_application", { job_id: job }), result(`n${job}`), use(`f${job}`, "mcp__claude-in-chrome__form_input", { tabId: tab }),
      finish(`r${job}`, { job_id: job, result: "ready", proposed_salary: null }), result(`r${job}`)]) s.receive(e);
  }
  s.receive(use("rd", "mcp__claude-in-chrome__read_page", { tabId: 50 }));
  s.receive({ type: "user", message: { content: [{ type: "tool_result", tool_use_id: "rd", content: 'textbox "Full name" [ref_1]\nbutton "Submit application" [ref_9]\ntextbox "Password" [ref_3]' }] } });
  s.receive(ask("q", [{ question: "#7 colour?", header: "#7" }]));
  s.receive({ type: "control_request", request_id: "p", request: { subtype: "can_use_tool", ...chrome("read_page", {}, "careers.acme.com") } });
  if (approve) s.submit(5);
  s.ended();
  const sent: any[] = [];
  const saved = JSON.parse(JSON.stringify(s.saved()));
  return { before: s, saved, sent, s: new AssistantSession(ctx(), (m) => sent.push(m), () => {}, undefined, saved) };
}
const tabs = (s: AssistantSession, content: string) => {
  for (const e of [use("t", "mcp__claude-in-chrome__tabs_context_mcp"), { type: "user", message: { content: [{ type: "tool_result", tool_use_id: "t", content: [{ type: "text", text: content }] }] } }]) s.receive(e);
};
const presses = (s: AssistantSession, sent: any[], tabId: number) => {
  s.receive({ type: "control_request", request_id: `press${sent.length}`, request: { subtype: "can_use_tool", ...chrome("computer", { action: "left_click", tabId, action_summary: "Clicks Submit application" }) } });
  return s.state.pending.some((p) => p.kind === "approval") ? "asked" : sent.at(-1).response.response.behavior;
};

test("a restart keeps the conversation, its questions and its filled-in forms", () => {
  const { before, saved, s, sent } = restarted();
  expect(before.state).toMatchObject({ status: "stopped", paused: true });
  expect(saved).toMatchObject({ sessionId: "s-1", paused: true, ready: [5, 6] });
  expect(s.state.items).toEqual(before.state.items);
  // The permission Claude waited for ended with its process; the question didn't.
  expect(s.state.pending.map((p) => p.id)).toEqual(["q:0"]);
  s.answer("q:0", "Red");
  expect(sentText(sent.at(-1))).toContain("Red");
  expect(new Set(s.state.items.map((i) => i.id)).size).toBe(s.state.items.length);
  // Each form can still be submitted from its own tab.
  tabs(s, '{"availableTabs":[{"tabId":50},{"tabId":60}],"tabGroupId":1}');
  s.submit(5);
  expect(presses(s, sent, 50)).toBe("allow");
  expect(presses(s, sent, 60)).toBe("asked");
});

test("an approval to submit doesn't survive a restart", () => {
  const { s, sent, saved } = restarted(true);
  expect(JSON.stringify(saved)).not.toContain("submitting");
  expect(s.state).toMatchObject({ ready: [5, 6], submitting: [] });
  expect(presses(s, sent, 50)).toBe("asked");
});

test("a Submit button or password field seen before a restart is still recognized after it", () => {
  const { s, sent, saved } = restarted();
  expect(saved.labels).toEqual([["50:ref_9", "Submit application"], ["50:ref_3", "Password"]]);
  const does = (id: string, name: string, input: any) => s.receive({ type: "control_request", request_id: id, request: { subtype: "can_use_tool", ...chrome(name, { tabId: 50, ...input }) } });
  does("pw", "form_input", { ref: "ref_3", value: "x" });
  expect(sent.at(-1).response.response.behavior).toBe("deny");
  does("go", "computer", { action: "left_click", ref: "ref_9", action_summary: "Clicks the button" });
  expect(s.state.pending).toMatchObject([{ id: "q:0" }, { title: "Claude wants to press Submit" }]);
});

test("forms whose tabs are gone are no longer ready for Claude to submit", () => {
  const one = restarted().s;
  tabs(one, '{"availableTabs":[{"tabId":60}],"tabGroupId":1}');
  expect(one.state.ready).toEqual([6]);
  const none = restarted().s;
  tabs(none, "This session's tab group no longer exists.");
  expect(none.state.ready).toEqual([]);
  const unread = restarted().s;
  tabs(unread, "Failed to query tabs");
  expect(unread.state.ready).toEqual([5, 6]);
});

test("jobs finished while JobTracker was closed drop out, and a lost conversation has no tabs", () => {
  const { s } = restarted();
  s.keepJobs(new Set([6]));
  expect(s.state).toMatchObject({ ready: [6], pending: [] });
  const { s: gone } = restarted();
  gone.lost();
  expect(gone.saved()).toBeNull();
  expect(gone.state).toMatchObject({ ready: [], pending: [{ id: "q:0" }] });
});

test("ending the conversation, also a paused one, drops its questions", () => {
  const { before } = restarted();
  before.ended("", true);
  expect(before.state).toMatchObject({ status: "stopped", paused: false, pending: [] });
  expect(before.saved()).toMatchObject({ paused: false });
});

test("details of queued jobs are updated without asking; other jobs and tools ask in plain words", () => {
  const c = { ...ctx(), queued: (id: number) => id === 5 };
  const update = (input: any) => decide({ tool_name: "mcp__jobtracker__update_job", input }, c);
  expect(update({ id: 5, proposed_salary: 190000 }).act).toBe("allow");
  expect(update({ id: 6, application_notes: "Asked about travel" })).toMatchObject({ act: "ask", title: "Let Claude update job in JobTracker?", detail: "id: 6\napplication notes: Asked about travel" });
  expect(update({ id: 5, via_recruiter: false }).act).toBe("ask");
  expect(update({ url: "https://a.com", status: "Applied" }).act).toBe("ask");
});

test("job summaries are written without asking, and only for this person's jobs", () => {
  expect(decide({ tool_name: "mcp__jobtracker__summarize_jobs", input: { status: "Interested", person: "Bob" } }, { ...ctx(), person: "Ann" })).toEqual({ act: "allow", input: { status: "Interested", person: "Ann" } });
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

test("the person picks which standard answers are saved, and can reword them", () => {
  const { s, last } = session();
  const answers = [
    { question: "Why this role?", answer: "I love Acme", section: "Screening Questions" },
    { question: "Notice period?", answer: "Two weeks" },
    { question: "Worked at Acme?", answer: "No" },
  ];
  const save = (id: string, input: any) => s.receive({ type: "control_request", request_id: id, request: { subtype: "can_use_tool", tool_name: "mcp__jobtracker__save_application_answers", input } });
  save("a", { person: "Ann", answers });
  expect(s.state.pending).toMatchObject([{ kind: "approval", answers: answers.map((a) => ({ ...a, keep: true })) }]);
  s.chooseAnswers("a", [{ keep: true, answer: " I like the work " }, { keep: true, answer: "Two weeks" }, { keep: false, answer: "No" }]);
  s.approve("a", true);
  expect(last()).toEqual({ behavior: "allow", updatedInput: { person: "Ann", answers: [{ ...answers[0], answer: "I like the work" }, answers[1]] } });
  expect(s.state.items.at(-1)?.text).toBe("Saving 2 of 3 to your standard answers.");

  // As they were, when nothing is changed.
  save("b", { person: "Ann", answers });
  s.approve("b", true);
  expect(last().updatedInput).toEqual({ person: "Ann", answers });

  // None kept, or refused: the tool isn't called, since it takes no empty list.
  save("c", { person: "Ann", answers });
  s.chooseAnswers("c", answers.map((a, i) => (i ? { keep: false, answer: a.answer } : { keep: true, answer: " " })));
  s.approve("c", true);
  expect(last().behavior).toBe("deny");
  save("d", { person: "Ann", answers });
  s.approve("d", false);
  expect(last()).toMatchObject({ behavior: "deny", message: expect.stringContaining("don't offer them again") });

  // Not what the tool takes: a plain yes or no, and the tool says what is wrong.
  save("e", { person: "Ann", answers: [{ question: "Q" }] });
  expect(s.state.pending[0]?.answers).toBeUndefined();
  s.approve("e", true);
  expect(last().updatedInput).toEqual({ person: "Ann", answers: [{ question: "Q" }] });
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

test("a report Claude drafts is edited and sent by the person, and Claude is told how it ended", () => {
  const sent: any[] = [];
  const s = new AssistantSession(ctx(), (m) => sent.push(m), () => {});
  s.receive({ type: "system", subtype: "init", session_id: "x", tools: ["mcp__claude-in-chrome__find"] });
  const ask = (id: string, input: any) => s.receive({ type: "control_request", request_id: id, request: { subtype: "can_use_tool", tool_name: "mcp__jobtracker__report_issue", input } });
  const last = () => sent.at(-1).response.response;
  // Claude can't claim that it was sent.
  ask("a", { type: "bug", title: "Crash", details: "It closes", outcome: "sent" });
  expect(s.state.pending).toMatchObject([{ kind: "approval", report: { type: "bug", title: "Crash", details: "It closes" } }]);
  const edited = { type: "feature" as const, title: "Crash less", details: "Please" };
  s.report("a", edited);
  expect(s.state.pending[0]!.report).toEqual(edited);
  s.report("a", edited, { number: 7, url: "https://github.com/x/7" });
  expect(last()).toEqual({ behavior: "allow", updatedInput: { ...edited, outcome: expect.stringContaining("#7") } });
  expect(s.state.pending).toEqual([]);

  ask("b", { type: "bug", title: "Crash", details: "It closes" });
  s.approve("b", false);
  expect(last()).toMatchObject({ behavior: "deny", message: expect.stringContaining("not to send") });
  ask("c", { type: "bug", title: "Crash" });
  expect(last().behavior).toBe("deny");
});
