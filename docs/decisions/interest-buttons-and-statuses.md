# Interest buttons, and one status for passing on a job

**Built:** a job's header has Interested and Not interested buttons while the person is deciding. Not interested asks for reasons, several at a time. "Not Moving Forward" became part of "Not Interested", and the status drop-down moved under the title.

**Decisions and why:**
- Reasons stay in `jobs.rejection_reason`, one per line, so every existing single reason is already valid.
- The status move in `core/db.ts` runs on any start that finds "Not Moving Forward", not once. An older copy of the app or its MCP server can still write it to the same file. It backs up first, and removes the history rows its own rename triggers, so no job looks changed on that day.
- Every MCP status input still accepts "Not Moving Forward", because installed search skills and prompts use it.
- "Duplicate Job Post" is shown with the reasons but saves the existing `Duplicate` status. It says nothing about the person's taste, so it stays out of analytics and of what searches learn.
- The missing-skills choices come from `jobs.posting_skills`, filled by what already reads a posting (a search, Summarize). Old postings aren't read in bulk; a button reads one on request.

**Turned down:** showing the reasons in a dialog (the app asks in the page), and keeping "Not Moving Forward" for jobs passed on after applying (the application dates already show that).
