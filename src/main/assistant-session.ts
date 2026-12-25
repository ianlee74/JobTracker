import { decide, learnLabels, stepLines, type PolicyContext } from "./assistant-policy.js";

/**
 * One conversation with Claude Code, kept as the state the assistant's panel draws. It speaks
 * Claude Code's stream-json protocol: `receive` takes each line it prints, `send` writes one to
 * it. Starting the program is assistant.ts's job, so this can be tested with recorded lines. The
 * state lives here and not in the page: a reload must not lose a question Claude waits on.
 */
export type Item =
  | { id: number; kind: "user" | "assistant" | "note" | "error"; text: string }
  | { id: number; kind: "steps"; steps: string[] };

export interface Pending {
  id: string;
  kind: "question" | "approval";
  /** One question; Claude can ask several at once, and each is answered on its own. */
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
const NOT_YET = "(Not answered yet. The question is still on the person's screen, and the answer will come as a message. Don't guess it or ask again; carry on with what is answered.)";
const NO_CHANGE = /^\W*no change\W*$/i;

export class AssistantSession {
  state: AssistantState = { status: "starting", items: [], pending: [] };
  private nextId = 1;
  private streaming: { id: number; text: string } | null = null;
  private asks = new Map<string, { request: any; sites?: string[]; refusal?: string }>();
  /** Questions by pending id. `ask` is the request Claude waits on, until any of its questions is answered. */
  private questions = new Map<string, { ask: string | null; question: any }>();
  private reads = new Map<string, unknown>();
  private interrupts = 0;
  private stopping = false;
  private checking = false;

  constructor(
    private ctx: PolicyContext,
    private send: (message: unknown) => void,
    private changed: () => void,
    private explain: (error: string) => string = (e) => e,
  ) {}

  /** Sends Claude a message. `shown` replaces it in the panel; a check shows nothing. */
  say(text: string, o: { shown?: string; check?: boolean } = {}) {
    this.checking = Boolean(o.check);
    if (!o.check) this.add({ kind: "user", text: o.shown ?? text });
    this.state.status = "working";
    this.stopping = false;
    this.send({ type: "user", message: { role: "user", content: text } });
    this.changed();
  }

  /** What the person typed. While Claude waits for an answer, it is that answer. */
  reply(text: string) {
    const waiting = [...this.asks.keys()][0];
    if (!waiting) return this.say(text);
    const together = [...this.questions.values()].filter((q) => q.ask === waiting);
    if (together.length > 1) {
      // It may answer only one of them, so they all stay on screen.
      const { input } = this.asks.get(waiting)!.request;
      for (const q of together) q.ask = null;
      this.settle(waiting, { behavior: "allow", updatedInput: { ...input, answers: Object.fromEntries(together.map((q) => [q.question.question, NOT_YET])) } });
      return this.say(text);
    }
    this.add({ kind: "user", text });
    this.settle(waiting, { behavior: "deny", message: `The person answered in their own words: ${text}` });
  }

