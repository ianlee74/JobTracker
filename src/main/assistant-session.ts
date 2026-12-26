import { decide, learnLabels, outcomeLine, type PolicyContext } from "./assistant-policy.js";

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

export interface Pending {
  id: string;
  kind: "question" | "approval";
  /** One question. It stays until it is answered or its job is finished; Claude works on meanwhile. */
  question?: any;
  title?: string;
  detail?: string;
  allowLabel?: string;
}

export interface AssistantState {
  status: "starting" | "working" | "idle" | "stopped";
  items: Item[];
  pending: Pending[];
}

const MAX_ITEMS = 400;
const ASKED = "(JobTracker is showing this question to the person. The answer will come as a message. Don't guess it or ask again. Go on with the next job, or end your turn if there is none.)";
const askNow = (jobs: number[]) => `Automatic message from JobTracker: you recorded ${jobs.map((j) => `#${j}`).join(", ")} as needs_you without asking the person anything. Ask now with AskUserQuestion, so they can answer in JobTracker instead of on the form. Leave out what they have already answered or skipped. If there is nothing to ask, say only Done.`;
const mentions = (question: any, jobId: number) => new RegExp(`#${jobId}(?!\\d)`).test(`${question?.header} ${question?.question}`);
/** What Claude is told to say when there is nothing to tell the person. */
const NOTHING = /^\W*(no change|done)\W*$/i;

export class AssistantSession {
  state: AssistantState = { status: "starting", items: [], pending: [] };
  private nextId = 1;
  /** What Claude said since its last action: shown only if no other action follows. */
  private held: string[] = [];
  /** Turns in which everything Claude says is shown, because the person wrote to it. */
  private talking = 0;
  private asks = new Map<string, { request: any; sites?: string[]; refusal?: string }>();
  /** Jobs recorded as needing the person with no question on screen: Claude is told to ask. */
  private unasked = new Set<number>();
  private reads = new Map<string, unknown>();
  /** Results being recorded, by tool call: the panel tells of one once it is recorded. */
  private outcomes = new Map<string, any>();
  private interrupts = 0;
  private stopping = false;

  constructor(
    private ctx: PolicyContext,
    private send: (message: unknown) => void,
    private changed: () => void,
    private explain: (error: string) => string = (e) => e,
  ) {}

  /** Sends Claude a message. `shown` replaces it in the panel; a check shows nothing. typed: the person wrote it. */
  say(text: string, o: { shown?: string; check?: boolean; typed?: boolean } = {}) {
    // A message sent while Claude works may be answered in this turn or in the next.
    if (o.typed) this.talking = this.state.status === "working" ? 2 : 1;
    else if (o.check) this.talking = 0;
    if (!o.check) this.add({ kind: "user", text: o.shown ?? text });
    this.state.status = "working";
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

  /** Answers one question; an empty answer skips it. */
  answer(id: string, text: string) {
    const q = this.state.pending.find((p) => p.id === id)?.question;
    if (!q) return;
    this.drop(id);
    const answer = text.trim() || "(The person skipped this question. Leave it blank and don't ask it again.)";
    this.say(`My answer to your question "${q.question}": ${answer}`, { shown: `${q.header ? `${q.header}: ` : ""}${text.trim() || "skipped"}` });
  }

  /** A job is filled in or finished: its questions are no longer needed. */
  jobDone(jobId: number) {
    this.unasked.delete(jobId);
    this.state.pending = this.state.pending.filter((p) => !p.question || !mentions(p.question, jobId));
  }

  approve(id: string, allow: boolean) {
    const ask = this.asks.get(id);
    if (!ask) return;
    const title = this.state.pending.find((p) => p.id === id)?.title ?? "";
    this.add({ kind: "note", text: `${title} ${allow ? "Allowed." : "Not allowed."}`.trim() });
    if (allow) for (const s of ask.sites ?? []) this.ctx.sites.add(s);
    this.settle(id, allow ? { behavior: "allow", updatedInput: ask.request.input } : { behavior: "deny", message: ask.refusal ?? "The person said no to this. Carry on without it, or ask them what to do." });
  }

  /** Stops what Claude is doing now; the conversation carries on with the next message. */
  interrupt() {
    if (this.state.status !== "working") return;
    this.stopping = true;
    this.clearAsks("The person pressed Stop.");
    this.send({ type: "control_request", request_id: `stop-${++this.interrupts}`, request: { subtype: "interrupt" } });
    this.changed();
  }

  ended(problem = "") {
    if (this.state.status === "stopped") return;
    this.asks.clear();
    this.state.pending = [];
    this.showHeld();
    this.state.status = "stopped";
    if (problem) this.add({ kind: "error", text: this.explain(problem) });
    this.changed();
  }

  receive(ev: any) {
    if (this.state.status === "stopped") return;
    if (ev?.type === "system" && ev.subtype === "init") {
      this.state.status = "working";
      const chrome = (ev.tools ?? []).some((t: string) => t.startsWith("mcp__claude-in-chrome__"));
      if (!chrome && !this.state.items.some((i) => i.kind === "error")) this.add({ kind: "error", text: "Claude can't reach Chrome. Install the Claude in Chrome extension, sign in to it with the same Claude account, and start again." });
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
          if (/finish_application$/.test(b.name)) this.outcomes.set(b.id, b.input);
        }
      }
    } else if (ev?.type === "user") {
      for (const b of Array.isArray(ev.message?.content) ? ev.message.content : []) {
        if (b?.type !== "tool_result") continue;
        const outcome = this.outcomes.get(b.tool_use_id);
        this.outcomes.delete(b.tool_use_id);
        if (outcome && !b.is_error) this.recorded(outcome);
        if (!this.reads.has(b.tool_use_id)) continue;
        const text = typeof b.content === "string" ? b.content : (b.content ?? []).map((c: any) => c.text ?? "").join("\n");
        learnLabels(text, this.reads.get(b.tool_use_id), this.ctx.labels);
        this.reads.delete(b.tool_use_id);
      }
    } else if (ev?.type === "result") {
      this.showHeld();
      this.talking = Math.max(0, this.talking - 1);
      this.state.status = "idle";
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
        // Asked again: the new one replaces the one still on screen.
        this.state.pending = this.state.pending.filter((p) => p.question?.question !== question.question);
        this.state.pending.push({ id: `${id}:${i}`, kind: "question", question });
        for (const job of this.unasked) if (mentions(question, job)) this.unasked.delete(job);
      });
      return this.respond(id, { behavior: "allow", updatedInput: { ...request.input, answers: Object.fromEntries(questions.map((q) => [q.question, ASKED])) } });
    }
    const d = decide(request, this.ctx);
    if (d.act === "allow") return this.respond(id, { behavior: "allow", updatedInput: request.input });
    if (d.act === "deny") return this.respond(id, { behavior: "deny", message: d.message });
    this.asks.set(id, { request, sites: d.sites, refusal: d.refusal });
    this.state.pending.push({ id, kind: "approval", title: d.title, detail: d.detail, allowLabel: d.allowLabel });
  }

  private recorded(input: any) {
    const job = Number(input.job_id);
    if (input.result !== "needs_you") this.jobDone(job);
    else if (!this.state.pending.some((p) => p.question && mentions(p.question, job))) this.unasked.add(job);
    const line = outcomeLine(input);
    if (line) this.add({ kind: "assistant", text: line });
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
