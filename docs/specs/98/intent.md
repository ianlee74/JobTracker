# Intent — #98 View documents

Source: the `sdlc:intent` comment on issue #98. Nobody has answered its open questions yet, so
the spec uses the defaults recorded below. The owner can override them when reviewing the spec.

## Summary
Add an **Open** (view) action for the documents attached to a job: the tailored resume and
cover letter, whether generated or uploaded. Right now each document's menu only offers
Download, Upload replacement and Delete, so to look at a document you have to save a copy first.

## Type and rationale
Feature: it adds a new user action. The current behaviour was a deliberate choice. Commit
f45631a removed "Open" because, in the old web-server version, browsers couldn't display .docx
and opening it server-side wasn't safe for LAN users. That reason no longer applies now that
JobTracker is an Electron desktop app.

## Goal
From a job's document control, open the file directly in its default app (Word for .docx, an
editor or viewer for .md/.pdf) with no Save dialog. Most of the plumbing exists already. In the
main process, `openLink` handles `/api/document` links: with `download=1` it shows a Save
dialog, and without it it calls `shell.openPath` on the resolved file. The Interviews page
already links documents without `download`. `DocMenu` only ever builds the download URL, and its
comment still explains why "Open" was left out.

## Affected areas
- `src/renderer/JobTable.tsx`: `DocMenu` / `DocLinks`, used in the job table and the job browser's Documents tab
- `src/renderer/api.ts`: `documentUrl` (already supports the non-download URL)
- `src/main/index.ts`: `openLink` (already opens the file with `shell.openPath`)
- `src/main/router.ts`: `resolveDocument`
- `src/main/window-rules.ts`: decides which links open app windows and which go to `openLink`

## Acceptance
- Each document's menu (job table and job browser Documents tab) has an "Open" item that opens
  the file in the OS default app. Download still works as before.
- Open works for generated and uploaded documents of any accepted type.
- A missing or unreadable file shows the existing "Can't open the document" dialog. It never
  fails silently.
- No blank app window or stray browser tab opens.
- The outdated "deliberately no Open" comment is updated.

## Open questions and the defaults used
1. *Should "Open" be the default action when the document name is clicked?*
   **Default: no.** Clicking the name still opens the menu, as with the other menus, and Open is
   the menu's first item.
2. *Is a "Show in folder" option wanted too?*
   **Default: out of scope.** It could be a follow-up using `shell.showItemInFolder`.
3. *Does "view" mean the external app or an in-app preview?*
   **Default: the external app.** The document opens in the OS default app. There is no in-app
   preview.
