---
issue: 98
type: Feature
risk: low
files_touched:
  - src/renderer/JobTable.tsx
  - test/docs.test.ts
  - README.md
---

# Spec — #98 View documents

## Goal
A job's resume or cover letter can be opened straight from its document menu in the OS default
app (Word for .docx, the default viewer or editor for .pdf/.md/.txt), with no Save dialog.

## Scope
- `DocMenu` in `src/renderer/JobTable.tsx` (around line 413) gets an **Open** item as its first
  entry, above **Download**. `DocLinks` renders `DocMenu` in both the table view and the job
  browser's Documents tab, so both get the item from this one change.
- The comment above `DocMenu` (lines 408–412) is rewritten. It now describes Open as well as
  Download and drops the "deliberately no Open" reasoning.
- A unit test pins the two document URLs the menu depends on.
- The README's "Tailored resumes & cover letters" section gets one line describing the document
  menu.

## Non-goals
- No change to what clicking the document name does: it still opens the menu (open question 1).
- No "Show in folder" item (open question 2; a possible follow-up using `shell.showItemInFolder`).
- No in-app preview (open question 3).
- No main-process changes. `openLink`, `resolveDocument` and `window-rules.ts` already handle a
  document URL without `download=1`. The Interviews page already relies on this.
- No change to the 📎 upload menu (`UploadDocButton`) or the Interviews page links.

## Behaviour
- Menu items, in order: **Open**, **Download**, **Upload replacement…**, **Delete**.
- Open is an `<a className="doc-menu-item">` with `href={documentUrl(job.id, kind)}` (no third
  argument, so no `download=1`) and `onClick={closeMenu}`, built the same way as the Download
  link. Use no `target` attribute and no `download` attribute.
- On click, the renderer tries an in-place navigation to `jobtracker://app/api/document?job=…&kind=…`.
  `will-navigate` rejects it (`isAllowedNavigation` allows only `/` and `/index.html`), calls
  `preventDefault`, and passes the URL to `openLink`. `openLink` then:
  - calls `resolveDocument(searchParams)`. On error it shows the "Can't open the document"
    dialog with the error text;
  - otherwise calls `shell.openPath(file)`. If that returns an error string (for example, no app
    is associated with the extension), it shows the "Can't open the document" dialog with it.
- The window stays on the current page. No blank window or browser tab opens, and the menu
  closes.
- Download is unchanged: a Save dialog that defaults to the Downloads folder.

## Edge cases
- **Generated vs uploaded document:** `resolveDocument` (`src/main/router.ts:109`) resolves
  both, so Open behaves the same for each.
- **File deleted or moved outside the app:** `resolveDocument` returns an error, and the dialog
  shows it.
- **Extension with no default app:** `shell.openPath` returns an error, and the dialog shows it.
- **Ctrl/Shift/middle click on Open:** Electron sends this to `setWindowOpenHandler`. That URL
  is not an app-window URL (`isAppWindowUrl` is false for `/api/document`), so it goes to
  `openLink` and the open is denied. The result is the same as a normal click.
- **Document already open in Word:** the OS app decides; usually it focuses the open copy.
- **Dev mode (Vite origin):** `openLink` already accepts the dev renderer origin, so Open works
  the same way there.

## Tests
- `test/docs.test.ts`: a new `documentUrl` test asserts:
  - `documentUrl(7, 'resume')` equals `apiUrl('/api/document?job=7&kind=resume')` and does not
    contain `download=1` (this is the Open URL);
  - `documentUrl(7, 'cover_letter', true)` ends with `&download=1` (the Download URL is
    unchanged).
- Existing `test/ui-chrome.test.ts` assertions (lines 85 and 112) already pin that a
  non-download `/api/document` URL is neither an app-window URL nor an allowed in-place
  navigation, so it always reaches `openLink`. They must still pass.
- `npm test` passes, and `npm run typecheck` passes if the project has that script.
- Manual check in the app, in both the table view and the job browser's Documents tab:
  1. Open on a generated .docx opens Word, and the menu closes. No new window appears.
  2. Open on an uploaded .pdf or .md opens its default app.
  3. Rename the file on disk, then click Open: the "Can't open the document" dialog appears.
  4. Download still shows the Save dialog.

## Risks
- **Low overall.** The change is one renderer element on a path the Interviews page already
  uses.
- If a future change to `window-rules.ts` let `/api/document` navigate in place, Open would load
  the raw file into the main window. The existing window-rules tests guard against this.
- There is no React component test harness, so the menu itself is checked by hand. The unit
  test only pins the URLs.
