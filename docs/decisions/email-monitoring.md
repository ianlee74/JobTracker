# Employers' emails update jobs, once verified

**Built:** JobTracker reads Gmail and Outlook mailboxes, keeps employers' emails with the jobs they are about, and tags the job with what the latest one says. A confirmation that an application arrived sets `Applied` at once. Everything else waits for **Verify**, which then updates the status.

**Decisions and why:**
- Gmail is read over IMAP with an app password. Google's own API needs a Cloud project, and reading mail through it needs a review of the app or a new sign-in every week.
- Outlook no longer takes passwords for IMAP, so it goes through Microsoft Graph with the device code sign-in. That needs no redirect, so still nothing listens on the network. The client ID is a setting because the app registration belongs to whoever runs JobTracker.
- Only emails that name a tracked company (or come from its domain) and use words about applications reach the AI. The rest of the mailbox is neither stored nor sent.
- An email is untrusted text. The AI can only pick one of six kinds and a job from the list it was given, and the only change made without the person is `new` or `Interested` to `Applied`. A "received" whose wording reads like more than that waits for the person too.
- Statuses only move forward (`EMAIL_KINDS` in `src/shared/email-kinds.ts`), so a backlog can be verified in any order. Each email records the change it made, so a correction can take it back.
- A next step can be an interview or only an online pre-screen, so verifying one asks in the card whether the job stays or moves, and where to. `Interviewing` is only the suggestion. The other kinds have one clear status and don't ask.
- A company is also known by the start of its name ("Rula" for Rula Health), but only when that is all the sender or subject calls it, and without the AI it never settles the job alone. The address of a hiring service such as Ashby or Greenhouse says nothing about the employer, even when that service is a tracked company.
- When the AI says an email names no job at all, it goes to the only job applied to at that company, and a confirmation then counts at once. An email that names a job not on the list still asks.
- An email with an unclear job offers at most eight likely ones: jobs at the company in the sender or subject, else at companies the text names. One is chosen beforehand when the email has its title, or when it is the only one there the person applied to; **Verify** is still theirs to press. A search by company or title covers every other job.
- When no AI provider can answer, the check stops before that email and tries again next time, instead of sorting it by wording and hiding a miss.

**Turned down:** reading mail through Claude's Gmail connector. It works only in Claude sessions, and monitoring has to run without one.
