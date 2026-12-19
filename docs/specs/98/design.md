# Design — #98 View documents

## Where
The document control appears in two places, and both render the same `DocMenu`:
- **Table view:** the documents cell of a job row.
- **Job browser:** the job's **Documents** tab.

## The document menu
Clicking a document's name (for example "Resume ▾") opens the menu, as it does today. The menu
now reads:

| Item | What it does |
|---|---|
| **Open** | Opens the file in its default app (Word for .docx, the PDF viewer for .pdf, …). No dialog. |
| **Download** | Unchanged: a Save dialog that defaults to the Downloads folder. |
| **Upload replacement…** | Unchanged. |
| **Delete** | Unchanged (red, with a confirmation). |

Open uses the existing `doc-menu-item` style, so no CSS changes are needed.

## States
- **Menu closed:** unchanged.
- **Menu open:** the four items above, with Open first.
- **After Open:** the menu closes and the file opens in its own app. The JobTracker window stays
  on the same page.
- **Error:** the existing native dialog, titled **"Can't open the document"**, shows the reason
  (the file is missing, or no app can open it). An `.html` upload opens in the default browser.

## User docs
In `README.md`, "Tailored resumes & cover letters", add after the 📎 paragraph:

> Click a document's name for its menu: **Open** shows it in its default app (Word for .docx),
> **Download** saves a copy, and you can also upload a replacement or delete it.
