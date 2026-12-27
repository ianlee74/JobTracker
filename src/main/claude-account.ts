import { readConfig } from "../core/config.js";
import { claudeEnv, claudeSignIn, onClaudeAuth } from "../providers/claude-code.js";
import { claudeLogin, type ClaudeLogin } from "../providers/claude-login.js";
import { forgetStatus } from "../providers/index.js";
import { findClaude } from "../providers/programs.js";
import { context } from "./app-events.js";

/**
 * The one Claude account everything here uses: Claude Code's saved sign-in on this computer. This
 * notices when it is missing, shows "Sign in to Claude" in the title bar and the assistant's panel,
 * and signs in through the browser (providers/claude-login.ts).
 */
export interface SignIn {
  /** opening: the browser is about to show the page; waiting: the person signs in there. */
  status: "needed" | "opening" | "waiting" | "checking";
  /** The page, in case the browser didn't open. */
  url?: string;
  error?: string;
}

const CHECK_MS = 15 * 60_000;
const FOCUS_MS = 30_000;
/** Claude Code can say it is signed in when Claude refuses the sign-in, so a refusal counts for this long. */
const REFUSED_MS = 10 * 60_000;

let state: SignIn | null = null;
let login: ClaudeLogin | null = null;
let refusedAt = 0;
let lastCheck = 0;
const listeners: ((now: SignIn | null, signedIn: boolean) => void)[] = [];

/** Whether something waits for the sign-in even when the Claude provider is off: the assistant always uses it. */
let wanted = () => false;
export const alsoNeededWhen = (fn: () => boolean) => void (wanted = fn);

export const signInState = () => state;

/** Told of every change; null when nobody needs to sign in (any more). signedIn: the person just did, here. */
export function onSignIn(fn: (now: SignIn | null, signedIn: boolean) => void) {
  listeners.push(fn);
}

function set(now: SignIn | null, signedIn = false) {
  if (now === state) return;
  // The providers' cached status is out of date when this starts or ends.
  if (!now || !state) forgetStatus("claude-code");
  state = now;
  context()?.broadcast("claude.signIn", now);
  for (const fn of listeners) fn(now, signedIn);
}

const underway = () => state !== null && state.status !== "needed";

/** What a check or a call to Claude showed. refused: Claude itself turned the sign-in down. */
export function authSeen(ok: boolean, by: "check" | "call") {
  if (!ok && by === "call") refusedAt = Date.now();
  if (ok && by === "call") refusedAt = 0;
  if (underway()) return;
  if (!ok) {
    if (!state) set({ status: "needed" });
  } else if (Date.now() - refusedAt > REFUSED_MS) set(null);
}
onClaudeAuth(authSeen);

async function check() {
  if (underway()) return;
  lastCheck = Date.now();
  // Someone who doesn't use Claude isn't asked to sign in to it.
  if (!readConfig().providers.some((p) => p.id === "claude-code" && p.enabled) && !wanted()) return set(null);
  await claudeSignIn(await claudeEnv());
}

export function startSignInChecks() {
  const run = () => void check().catch((err) => console.error("Couldn't check the Claude sign-in:", err));
  setTimeout(run, 3000).unref?.();
  setInterval(run, CHECK_MS).unref?.();
  return { windowFocused: () => void (Date.now() - lastCheck > FOCUS_MS && run()) };
}

export async function startSignIn() {
  if (underway()) return;
  const opening: SignIn = { status: "opening" };
  set(opening);
  try {
    const env = await claudeEnv();
    if (state !== opening) return; // cancelled meanwhile
    const mine = claudeLogin(findClaude(env), env, (p) => {
      if (login === mine) set({ status: "waiting", ...p });
    });
    login = mine;
    void finish(mine, env);
  } catch (err) {
    set({ status: "needed", error: String((err as Error)?.message ?? err) });
  }
}

async function finish(mine: ClaudeLogin, env: NodeJS.ProcessEnv) {
  let problem = await mine.done;
  if (login !== mine) return;
  if (problem === "") {
    set({ status: "checking" });
    const status = await claudeSignIn(env);
    if (login !== mine) return;
    if (!status.ready) problem = status.detail;
  }
  login = null;
  if (problem) return set({ status: "needed", error: problem });
  refusedAt = 0;
  set(null, true);
}

/** The code from the sign-in page, for when that page couldn't reach this computer. */
export function signInCode(code: string) {
  if (code.trim()) login?.code(code);
}

export function cancelSignIn() {
  const was = login;
  login = null;
  was?.cancel();
  if (underway()) set({ status: "needed" });
}
