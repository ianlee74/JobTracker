# Analyze the job search settings

**Built:** **Analyze** on Settings → Job search has the AI read all the answers together with the resume and list what conflicts. Each recommendation shows the change before and after, with a button for each way to settle it.

**Decisions and why:**
- A conflict often has two right answers (allow on-site work, or drop the on-site role), so a recommendation can have up to three buttons, plus **Keep as is**.
- A change is a small edit, not a new version of the whole answer. Two recommendations about one answer can then both be used.
- Buttons change the form, not the saved settings, like the page's other AI helpers. **Discard** undoes them.
- An option that doesn't fit the answers in full is dropped. A structured answer the user has changed since the analysis isn't overwritten.
- The resume is never edited. When it is what needs fixing, the recommendation says so and has no change button.
- The list is on the page, not in a dialog, so answers can be edited by hand with it open.
- With no resume chosen, only the answers are checked, and the page says so.
