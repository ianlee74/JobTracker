# Emailed security codes are entered by the assistant

**Built:** Some application forms email the applicant a code after Submit (Greenhouse: "Security code for your application to Stripe") and take the application only once it is entered. The `get_security_code` tool waits for that email in the person's connected mailboxes, and the assistant enters the code and submits again. It submits one application at a time per company.

**Decisions and why:**
- The email names the company, never the job. So matching is by order: JobTracker notes when Claude presses Submit, and only a code that came after that counts. The tool's `requested_at` is overwritten with that time, since Claude can only guess it.
- One at a time is enforced in the app (`submitRefusal` in `assistant-session.ts`), not only asked for in the prompt: pressing Submit for a second job at the same company is refused until the first one's outcome is recorded, or its approval has ended.
- A code given for one job is never given for another. When it isn't known when Submit was pressed (the person did it) and several codes and several open applications at the company exist, the tool says so instead of guessing.
- The person's approval to submit covers the second press that the code needs. If they pressed Submit themself, Claude only enters the code.
- Codes are recognized by wording, without the AI, and only in emails about an application. Emails about signing in, passwords or two-factor codes are never read out to Claude.
- The tool reads the mailbox itself instead of waiting for the monitor, which runs every 5 to 60 minutes. It keeps its own place in the mailbox, so the monitor misses nothing. The monitor keeps code emails without asking to verify them, and the Emails page shows the code with a copy button (for 30 minutes also under To verify).
- The assistant's MCP server must run with the window's Electron profile (`JOBTRACKER_PROFILE`, set by `selfEnv`). Chromium keeps the key that secrets.json is encrypted with there. With a profile of its own, the server found every saved sign-in and API key "missing".
- One call waits at most 45 seconds, below the time limits MCP clients put on a tool.
