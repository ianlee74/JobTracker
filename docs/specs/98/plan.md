# Plan — #98 View documents

1. **Pin the document URLs** in `test/docs.test.ts`. Import `documentUrl` from
   `../src/renderer/api.js` and `apiUrl` from `../src/renderer/desktop.js`. Add a
   `documentUrl` test: the URL without the download flag equals
   `apiUrl('/api/document?job=7&kind=resume')` and has no `download=1`, and the URL with the flag
   ends with `&download=1`.
   *Check:* `npm test` passes. The test passes before the UI change too, since it pins behaviour
   that already exists.

2. **Add the Open item** in `src/renderer/JobTable.tsx` (`DocMenu`, around line 426). Insert
   `<a className="doc-menu-item" href={documentUrl(job.id, kind)} onClick={closeMenu}>Open</a>`
   directly above the Download link.
   *Check:* `npm run typecheck` and `npm test` pass.

3. **Rewrite the comment** above `DocMenu` (lines 408–412). Say that clicking the name opens a
   menu with Open (the file in its default app), Download (a Save dialog), Upload replacement
   and Delete, and that both links go to `openLink` in the main process. Drop the "deliberately
   no Open" paragraph.
   *Check:* read the diff; the comment matches the code.

4. **Document it** in `README.md`, in "Tailored resumes & cover letters" after the 📎 paragraph
   (around line 192). Add one sentence: "Click a document's name for its menu: **Open** shows it
   in its default app (Word for .docx), **Download** saves a copy, and you can also upload a
   replacement or delete it."
   *Check:* `npm test` still passes, in case `docs.test.ts` or another test reads the README.

5. **Write the decision record** `docs/decisions/0098-open-documents.md`, in the format of
   `0092-preview-digest-window.md` (Built / Decisions and why / Turned down / Known gaps). Cover:
   Open restored, since f45631a's web-server reasons no longer apply; the open questions
   defaulted (menu item, no Show in folder, external app); and which manual checks were run.
   *Check:* `npm run typecheck`, `npm test` and `npm run build` pass.

6. **Manual check** in `npm run dev` (or the built app), in both the table view and the job
   browser's Documents tab: Open on a generated .docx, Open on an uploaded .pdf/.md, Open after
   renaming the file on disk (the error dialog appears), and Download (the Save dialog appears).
   No blank window should appear at any point.
