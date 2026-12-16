# Design — #74

## Screen: job detail (Jobs page, split view and mobile detail)

Order of the detail column after the change:

```
[logo] Company  🔗 ☆                     [Status ▾] ✎ ⋯
Job title (serif heading, still a link)
┌──────────────────────┬──────────────────────┐
│ Salary   $180k–$220k │ Level    Senior ▾    │
├──────────────────────┼──────────────────────┤
│ Category Engineering │ Found    3 days ago  │
└──────────────────────┴──────────────────────┘
[ 🔗 View job posting & apply ↗ ]        ← new
 Overview | Documents | Interviews
 …tab panel…
```

### States
| State | What shows |
|---|---|
| Job has a URL (http/https) | Outlined button **"View job posting & apply ↗"** with the link icon. Tooltip: *"Open the original job posting to read the full description or apply"*. Opens in a new tab. |
| Job has a local/uploaded posting (`file:`) | Same button. The href goes through `/api/local-file`. |
| Job has no URL | No button. Facts are followed directly by the tabs. |
| Hover / keyboard focus | Filled primary background, white text, focus ring on `:focus-visible`. |
| Any tab selected | Button stays visible (it sits above the tabs). |
| Width ≤820px (mobile detail, after "Back to jobs") | Button is full-width with the label centred. |

### Labels
- Button: `View job posting & apply ↗`
- Tooltip (`title`): `Open the original job posting to read the full description or apply`
- Unchanged: title link, link-icon tooltip "Open job posting", ⋯ menu item "Open posting".

## Not changed
The table view (toggle in the results bar), the company page and the Interviews page keep their
current posting links.

## User docs
`README.md` → "Running the web UI": add one sentence saying that the job detail view has a
**View job posting & apply ↗** button under the salary/level/category facts that opens the
original posting in a new tab.
