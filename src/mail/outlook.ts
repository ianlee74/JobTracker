import { cleanBody, lookbackStart, MailSignInError, type MailBatch, type MailMessage } from "./types.js";

/**
 * Outlook.com and Microsoft 365 through Microsoft Graph, read only. The person signs in with a
 * code on Microsoft's own page (the device code flow), so the app never sees the password and
 * nothing has to listen for a redirect. It needs an app registration's client id, which is not a
 * secret (see README, Email monitoring).
 */
const LOGIN = "https://login.microsoftonline.com/common/oauth2/v2.0";
const GRAPH = "https://graph.microsoft.com/v1.0";
const SCOPE = "offline_access User.Read Mail.Read";
const PAGE = 25;

type Fetch = typeof fetch;

async function post(url: string, form: Record<string, string>, http: Fetch) {
  const res = await http(url, { method: "POST", body: new URLSearchParams(form), signal: AbortSignal.timeout(30_000) });
  return { ok: res.ok, body: (await res.json().catch(() => ({}))) as any };
}

/** Microsoft's explanation without its trace ids. */
const why = (body: any) => String(body.error_description ?? body.error ?? "no reason given").split(/\r?\n| Trace ID:/)[0]!;

export interface DeviceCode {
  userCode: string;
  url: string;
  deviceCode: string;
  intervalMs: number;
  expiresAt: number;
}

export async function startSignIn(clientId: string, http: Fetch = fetch): Promise<DeviceCode> {
  const { ok, body } = await post(`${LOGIN}/devicecode`, { client_id: clientId, scope: SCOPE }, http);
  if (!ok) throw new Error(`Microsoft didn't start the sign-in: ${why(body)}`);
  return { userCode: body.user_code, url: body.verification_uri, deviceCode: body.device_code, intervalMs: (body.interval ?? 5) * 1000, expiresAt: Date.now() + (body.expires_in ?? 900) * 1000 };
}

/** Waits until the person has signed in. Resolves to the refresh token and their address. */
export async function finishSignIn(clientId: string, code: DeviceCode, signal: AbortSignal, http: Fetch = fetch): Promise<{ address: string; refreshToken: string }> {
  let wait = code.intervalMs;
  while (Date.now() < code.expiresAt) {
    await new Promise((r) => setTimeout(r, wait));
    if (signal.aborted) throw new Error("Cancelled");
    const { ok, body } = await post(`${LOGIN}/token`, { client_id: clientId, grant_type: "urn:ietf:params:oauth:grant-type:device_code", device_code: code.deviceCode }, http);
    if (ok) {
      const me = await graph(`${GRAPH}/me?$select=mail,userPrincipalName`, body.access_token, http);
      return { address: String(me.mail || me.userPrincipalName).toLowerCase(), refreshToken: body.refresh_token };
    }
    if (body.error === "slow_down") wait += 5000;
    else if (body.error !== "authorization_pending") throw new Error(`The Microsoft sign-in failed: ${why(body)}`);
  }
  throw new Error("The code expired before you signed in. Start again.");
}

async function graph(url: string, token: string, http: Fetch) {
  const res = await http(url, { headers: { Authorization: `Bearer ${token}`, Prefer: 'outlook.body-content-type="text"' }, signal: AbortSignal.timeout(60_000) });
  const body = (await res.json().catch(() => ({}))) as any;
  if (res.status === 401 || res.status === 403) throw new MailSignInError(`Outlook refused access to the mailbox: ${body.error?.message ?? res.status}`);
  if (!res.ok) throw new Error(`Outlook couldn't be read: ${body.error?.message ?? `error ${res.status}`}`);
  return body;
}

function toMessage(m: any): MailMessage {
  return {
    messageId: m.internetMessageId || `outlook:${m.id}`,
    threadId: m.conversationId ?? "",
    fromName: m.from?.emailAddress?.name ?? "",
    fromAddress: (m.from?.emailAddress?.address ?? "").toLowerCase(),
    to: (m.toRecipients ?? []).map((r) => r.emailAddress?.address).filter(Boolean).join(", "),
    subject: m.subject ?? "",
    receivedAt: new Date(m.receivedDateTime).toISOString(),
    body: cleanBody(m.body?.content),
    link: /^https:\/\//.test(m.webLink ?? "") ? m.webLink : "",
  };
}

export interface OutlookLogin {
  clientId: string;
  refreshToken: string;
  /** Microsoft replaces the refresh token as it is used. */
  onRefreshToken: (token: string) => Promise<void>;
}

/** Email since the cursor, or since the look-back start without one. Covers every folder, sent email too. */
export async function* readOutlook(login: OutlookLogin, cursor: string, http: Fetch = fetch): AsyncGenerator<MailBatch> {
  const { ok, body } = await post(`${LOGIN}/token`, { client_id: login.clientId, grant_type: "refresh_token", refresh_token: login.refreshToken, scope: SCOPE }, http);
  if (!ok) {
    if (["invalid_grant", "interaction_required"].includes(body.error)) throw new MailSignInError("The Microsoft sign-in has ended.");
    throw new Error(`Couldn't sign in to Outlook: ${why(body)}`);
  }
  if (body.refresh_token) await login.onRefreshToken(body.refresh_token);
  // Times are whole seconds, so the cursor also names the emails already seen in its last second.
  let at = lookbackStart().toISOString();
  let seen: string[] = [];
  try {
    ({ at, seen } = JSON.parse(cursor));
  } catch {}
  const query = new URLSearchParams({
    $filter: `receivedDateTime ge ${at}`,
    $orderby: "receivedDateTime asc",
    $top: String(PAGE),
    $select: "id,internetMessageId,conversationId,subject,from,toRecipients,receivedDateTime,webLink,body,isDraft",
  });
  let next: string | undefined = `${GRAPH}/me/messages?${query}`;
  while (next) {
    const page = await graph(next, body.access_token, http);
    const all: MailMessage[] = (page.value ?? []).filter((m) => !m.isDraft).map(toMessage);
    const messages = all.filter((m) => !seen.includes(m.messageId));
    const last = messages.at(-1)?.receivedAt;
    if (last) {
      seen = [...(last === at ? seen : []), ...messages.filter((m) => m.receivedAt === last).map((m) => m.messageId)];
      at = last;
    }
    yield { messages, cursor: JSON.stringify({ at, seen }) };
    next = page["@odata.nextLink"];
  }
}
