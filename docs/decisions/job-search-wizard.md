# A wizard for the job search settings

**Built:** Settings → Job search opens as a question-by-question wizard while a person's search is blank, and **Walk me through it** runs it again. The setup wizard's Job search step asks the same questions. Location, pay, job type and benefits are now buttons and boxes instead of free text.

**Decisions and why:**
- The resume is read once, on request, to suggest answers. Searches never get it: the saved profile gives them what they need, without sending the whole resume each time.
- The AI suggests only what a resume states (profile, roles, industries, job categories, home area). Pay, benefits and other requirements are always the person's to answer.
- Suggestions fill only empty answers. **Update from resume…** shows them beside existing text to pick from.
- The structured answers are one JSON column, `people.search_criteria`. The old Hard requirements text isn't parsed into it; it stays as **Other requirements** and is sent under the same heading.
- A posting that doesn't mention a must-have benefit is kept with a note to check it, because many postings leave benefits out. Unlisted pay is the person's choice: keep or skip.
- "Category labels" and "Report extras" became **Job categories** and **Also tell me about**, with hints on where each one shows up. Their headings in the search prompt are unchanged, so customized skills still match.

**Turned down:** a "use resume / custom profile" choice that sent the resume with every search.
