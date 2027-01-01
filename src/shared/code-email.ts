import type { MailMessage } from '../mail/types.js';

// Emails that give a code to enter on an application form. Never one for signing in or a password.

const NAMED = /\b(?:security|verification|confirmation|one[- ]time) (?:pass)?code\b/i;
const SIGN_IN = /\b(?:sign|log)(?:ing)?[- ]?in(?:to)?\b|\bpassword\b|\btwo[- ]factor\b|\b2fa\b|\bauthenticat/i;
const TOKEN = '(\\d{3}[ -]\\d{3}|[A-Za-z0-9]{4,10})';

/** Codes have digits, or are capitals or mixed case throughout; words aren't. */
const looksLikeCode = (s: string) => /^\d{3}[ -]\d{3}$/.test(s) || (/\d/.test(s) ? true : /^[A-Z]{5,}$/.test(s) || /[a-z][A-Z]/.test(s));

/** The code an email gives for an application, or null when it isn't such an email. */
export function securityCode(m: Pick<MailMessage, 'subject' | 'body'>): string | null {
  const text = `${m.subject}\n${m.body}`;
  if (!NAMED.test(text) || !/\bappl(?:y|ying|ication)\b/i.test(text) || SIGN_IN.test(text)) return null;
  const body = m.body.replace(/https?:\/\/\S+/g, ' ');
  const found = [
    // "... code ...: 12345678", on the same line or a later one; "your code is 12345678"
    ...body.matchAll(new RegExp(`\\bcode\\b[^:\\n]{0,100}(?::|\\bis\\b:?)\\s*${TOKEN}(?![A-Za-z0-9])`, 'gi')),
    // alone on its line
    ...body.matchAll(new RegExp(`^[ \\t*]*${TOKEN}[ \\t*]*$`, 'gm')),
  ].map((x) => x[1]!).find(looksLikeCode);
  return found ? found.replace(/[ -]/g, '') : null;
}

/** Whether an email only delivers a code, so it is no news about the job. */
export const isCodeEmail = (m: Pick<MailMessage, 'subject' | 'body'>) => NAMED.test(m.subject) && securityCode(m) !== null;
