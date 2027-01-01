import { writeConfig } from "../core/config.js";
import { getPerson } from "../core/db.js";
import { dismissEmail, getEmailAccount, listEmailAccounts, listJobEmails, restoreEmail, suggestJobs, verifyEmail } from "../core/job-emails.js";
import { microsoftClientId } from "../mail/accounts.js";
import { json } from "./router.js";
import * as mail from "./mail-monitor.js";

/** Email monitoring's routes: the mailboxes (Settings → Email) and the emails kept with jobs. */
export async function emailRoutes(url: URL, method: string, body: () => Promise<any>): Promise<Response | null> {
  const personId = Number(url.searchParams.get("person"));
  if (url.pathname === "/api/email") {
    if (!getPerson(personId)) return json(400, { error: "person is required" });
    if (method === "PUT") {
      const b = await body();
      if (b.minutes !== undefined && !mail.CHECK_MINUTES.includes(b.minutes)) return json(400, { error: `minutes must be one of: ${mail.CHECK_MINUTES.join(", ")}` });
      if (b.minutes !== undefined) writeConfig({ emailCheckMinutes: b.minutes });
      if (typeof b.microsoftClientId === "string") writeConfig({ microsoftClientId: b.microsoftClientId.trim() });
    } else if (method !== "GET") return null;
    return json(200, {
      accounts: listEmailAccounts(personId).map(({ cursor: _, ...a }) => ({ ...a, checking: mail.isChecking(a.id) })),
      minutes: mail.checkMinutes(),
      minuteChoices: mail.CHECK_MINUTES,
      microsoftClientId: microsoftClientId(),
      signIn: mail.outlookSignIn(personId),
    });
  }
  if (url.pathname === "/api/email/gmail" && method === "POST") {
    const { address, password } = await body();
    await mail.connectGmail(personId, String(address ?? ""), String(password ?? ""));
    return json(201, {});
  }
  if (url.pathname === "/api/email/outlook") {
    if (method === "POST") await mail.connectOutlook(personId);
    else if (method === "DELETE") mail.cancelOutlook();
    else return null;
    return json(200, {});
  }
  const account = /^\/api\/email\/(\d+)(\/check)?$/.exec(url.pathname);
  if (account) {
    const id = Number(account[1]);
    if (!getEmailAccount(id)) return json(404, { error: "No such mailbox" });
    if (account[2] && method === "POST") {
      // Answers at once: a check can take minutes, and mail.changed tells the page when it's done.
      void mail.checkMail(id, { again: (await body()).again === true });
      return json(202, {});
    }
    if (!account[2] && method === "DELETE") return json(200, { deleted: await mail.disconnect(id) });
  }
  if (url.pathname === "/api/job-emails" && method === "GET") {
    const jobId = Number(url.searchParams.get("job")) || undefined;
    if (!personId && !jobId) return json(400, { error: "person or job is required" });
    return json(200, listJobEmails({ personId: personId || undefined, jobId }));
  }
  const suggest = /^\/api\/job-emails\/(\d+)\/suggested-jobs$/.exec(url.pathname);
  if (suggest && method === "GET") return json(200, suggestJobs(Number(suggest[1])));
  const email = /^\/api\/job-emails\/(\d+)\/(verify|dismiss|restore)$/.exec(url.pathname);
  if (email && method === "POST") {
    const id = Number(email[1]);
    if (email[2] === "dismiss") return json(200, dismissEmail(id));
    if (email[2] === "restore") return json(200, restoreEmail(id));
    const { kind, job_id, status } = await body();
    return json(200, verifyEmail(id, { kind, job_id: job_id == null ? undefined : Number(job_id), status }));
  }
  return null;
}
