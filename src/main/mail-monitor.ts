import { Notification } from "electron";
import { getPerson } from "../core/db.js";
import { readConfig, writeConfig } from "../core/config.js";
import { deleteEmailAccount, getEmailAccount, listEmailAccounts, saveEmailAccount, takeEmail, updateEmailAccount } from "../core/job-emails.js";
import { mailSecretName as secretName, microsoftClientId } from "../mail/accounts.js";
import { appPassword, checkGmail, readGmail } from "../mail/gmail.js";
import { finishSignIn, readOutlook, startSignIn } from "../mail/outlook.js";
import { MailSignInError, type MailProvider } from "../mail/types.js";
import { EMAIL_KINDS, type EmailKind } from "../shared/email-kinds.js";
import { changedHere, context } from "./app-events.js";
import { secretFile } from "./secrets.js";

/**
 * Email monitoring in the main process: connecting mailboxes, reading them on a timer while the
 * app runs (also in the tray), and the notification when an employer's email needs verifying.
 * App passwords and refresh tokens are kept in secrets.json, encrypted like the API keys.
 */
export const CHECK_MINUTES = [5, 15, 30, 60];
const DEFAULT_MINUTES = 15;

export function checkMinutes(): number {
  const m = readConfig().emailCheckMinutes as number;
  return CHECK_MINUTES.includes(m) ? m : DEFAULT_MINUTES;
}

const changed = () => context()?.broadcast("mail.changed");

// ---- Connecting ----

export async function connectGmail(personId: number, address: string, password: string) {
  address = address.trim().toLowerCase();
  if (!getPerson(personId)) throw new Error("No such person");
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(address)) throw new Error("Enter the Gmail address.");
  if (!appPassword(password)) throw new Error("Enter the app password.");
  await checkGmail({ address, password });
  await secretFile().set(secretName("gmail", address), appPassword(password));
  const account = saveEmailAccount(personId, "gmail", address);
  void checkMail(account.id);
}

interface SignIn { personId: number; status: "waiting" | "failed"; userCode: string; url: string; error: string }
let signIn: (SignIn & { abort: AbortController }) | null = null;

/** The Outlook sign-in under way for this person, for the page to show its code. */
export function outlookSignIn(personId: number): SignIn | null {
  if (signIn?.personId !== personId) return null;
  const { abort: _, ...shown } = signIn;
  return shown;
}

/** Starts an Outlook sign-in; the person finishes it on Microsoft's page with the code. */
export async function connectOutlook(personId: number) {
  if (!getPerson(personId)) throw new Error("No such person");
  const clientId = microsoftClientId();
  if (!clientId) throw new Error("Enter the Microsoft application (client) ID first.");
  cancelOutlook();
  const code = await startSignIn(clientId);
  const mine = (signIn = { personId, status: "waiting", userCode: code.userCode, url: code.url, error: "", abort: new AbortController() });
  void finishSignIn(clientId, code, mine.abort.signal)
    .then(async ({ address, refreshToken }) => {
      if (mine.abort.signal.aborted) return;
      await secretFile().set(secretName("outlook", address), refreshToken);
      const account = saveEmailAccount(personId, "outlook", address);
      signIn = null;
      changed();
      void checkMail(account.id);
    })
    .catch((err) => {
      if (mine.abort.signal.aborted) return;
      Object.assign(mine, { status: "failed", error: err.message });
      changed();
    });
}

export function cancelOutlook() {
  signIn?.abort.abort();
  signIn = null;
}

/** Stops reading a mailbox and forgets its password or sign-in. */
export async function disconnect(accountId: number) {
  const account = getEmailAccount(accountId);
  if (!account) return false;
  deleteEmailAccount(accountId);
  // Another person may read the same mailbox.
  await forgetSecrets([account]);
  return true;
}

/** Drops the secrets of accounts that are gone, unless another person still reads the mailbox. */
export async function forgetSecrets(gone: { provider: string; address: string }[]) {
  for (const a of gone) {
    if (!listEmailAccounts().some((o) => o.provider === a.provider && o.address === a.address)) await secretFile().set(secretName(a.provider, a.address), "");
  }
}

