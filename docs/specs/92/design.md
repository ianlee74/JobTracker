# Design: #92

The fix restores an existing screen. The only new wording is the tooltip and the README.

## Screens and states

### The jobs list (main window, admin only)
The **Preview digest** button at the bottom of the jobs list keeps its eye icon, its label and
its disabled rule: it is disabled unless the person has an Interested job at a company that isn't
flagged.

**Tooltip**
- **Before:** `Preview an email digest of every "Interested" job, with feedback links for the candidate`
- **After:** `Preview an email digest of every "Interested" job, ready to copy into an email`

### The preview window
A separate framed window, 1100×800, with no menu bar. The window title is
`Email preview — <person name>`. This was the intended behaviour all along; it was blank because of
this bug.

**State: preview built**
- A dark bar at the top contains:
  - `To: <email>`, with `Subject: <subject>` below it;
  - the buttons **Copy email (paste into compose window)** and **Copy raw HTML**;
  - a flash message after copying: `✓ Copied — paste into your email compose window` or
    `✓ Raw HTML copied`.
- Below the bar, the rendered digest sits on a white card.
- Links in the digest open in the default browser.

**State: can't build the email**
- A plain page with the heading **Can't build the email** and the reason, for example that the
  person has no email address.

**State: blank.** This state must no longer occur.

## User docs
`README.md`, in the "Interested-jobs digest email" section, replace the "In the app" bullet:

- **Before:** `**In the app:** **✉ Email Interested** opens a preview with **Copy email**, to paste into Gmail or Outlook.`
- **After:** `**In the app:** **Preview digest**, at the bottom of the jobs list (admin only), opens a preview window with **Copy email**, to paste into Gmail or Outlook, and **Copy raw HTML**.`
