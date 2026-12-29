# Favorite companies are searched first

**Built:** the "Companies to check" search field is gone. A person's favorite companies (★) now do its job: every search checks them, using their saved job boards, before its general search, and reports how each one went.

**Decisions and why:**
- The favorites list and its rules are rendered into the person section (`renderPersonSection`), not left only to the skill, so they reach a run with a customized skill and `get_search_config` callers.
- The order is an instruction to the AI, not enforced by code. The report's per-company result (checked, couldn't be read, not reached) is what makes a miss visible.
- On upgrade, companies named in the old field are added if missing and become favorites. "Not interested" wins over the old list. Lines that say more than names move to Special instructions, and the original text is kept in the `migration.companies_to_check` settings row. The `search_companies` column stays, blank.

**Turned down:** opening every saved board of every company on each run, which could use up the run's time limit.