  /**
   * Answers one question; an empty answer skips it. Claude waits on all the questions it asked
   * together, so the first answer lets it carry on, and the answers to the rest reach it later as
   * messages.
   */
  answer(id: string, text: string) {
    const q = this.questions.get(id);
    if (!q) return;
    const { question, header } = q.question;
    const answer = text.trim() || "(The person skipped this question. Leave it blank and don't ask it again.)";
    const shown = `${header ? `${header}: ` : ""}${text.trim() || "skipped"}`;
    this.questions.delete(id);
    this.state.pending = this.state.pending.filter((p) => p.id !== id);
    if (!q.ask) return this.say(`My answer to your earlier question "${question}": ${answer}`, { shown });
    const { request } = this.asks.get(q.ask)!;
    const answers = Object.fromEntries((request.input?.questions ?? []).map((other: any) => [other.question, NOT_YET]));
    answers[question] = answer;
    for (const other of this.questions.values()) if (other.ask === q.ask) other.ask = null;
    this.add({ kind: "user", text: shown });
    this.settle(q.ask, { behavior: "allow", updatedInput: { ...request.input, answers } });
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
    this.questions.clear();
    this.state.pending = [];
    this.streaming = null;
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
    } else if (ev?.type === "stream_event") {
      const d = ev.event?.delta;
      if (ev.event?.type !== "content_block_delta" || d?.type !== "text_delta" || this.checking) return;
      this.streamed((this.streaming?.text ?? "") + d.text);
    } else if (ev?.type === "assistant") {
      for (const b of ev.message?.content ?? []) {
        if (b.type === "text" && b.text?.trim()) {
          if (this.checking && NO_CHANGE.test(b.text)) continue;
          this.streamed(b.text);
          this.streaming = null;
        } else if (b.type === "tool_use" && b.name !== "AskUserQuestion") {
          if (/read_page|find$/.test(b.name)) this.reads.set(b.id, b.input?.tabId);
          // A check that found something is ordinary work from there on.
          if (/_application$/.test(b.name)) this.checking = false;
          if (!this.checking) this.steps(stepLines(b.name, b.input));
        }
      }
    } else if (ev?.type === "user") {
      for (const b of Array.isArray(ev.message?.content) ? ev.message.content : []) {
        if (b?.type !== "tool_result" || !this.reads.has(b.tool_use_id)) continue;
        const text = typeof b.content === "string" ? b.content : (b.content ?? []).map((c: any) => c.text ?? "").join("\n");
        learnLabels(text, this.reads.get(b.tool_use_id), this.ctx.labels);
        this.reads.delete(b.tool_use_id);
      }
    } else if (ev?.type === "result") {
      this.streaming = null;
      this.checking = false;
      this.state.status = "idle";
      if (this.stopping) this.add({ kind: "note", text: "Stopped. Send a message to carry on." });
      else if (ev.is_error) this.add({ kind: "error", text: this.explain(String(ev.result || ev.errors?.join?.("\n") || ev.subtype || "Claude stopped with an error")) });
      this.stopping = false;
    } else return;
    this.changed();
  }

  private asked(id: string, request: any) {
    if (request.tool_name === "AskUserQuestion") {
      this.asks.set(id, { request });
      (request.input?.questions ?? []).forEach((question: any, i: number) => {
        // Asked again: the new one replaces the one still on screen.
        for (const [old, q] of this.questions) if (!q.ask && q.question.question === question.question) this.dropQuestion(old);
        this.questions.set(`${id}:${i}`, { ask: id, question });
        this.state.pending.push({ id: `${id}:${i}`, kind: "question", question });
      });
      return;
    }
    const d = decide(request, this.ctx);
    if (d.act === "allow") return this.respond(id, { behavior: "allow", updatedInput: request.input });
    if (d.act === "deny") return this.respond(id, { behavior: "deny", message: d.message });
    this.asks.set(id, { request, sites: d.sites, refusal: d.refusal });
    this.state.pending.push({ id, kind: "approval", title: d.title, detail: d.detail, allowLabel: d.allowLabel });
  }

  /** Drops a request and the questions still tied to it. */
  private forget(id: string) {
    this.asks.delete(id);
    this.state.pending = this.state.pending.filter((p) => p.id !== id);
    for (const [key, q] of this.questions) if (q.ask === id) this.dropQuestion(key);
  }

  private dropQuestion(key: string) {
    this.questions.delete(key);
    this.state.pending = this.state.pending.filter((p) => p.id !== key);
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

  private add(item: { kind: "user" | "assistant" | "note" | "error"; text: string } | { kind: "steps"; steps: string[] }): number {
    const id = this.nextId++;
    this.state.items = [...this.state.items, { id, ...item } as Item].slice(-MAX_ITEMS);
    return id;
  }

  private streamed(text: string) {
    if (!this.streaming) this.streaming = { id: this.add({ kind: "assistant", text }), text };
    this.streaming.text = text;
    const id = this.streaming.id;
    this.state.items = this.state.items.map((i) => (i.id === id ? { id, kind: "assistant", text } : i));
  }

  private steps(steps: string[]) {
    if (!steps.length) return;
    const last = this.state.items.at(-1);
    if (last?.kind !== "steps") return void this.add({ kind: "steps", steps });
    const fresh = steps.filter((s, i) => s !== (i ? steps[i - 1] : last.steps.at(-1)));
    this.state.items = [...this.state.items.slice(0, -1), { ...last, steps: [...last.steps, ...fresh].slice(-200) }];
  }
}
