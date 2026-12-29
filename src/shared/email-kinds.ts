/**
 * What an employer's email says about an application, and what that does to the job's status.
 * Pure, so the pages can show what verifying an email will do before it is done.
 */
export type EmailKind = "received" | "next_step" | "offer" | "rejected" | "closed" | "other" | "sent";

/** none: nothing to verify. pending: waits for the person. dismissed: not about the job after all. */
export type EmailReview = "none" | "pending" | "verified" | "dismissed";

const OPEN = ["new", "Interested", "Applied", "No Response"];

/** status: what the job becomes. from: the statuses it may move on from, so an old email never moves a job back. */
export const EMAIL_KINDS: Record<EmailKind, { label: string; status: string | null; from: string[] }> = {
  received: { label: "Application received", status: "Applied", from: ["new", "Interested"] },
  next_step: { label: "Next step", status: "Interviewing", from: [...OPEN, "No Longer Available"] },
  offer: { label: "Offer", status: "Offer", from: [...OPEN, "Interviewing", "No Longer Available"] },
  rejected: { label: "Rejected", status: "Rejected", from: [...OPEN, "Interviewing", "Offer", "No Longer Available"] },
  closed: { label: "Position closed", status: "No Longer Available", from: [...OPEN, "Interviewing"] },
  other: { label: "Update", status: null, from: [] },
  sent: { label: "Your email", status: null, from: [] },
};

/** The kinds an incoming email can be, in the order the pickers show them. */
export const INCOMING_KINDS = (Object.keys(EMAIL_KINDS) as EmailKind[]).filter((k): boolean => k !== "sent");

export const isIncomingKind = (kind: unknown): kind is EmailKind => INCOMING_KINDS.includes(kind as EmailKind);

/** A next step can be an interview or only an online pre-screen, so the person says where the job goes. */
export const asksStatus = (kind: EmailKind): boolean => kind === "next_step";

/** The status an email of this kind moves a job to, or null when the job stays as it is. */
export function statusFor(kind: EmailKind, current: string): string | null {
  const k = EMAIL_KINDS[kind];
  return k?.status && k.from.includes(current) ? k.status : null;
}