/** Ends a removed person's sign-in under way and drops their mailboxes' secrets. */
export async function personDeleted(personId: number, mailboxes: { provider: string; address: string }[]) {
  if (signIn?.personId === personId) cancelOutlook();
  await forgetSecrets(mailboxes);
}

// ---- Reading ----

async function read(account: { provider: MailProvider; address: string; cursor: string }) {
  const name = secretName(account.provider, account.address);
  const secret = await secretFile().get(name);
  if (!secret) throw new MailSignInError("The saved sign-in is missing.");
  return account.provider === "gmail"
    ? readGmail({ address: account.address, password: secret }, account.cursor)
    : readOutlook({ clientId: microsoftClientId(), refreshToken: secret, onRefreshToken: (t) => secretFile().set(name, t) }, account.cursor);
}

const checking = new Map<number, Promise<void>>();

export const isChecking = (accountId: number) => checking.has(accountId);

/** Reads a mailbox's new email; from the look-back start again with `again`. One check at a time per mailbox. */
export function checkMail(accountId: number, { again = false } = {}): Promise<void> {
  let run = checking.get(accountId);
  if (!run) {
    run = check(accountId, again).finally(() => {
      checking.delete(accountId);
      changed();
    });
    checking.set(accountId, run);
    changed();
  }
  return run;
}

/** Gmail addresses whose last 30 days were read again since emails with pictures in them have their text. */
const reread = () => (readConfig().mailTextReread as string[] | undefined) ?? [];

async function check(accountId: number, again: boolean) {
  const account = getEmailAccount(accountId);
  if (!account) return;
  // Once: older versions saw no text in such emails, so they kept them empty or passed them over.
  const key = `${account.person_id}:${account.address}`;
  const catchUp = account.provider === "gmail" && !reread().includes(key);
  again ||= catchUp;
  const toVerify: any[] = [];
  try {
    for await (const batch of await read(again ? { ...account, cursor: "" } : account)) {
      for (const message of batch.messages) {
        if (!getEmailAccount(accountId)) return; // disconnected meanwhile
        const email = await takeEmail(account, message);
        if (!email) continue;
        if (email.review === "pending") toVerify.push(email);
        changedHere();
      }
      // Saved per batch, so a check that is cut off carries on where it was.
      updateEmailAccount(accountId, { cursor: batch.cursor });
    }
    if (catchUp) writeConfig({ mailTextReread: [...reread(), key] });
    updateEmailAccount(accountId, { last_checked_at: new Date().toISOString(), last_error: "", needs_sign_in: 0 });
  } catch (err) {
    console.error(`[email] ${account.provider} check failed: ${err.message}`);
    updateEmailAccount(accountId, { last_error: err.message, needs_sign_in: err instanceof MailSignInError ? 1 : 0 });
  } finally {
    if (toVerify.length) notify(account.person_id, toVerify);
  }
}

function notify(personId: number, emails: any[]) {
  if (!Notification.isSupported()) return;
  const [first] = emails;
  const one = emails.length === 1;
  const n = new Notification({
    title: one ? `${first.job_company ?? (first.from_name || first.from_address)}: ${EMAIL_KINDS[first.kind as EmailKind].label}` : `${emails.length} emails from employers to verify`,
    body: one ? first.reason || first.subject : `For ${getPerson(personId)?.name ?? "your jobs"}`,
  });
  n.on("click", () => {
    context()?.showWindow();
    context()?.broadcast("app.navigate", { view: "emails", personId });
  });
  n.show();
}

let timer: NodeJS.Timeout | null = null;

/** Reads every mailbox when its time has come. One after another, so the AI isn't asked all at once. */
export function startMailMonitor() {
  if (timer) return;
  let busy = false;
  const due = new Map<number, number>();
  const tick = async () => {
    if (busy) return;
    busy = true;
    try {
      for (const account of listEmailAccounts()) {
        if (account.needs_sign_in || Date.now() < (due.get(account.id) ?? 0)) continue;
        due.set(account.id, Date.now() + checkMinutes() * 60_000);
        await checkMail(account.id);
      }
    } catch (err) {
      console.error(`[email] ${err.message}`);
    } finally {
      busy = false;
    }
  };
  timer = setInterval(() => void tick(), 20_000);
  timer.unref?.();
}
