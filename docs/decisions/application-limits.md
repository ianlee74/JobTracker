# Limits on open applications

**Built:** a company can have a most-open-applications limit. While a person has that many open there, job searches skip the company. When a site refuses an application over the limit, Claude records it (`finish_application`, `limit_reached`) and the limit is saved without asking.

**Decisions and why:**
- The limit is the company's, shared. The count is per person: their jobs there in Applied, No Response, Interviewing or Offer. No Response counts because the employer hasn't closed it; mark it Withdrew or Rejected to free the slot.
- `company_flags.other_applications` counts open applications that aren't tracked. Without it, a refusal while JobTracker knows of fewer than the limit would leave the company looking open, and searches would keep finding jobs that can't be applied for.
- A refusal that states no number uses the saved limit, else the number open now (at least 1).
- Like favorites, the skip list is rendered into the person section, so it reaches customized skills and `get_search_config` callers. `add_jobs` enforces it in code. Outside a search run, `include_at_application_limit` overrides it for a job the person asks for.
- A refused job keeps its status and leaves the queue as skipped, along with jobs still queued at that company. - At the limit, the company's other jobs can't be ticked, and New and Interested ones show a warning. `applyRefusal` and `generateJobDocuments` check the limit themselves, so the queue, the Apply tab, MCP tools and automatic documents all stop. There is no override except changing the limit on the company's page.
- An application already started may have been submitted, so the limit ends it only when Claude takes it up or records it as ready, not whenever the queue is read.
- Filled-in forms waiting for Submit count against the limit when Claude picks the next job. Otherwise it would fill in forms that the earlier ones leave no room for.
