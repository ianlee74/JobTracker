import { decide, filledTabs, guardedLabels, keptAnswers, learnLabels, outcomeLine, submittedTabs, type AnswerChoice, type PolicyContext } from "./assistant-policy.js";
import type { SignIn } from "./claude-account.js";
import type { InterviewSoFar, InterviewTurn } from "../core/answer-interview.js";
import type { Report } from "../shared/report.js";
import { rangeIn, salaryAmounts, salaryProblems, type PayRange } from "../shared/salary.js";

/**
 * One conversation with Claude Code, kept as the state the assistant's panel draws. It speaks
 * Claude Code's stream-json protocol: `receive` takes each line it prints, `send` writes one to
 * it. Starting the program is assistant.ts's job, so this can be tested with recorded lines. The
 * state lives here and not in the page: a reload must not lose a question Claude waits on.
 *
 * The panel is kept quiet: it shows Claude's questions, the decisions it made for the person, what
 * it says at the end of a turn and its replies to what the person typed. What it does on the pages,
 * and what it says between those actions, is left out.
 */
export interface Item {
  id: number;
  kind: "user" | "assistant" | "note" | "error";
  text: string;
}

/** The person being interviewed about one question, to end in an answer they approve. */
export interface Interview {
  turns: InterviewSoFar["turns"];
  /** What Claude wrote, with the person's edits. The version changes only when Claude writes a new one. */
  draft?: { version: number; text: string; note: string };
  /** The suggested answer the draft started as, when the person customizes one: its label and text. */
  from?: { label: string; text: string };
  /** What the person is typing, kept so that hiding the panel doesn't lose it. */
  typed: string;
  /** The person asked for the draft now; stays until there is one. */
  write: boolean;
  busy: boolean;
  error: string;
}

export interface Pending {
  id: string;
  kind: "question" | "approval";
  /** One question. It stays until it is answered or its job is finished; Claude works on meanwhile. */
  question?: any;
  /** For a question about a job's salary: the posted range, which the panel holds the answer against. */
  salary?: PayRange;
  interview?: Interview;
  /** An approval that must not be missed. */
  warning?: boolean;
  title?: string;
  detail?: string;
  allowLabel?: string;
  denyLabel?: string;
  /** An approval to save standard answers: which ones to keep, with the person's changes to them. */
  answers?: AnswerChoice[];
  /** A bug report or feature request Claude drafted, with the person's changes to it. The panel sends it. */
  report?: Report;
}

export interface AssistantState {
  status: "starting" | "working" | "idle" | "stopped";
  items: Item[];
  pending: Pending[];
  /** Jobs filled in during this conversation, so Claude has their tabs and can submit them. */
  ready: number[];
  /** Of those, the ones the person approved and Claude is submitting. */
  submitting: number[];
  /** Stopped by a restart or a problem, not by the person: the next message carries this conversation on. */
  paused?: boolean;
  /** Set while Claude can't work because Claude Code isn't signed in. */
  signIn?: SignIn;
}

/**
 * What is kept on disk, so that a conversation outlives the app. An approval to submit isn't in it:
 * nobody can tell whether Claude had pressed Submit, so the person decides again.
 */
export interface SavedSession {
  /** Claude Code's id for the conversation. Resuming it also gives Claude its browser tabs back. */
  sessionId: string;
  items: Item[];
  questions: Pending[];
  ready: number[];
  paused: boolean;
  unasked: number[];
  current: number;
  tabJobs: [string, number][];
  sites: string[];
  salaryOk: string[];
  /** Submit buttons and password fields Claude has seen, by "tab:ref". */
  labels: [string, string][];
}

const MAX_ITEMS = 400;
const ASKED = "(JobTracker is showing this question to the person. The answer will come as a message. Don't guess it or ask again. Go on with the next job, or end your turn if there is none.)";
const askNow = (jobs: number[]) => `Automatic message from JobTracker: you recorded ${jobs.map((j) => `#${j}`).join(", ")} as needs_you without asking the person anything. Ask now with AskUserQuestion, so they can answer in JobTracker instead of on the form. Leave out what they have already answered or skipped. If there is nothing to ask, say only Done.`;
export const mentions = (question: any, jobId: number) => new RegExp(`#${jobId}(?!\\d)`).test(`${question?.header} ${question?.question}`);
/** What Claude is told to say when there is nothing to tell the person. */
const NOTHING = /^\W*(no change|done)\W*$/i;

