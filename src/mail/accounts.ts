import { readConfig } from "../core/config.js";

/** The name a mailbox's password or sign-in has in secrets.json. By address, not account id: another data folder's accounts (import) have other ids. */
export const mailSecretName = (provider: string, address: string) => `mail:${provider}:${address}`;

/** The app registration Outlook sign-ins go through: Settings → Email, or the environment. */
export function microsoftClientId(): string {
  return String(readConfig().microsoftClientId || process.env.JOBTRACKER_MICROSOFT_CLIENT_ID || "").trim();
}