const jobOf = (question: any) => Number(/#(\d+)/.exec(`${question?.header} ${question?.question}`)?.[1] ?? 0);

const NO_CHROME = "Claude can't reach Chrome. Install the Claude in Chrome extension, sign in to it with the same Claude account, and start again.";

export class AssistantSession {
  state: AssistantState = { status: "starting", items: [], pending: [], ready: [], submitting: [] };
  /** Claude Code's id for this conversation, once it has one. */
  sessionId = "";
  private toldNoChrome = false;
  private nextId = 1;
  /** What Claude said since its last action: shown only if no other action follows. */
  private held: string[] = [];
  /** Turns in which everything Claude says is shown, because the person wrote to it. */
  private talking = 0;
  private asks = new Map<string, { request: any; sites?: string[]; refusal?: string; input?: any; salaryKeys?: string[]; pageCode?: boolean }>();
  /** Jobs recorded as needing the person with no question on screen: Claude is told to ask. */
  private unasked = new Set<number>();
  private reads = new Map<string, unknown>();
  private tabLists = new Set<string>();
  /** Results being recorded, by tool call: the panel tells of one once it is recorded. */
  private outcomes = new Map<string, any>();
  /** The job last taken from the queue, and which job's form each tab holds: what is filled in belongs to it. */
  private taking = new Map<string, unknown>();
  private current = 0;
  private tabJobs = new Map<string, number>();
  /** Approved submissions, with the turns left in which Claude may press Submit. */
  private approved = new Map<number, number>();
  /** Jobs whose Submit Claude pressed and whose outcome isn't recorded yet, with when. A form may email a code that says only the company. */
  private pressed = new Map<number, number>();
  private interrupts = 0;
  private stopping = false;

  constructor(
    private ctx: PolicyContext,
    private send: (message: unknown) => void,
    private changed: () => void,
    private explain: (error: string) => string = (e) => e,
    saved?: SavedSession | null,
    /** Gives the interview's next question or its draft. It doesn't go through this conversation, so filling in forms and interviewing don't hold each other up. */
    private interviewer: (jobId: number, question: any, so: InterviewSoFar) => Promise<InterviewTurn> = async () => {
      throw new Error("Interviews aren't available");
    },
  ) {
    ctx.maySubmit = (tabId) => this.approved.has(this.tabJobs.get(String(tabId)) ?? 0);
    ctx.pressedAt = (jobId) => (this.pressed.has(jobId) ? new Date(this.pressed.get(jobId)!).toISOString() : undefined);
    ctx.submitRefusal = (tabIds) => this.submitRefusal(tabIds);
    if (!saved) return;
    this.sessionId = saved.sessionId;
    this.state = { ...this.state, items: saved.items, pending: structuredClone(saved.questions), ready: saved.ready };
    // Nobody waits for a reply that was on its way.
    for (const { interview: iv } of this.state.pending) if (iv?.busy) Object.assign(iv, { busy: false, error: "Claude was stopped before it could reply." });
    this.nextId = Math.max(0, ...saved.items.map((i) => i.id)) + 1;
    this.unasked = new Set(saved.unasked);
    this.current = saved.current;
    this.tabJobs = new Map(saved.tabJobs);
    for (const s of saved.sites) ctx.sites.add(s);
    for (const k of saved.salaryOk) ctx.salaryOk.add(k);
    for (const [ref, name] of saved.labels) ctx.labels.set(ref, name);
  }

  /** null until Claude Code has given the conversation an id: there is nothing to resume before that. */
  saved(): SavedSession | null {
    if (!this.sessionId) return null;
    const { items, pending, ready, status, paused } = this.state;
    return {
      sessionId: this.sessionId, items, questions: pending.filter((p) => p.kind === "question"), ready,
      paused: status !== "stopped" || Boolean(paused),
      unasked: [...this.unasked], current: this.current, tabJobs: [...this.tabJobs],
      sites: [...this.ctx.sites], salaryOk: [...this.ctx.salaryOk], labels: guardedLabels(this.ctx.labels),
    };
  }

  /** Drops the questions and filled-in forms of jobs that were finished or taken off the queue meanwhile. */
  keepJobs(left: Set<number>) {
    const jobs = [...this.state.ready, ...this.unasked, ...this.state.pending.map((p) => jobOf(p.question))];
    for (const job of jobs) if (job && !left.has(job)) this.jobDone(job);
  }

  /** What the sign-in (claude-account.ts) is at, or undefined once it is over. */
  signIn(now: SignIn | undefined) {
    this.state.signIn = now;
    this.changed();
  }

  /** Signed in after it couldn't start: it starts again, with what it was already told. */
  restarting() {
    this.state.status = "starting";
    this.state.paused = false;
    this.signIn(undefined);
  }

  /** Claude Code no longer has the conversation: a new one takes over, which can't see the old tabs. */
  lost() {
    this.sessionId = "";
    this.current = 0;
    this.tabJobs.clear();
    this.state.ready = [];
    this.unapprove([...this.approved.keys()]);
    this.add({ kind: "note", text: "Claude couldn't reopen the earlier conversation, so it starts a new one. It can't see the tabs it had open." });
    this.changed();
  }

  /** The browser's own list of Claude's tabs: a form whose tab is gone can't be submitted or carried on with. */
  private sawTabs(text: string) {
    const none = /no tab group of its own|tab group no longer exists|No MCP tab groups? /i.test(text);
    if (!none && !text.includes('"availableTabs"')) return;
    const open = new Set(none ? [] : [...text.matchAll(/"tabId":\s*(\d+)/g)].map((m) => m[1]!));
    const had = new Set(this.tabJobs.values());
    for (const tab of [...this.tabJobs.keys()]) if (!open.has(tab)) this.tabJobs.delete(tab);
    const have = new Set(this.tabJobs.values());
    const gone = this.state.ready.filter((job) => !open.size || (had.has(job) && !have.has(job)));
    this.state.ready = this.state.ready.filter((job) => !gone.includes(job));
    this.unapprove(gone);
  }

  /** The person approved submitting one filled-in application. Only its own tab may be submitted. */
  submit(jobId: number) {
    if (!this.state.ready.includes(jobId) || this.approved.has(jobId)) return;
    this.approved.set(jobId, this.state.status === "working" ? 2 : 1);
    this.state.submitting = [...this.approved.keys()];
    this.say(`I reviewed #${jobId} and approve submitting it. Press the final Submit in its tab, once. If the form then asks for a security code it emailed me, call get_security_code (load it with ToolSearch if it isn't loaded) with this job's id, enter the code and press Submit again: this approval covers that. If an answer has to change first or the form asks for something else that is new, don't submit: record needs_you and ask me. When the site confirms that it was received, record it as applied and close its tab. If you can't tell whether it went through, don't press again: tell me. Then carry on with next_application if jobs are waiting.`, { shown: `Submit #${jobId}` });
  }

  /** One application at a time per company, so that an emailed code can only be for that one. */
  private submitRefusal(tabIds: unknown[]): string {
    const jobs = new Set(tabIds.map((t) => this.tabJobs.get(String(t)) ?? 0).filter(Boolean));
    for (const job of jobs) {
      const company = this.ctx.company?.(job);
      if (!company) continue;
      const open = [...this.pressed.keys(), ...jobs].find((other) => other !== job && this.ctx.company?.(other) === company);
      if (open) return `Not pressed: #${open} and #${job} are both at ${company}, and a form there may email a security code that doesn't say which application it is for. Submit one at a time: finish #${open} first (enter its code if it asks for one, see the site's confirmation, and record it with finish_application), then submit #${job}.`;
    }
    return "";
  }

  /** Claude is pressing Submit now: codes emailed from here on are for these jobs. */
  private pressing(request: any) {
    for (const tab of submittedTabs(String(request.tool_name ?? ""), request.input, this.ctx)) {
      const job = this.tabJobs.get(String(tab));
      if (job) this.pressed.set(job, Date.now());
    }
  }

  private unapprove(jobIds: number[]) {
    for (const id of jobIds) {
      this.approved.delete(id);
      this.pressed.delete(id);
    }
    this.state.submitting = [...this.approved.keys()];
  }

  /** Sends Claude a message. `shown` replaces it in the panel; a check shows nothing. typed: the person wrote it. */
  say(text: string, o: { shown?: string; check?: boolean; typed?: boolean } = {}) {
    // A message sent while Claude works may be answered in this turn or in the next.
    if (o.typed) this.talking = this.state.status === "working" ? 2 : 1;
    else if (o.check) this.talking = 0;
    if (!o.check) this.add({ kind: "user", text: o.shown ?? text });
    if (this.state.status !== "starting") this.state.status = "working";
    this.stopping = false;
    this.send({ type: "user", message: { role: "user", content: text } });
    this.changed();
  }

  /** What the person typed. While Claude waits for a permission, it is the answer to that. */
  reply(text: string) {
    const waiting = [...this.asks.keys()][0];
    if (!waiting) return this.say(text, { typed: true });
    this.talking = 1;
    this.add({ kind: "user", text });
    this.settle(waiting, { behavior: "deny", message: `The person answered in their own words: ${text}` });
  }

  /**
   * Opens the interview about a question, or carries it on. text: what the person said. draft: the
   * draft with their edits. write: ask nothing more. With none of these it repeats a failed turn.
   */
  interview(id: string, o: { text?: string; draft?: { text: string; version: number }; write?: boolean } = {}) {
    const pending = this.state.pending.find((p) => p.id === id);
    if (!pending?.question) return;
    const iv = (pending.interview ??= { turns: [], typed: "", write: false, busy: false, error: "" });
    if (iv.busy) return;
    this.saveInterview(id, undefined, o.draft);
    const text = o.text?.trim();
    if (text) {
      iv.turns.push({ who: "person", text });
      iv.typed = "";
    }
    // Opened again: Claude's last question or draft is still there.
    if (!text && !o.write && !iv.error && (iv.turns.length || iv.draft)) return;
    iv.write ||= o.write === true;
    iv.busy = true;
    iv.error = "";
    this.changed();
    void this.interviewer(jobOf(pending.question), pending.question, { turns: iv.turns, draft: iv.draft?.text, from: iv.from?.label, write: iv.write }).then(
      (turn) => {
        if ("ask" in turn) iv.turns.push({ who: "claude", text: turn.ask });
        else {
          iv.draft = { version: (iv.draft?.version ?? 0) + 1, text: turn.draft, note: turn.note };
          iv.write = false;
        }
      },
      (err) => {
        iv.error = String(err?.message ?? err);
      },
    ).then(() => {
      iv.busy = false;
      this.changed();
    });
  }

  /**
   * Opens a suggested answer as the draft, for the person to edit or have changed. What they said in
   * an interview before stays; opening the same suggestion again goes on with their version of it.
   */
  customize(id: string, from: { label: string; text: string }) {
    const pending = this.state.pending.find((p) => p.id === id);
    if (!pending?.question || !from.text.trim()) return;
    const iv = (pending.interview ??= { turns: [], typed: "", write: false, busy: false, error: "" });
    if (iv.busy || (iv.draft && iv.from?.label === from.label)) return;
    Object.assign(iv, { from, draft: { version: (iv.draft?.version ?? 0) + 1, text: from.text, note: "" }, write: false, error: "" });
    this.changed();
  }

  /** Back to the choices. A suggestion that was opened and left as it was is as if it never was opened. */
  leaveInterview(id: string) {
    const pending = this.state.pending.find((p) => p.id === id);
    const iv = pending?.interview;
    if (!iv?.from || iv.busy || iv.turns.length || iv.typed.trim() || iv.draft?.text !== iv.from.text) return;
    delete pending!.interview;
    this.changed();
  }

  /** Keeps what the person has typed or changed so far. */
  saveInterview(id: string, typed?: string, draft?: { text: string; version: number }) {
    const iv = this.state.pending.find((p) => p.id === id)?.interview;
    if (!iv) return;
    if (typed !== undefined) iv.typed = typed;
    if (draft && draft.version === iv.draft?.version) iv.draft.text = draft.text;
    this.changed();
  }

  /** Questions that go away with their interview unfinished: what the person told isn't lost. */
  private keepWords(gone: Pending[]) {
    for (const { question, interview: iv } of gone) {
      if (!iv) continue;
      const told = iv.draft?.text || [...iv.turns.filter((t) => t.who === "person").map((t) => t.text), iv.typed.trim()].filter(Boolean).join("\n\n");
      if (told) this.add({ kind: "note", text: `The question "${question.question}" was closed before you used an answer. ${iv.draft ? "The draft was:" : "You had said:"}\n\n${told}` });
    }
  }

  /** Answers one question; an empty answer skips it. exact: the person approved this very text. */
  answer(id: string, text: string, exact = false) {
    const pending = this.state.pending.find((p) => p.id === id);
    const q = pending?.question;
    if (!q) return;
    this.drop(id);
    const shown = `${q.header ? `${q.header}: ` : ""}${text.trim() || "skipped"}`;
    if (exact && text.trim()) {
      const job = jobOf(q);
      const open = this.state.ready.includes(job) ? ` I have not submitted #${job}; its form is still open in its tab. Add this to it and record it as ready again.` : "";
      return this.say(`My answer to your question "${q.question}" is the text between the lines. I approved it word for word: enter it exactly as it is. If it doesn't fit the field, ask me; don't shorten it. If you asked for a fact and not for the form's own text, take the fact from it instead.${open}\n---\n${text.trim()}\n---`, { shown });
    }
    let answer = text.trim() || "(The person skipped this question. Leave it blank and don't ask it again.)";
    // The panel showed these with its warning, so sending the answer is agreeing to it.
    const problems = pending.salary ? salaryProblems(salaryAmounts(text), [pending.salary]) : [];
    if (problems.length) answer += ` (JobTracker warned the person, and they agreed: ${problems.join(" ")})`;
    for (const p of problems) this.ctx.salaryOk.add(`${jobOf(q)}:${p}`);
    this.say(`My answer to your question "${q.question}": ${answer}`, { shown });
  }

  /** A job is filled in or finished: its questions are no longer needed, except those `keep` picks. */
  jobDone(jobId: number, keep: (p: Pending) => boolean = () => false) {
    this.unasked.delete(jobId);
    this.unapprove([jobId]);
    this.state.ready = this.state.ready.filter((id) => id !== jobId);
    const gone = this.state.pending.filter((p) => p.question && mentions(p.question, jobId) && !keep(p));
    this.keepWords(gone);
    this.state.pending = this.state.pending.filter((p) => !gone.includes(p));
  }

  /** Keeps which standard answers the person ticked and how they changed them, so that hiding the panel doesn't lose it. */
  chooseAnswers(id: string, choices: { keep: boolean; answer: string }[]) {
    const pending = this.state.pending.find((p) => p.id === id);
    if (!pending?.answers) return;
    pending.answers = pending.answers.map((a, i) => (choices[i] ? { ...a, keep: choices[i].keep, answer: choices[i].answer } : a));
    this.changed();
  }

  /** Keeps the person's changes to a report. sent: it was filed as this issue, or (null) opened on GitHub for them to submit. */
  report(id: string, report: Report, sent?: { number: number; url: string } | null) {
    const pending = this.state.pending.find((p) => p.id === id);
    if (!pending?.report) return;
    pending.report = report;
    if (sent === undefined) return this.changed();
    this.add({ kind: "note", text: sent ? `Sent to JobTracker's developers as #${sent.number}: ${sent.url}` : "The report was opened on GitHub. Submit it there." });
    this.settle(id, { behavior: "allow", updatedInput: { ...report, outcome: sent ? `The person sent it. It is issue #${sent.number}: ${sent.url}` : "JobTracker opened GitHub's new-issue page with the report filled in. It isn't sent until the person submits it there." } });
  }

  approve(id: string, allow: boolean) {
    const ask = this.asks.get(id);
    if (!ask) return;
    const { title = "", answers } = this.state.pending.find((p) => p.id === id) ?? {};
    if (answers) {
      // Claude's list becomes what the person kept of it. With nothing kept there is nothing to save.
      const input = allow ? keptAnswers(ask.request.input, answers) : null;
      this.add({ kind: "note", text: input ? `Saving ${input.answers.length} of ${answers.length} to your standard answers.` : "Nothing was saved to your standard answers." });
      return this.settle(id, input ? { behavior: "allow", updatedInput: input } : { behavior: "deny", message: ask.refusal });
    }
    this.add({ kind: "note", text: `${title} ${allow ? "Allowed." : "Not allowed."}`.trim() });
    if (ask.pageCode) {
      // Remembered for good; the action itself still goes through the other checks.
      this.ctx.setPageCode?.(allow);
      this.forget(id);
      this.asked(id, ask.request);
      return this.changed();
    }
    if (allow) for (const s of ask.sites ?? []) this.ctx.sites.add(s);
    if (allow) for (const k of ask.salaryKeys ?? []) this.ctx.salaryOk.add(k);
    if (allow) this.pressing(ask.request);
    this.settle(id, allow ? { behavior: "allow", updatedInput: ask.input ?? ask.request.input } : { behavior: "deny", message: ask.refusal ?? "The person said no to this. Carry on without it, or ask them what to do." });
  }

  /** Stops what Claude is doing now; the conversation carries on with the next message. */
  interrupt() {
    if (this.state.status !== "working") return;
    this.stopping = true;
    this.unapprove([...this.approved.keys()]);
    this.clearAsks("The person pressed Stop.");
    this.send({ type: "control_request", request_id: `stop-${++this.interrupts}`, request: { subtype: "interrupt" } });
    this.changed();
  }

  /** Claude has stopped. byPerson: they ended the conversation, so its questions go too; otherwise it is paused. */
  ended(problem = "", byPerson = false) {
    if (this.state.status === "stopped" && !(byPerson && this.state.paused)) return;
    this.asks.clear();
    this.unapprove([...this.approved.keys()]);
    this.showHeld();
    if (byPerson) this.keepWords(this.state.pending);
    this.state.pending = byPerson ? [] : this.state.pending.filter((p) => p.kind === "question");
    this.state.status = "stopped";
    this.state.paused = !byPerson && Boolean(this.sessionId);
    if (problem) this.add({ kind: "error", text: this.explain(problem) });
    this.changed();
  }

  receive(ev: any) {
    if (this.state.status === "stopped") return;
    if (ev?.type === "system" && ev.subtype === "init") {
      this.state.status = "working";
      if (ev.session_id) this.sessionId = ev.session_id;
      const chrome = (ev.tools ?? []).some((t: string) => t.startsWith("mcp__claude-in-chrome__"));
      if (!chrome && !this.toldNoChrome) this.add({ kind: "error", text: NO_CHROME });
      this.toldNoChrome ||= !chrome;
    } else if (ev?.type === "control_request" && ev.request?.subtype === "can_use_tool") {
      this.asked(ev.request_id, ev.request);
    } else if (ev?.type === "control_request") {
      this.send({ type: "control_response", response: { subtype: "error", request_id: ev.request_id, error: "Not supported by JobTracker" } });
    } else if (ev?.type === "control_cancel_request") {
      this.forget(ev.request_id);
    } else if (ev?.type === "assistant") {
      for (const b of ev.message?.content ?? []) {
        if (b.type === "text" && b.text?.trim()) {
          if (!NOTHING.test(b.text)) this.held.push(b.text.trim());
          if (this.talking) this.showHeld();
        } else if (b.type === "tool_use" && b.name === "AskUserQuestion") {
          this.showHeld();
        } else if (b.type === "tool_use") {
          this.held = [];
          if (/read_page|find$/.test(b.name)) this.reads.set(b.id, b.input?.tabId);
          if (/tabs_context_mcp$/.test(b.name)) this.tabLists.add(b.id);
          if (/finish_application$/.test(b.name)) this.outcomes.set(b.id, b.input);
          if (/next_application$/.test(b.name)) this.taking.set(b.id, b.input?.job_id);
          if (this.current) for (const tab of filledTabs(b.name, b.input)) if (!this.tabJobs.has(String(tab))) this.tabJobs.set(String(tab), this.current);
        }
      }
    } else if (ev?.type === "user") {
      for (const b of Array.isArray(ev.message?.content) ? ev.message.content : []) {
        if (b?.type !== "tool_result") continue;
        const outcome = this.outcomes.get(b.tool_use_id);
        this.outcomes.delete(b.tool_use_id);
        if (outcome && !b.is_error) this.recorded(outcome);
        const listed = this.tabLists.delete(b.tool_use_id);
        if (!listed && !this.reads.has(b.tool_use_id) && !this.taking.has(b.tool_use_id)) continue;
        const text = typeof b.content === "string" ? b.content : (b.content ?? []).map((c: any) => c.text ?? "").join("\n");
        if (listed) {
          if (!b.is_error) this.sawTabs(text);
          continue;
        }
        if (this.taking.has(b.tool_use_id)) {
          // No job in it (done, wait): what is filled in next belongs to none.
          if (!b.is_error) this.current = Number(this.taking.get(b.tool_use_id) ?? /"job":\s*\{\s*"id":\s*(\d+)/.exec(text)?.[1] ?? 0);
          this.taking.delete(b.tool_use_id);
          continue;
        }
        learnLabels(text, this.reads.get(b.tool_use_id), this.ctx.labels);
        this.reads.delete(b.tool_use_id);
      }
    } else if (ev?.type === "result") {
      this.showHeld();
      this.talking = Math.max(0, this.talking - 1);
      this.state.status = "idle";
      for (const [job, turns] of this.approved) this.approved.set(job, turns - 1);
      this.unapprove([...this.approved].filter(([, turns]) => turns < 1).map(([job]) => job));
      for (const job of this.pressed.keys()) if (!this.approved.has(job)) this.pressed.delete(job);
      if (this.stopping) this.add({ kind: "note", text: "Stopped. Send a message to carry on." });
      else if (ev.is_error) this.add({ kind: "error", text: this.explain(String(ev.result || ev.errors?.join?.("\n") || ev.subtype || "Claude stopped with an error")) });
      else if (this.unasked.size) {
        this.state.status = "working";
        this.send({ type: "user", message: { role: "user", content: askNow([...this.unasked]) } });
      }
      this.unasked.clear();
      this.stopping = false;
    } else return;
    this.changed();
  }

  private asked(id: string, request: any) {
    if (request.tool_name === "AskUserQuestion") {
      // Claude isn't kept waiting: it goes on with other jobs, and each answer reaches it as a message.
      const questions: any[] = request.input?.questions ?? [];
      questions.forEach((question, i) => {
        // Asked again: the new one replaces the one still on screen, unless the person is being interviewed about that.
        const old = this.state.pending.find((p) => p.question?.question === question.question);
        if (!old?.interview) {
          this.state.pending = this.state.pending.filter((p) => p !== old);
          this.state.pending.push({ id: `${id}:${i}`, kind: "question", question, salary: this.salaryFor(question) });
        }
        for (const job of this.unasked) if (mentions(question, job)) this.unasked.delete(job);
      });
      return this.respond(id, { behavior: "allow", updatedInput: { ...request.input, answers: Object.fromEntries(questions.map((q) => [q.question, ASKED])) } });
    }
    const d = decide(request, this.ctx);
    if (d.act === "allow") {
      this.pressing(request);
      return this.respond(id, { behavior: "allow", updatedInput: d.input ?? request.input });
    }
    if (d.act === "deny") return this.respond(id, { behavior: "deny", message: d.message });
    this.asks.set(id, { request, sites: d.sites, refusal: d.refusal, input: d.input, salaryKeys: d.salaryKeys, pageCode: d.pageCode });
    this.state.pending.push({ id, kind: "approval", title: d.title, detail: d.detail, allowLabel: d.allowLabel, denyLabel: d.denyLabel, warning: d.warning, answers: d.answers, report: d.report });
  }

  private recorded(input: any) {
    const job = Number(input.job_id);
    // Its questions still stand while it needs the person. A form recorded as ready can still take an answer the person is working on.
    this.jobDone(job, (p) => input.result === "needs_you" || (input.result === "ready" && Boolean(p.interview)));
    if (input.result === "ready") this.state.ready = [...this.state.ready, job];
    if (input.result === "needs_you" && !this.state.pending.some((p) => p.question && mentions(p.question, job))) this.unasked.add(job);
    const line = outcomeLine(input);
    if (line) this.add({ kind: "assistant", text: line });
  }

  private salaryFor(question: any): PayRange | undefined {
    // From a review of the standard answers (assistant.ts): there is no job to hold the amount against.
    if (question?.header === "Answers" && !jobOf(question)) return undefined;
    if (!/salary|compensation|\bpay\b|base pay|\bwage/i.test(`${question?.header} ${question?.question}`)) return undefined;
    const known = this.ctx.salary?.(jobOf(question));
    // With none in JobTracker, the range Claude quotes from the form is what there is.
    return known && (known.min ?? known.max) != null ? known : rangeIn(question.question) ?? { min: null, max: null };
  }

  private forget(id: string) {
    this.asks.delete(id);
    this.drop(id);
  }

  private drop(id: string) {
    this.state.pending = this.state.pending.filter((p) => p.id !== id);
  }

  private settle(id: string, response: unknown) {
    this.forget(id);
    this.respond(id, response);
    this.changed();
  }

  private clearAsks(message: string) {
    for (const id of [...this.asks.keys()]) this.settle(id, { behavior: "deny", message });
  }

  private respond(id: string, response: unknown) {
    this.send({ type: "control_response", response: { subtype: "success", request_id: id, response } });
  }

  private add(item: Omit<Item, "id">) {
    this.state.items = [...this.state.items, { id: this.nextId++, ...item }].slice(-MAX_ITEMS);
  }

  private showHeld() {
    for (const text of this.held) this.add({ kind: "assistant", text });
    this.held = [];
  }
}
