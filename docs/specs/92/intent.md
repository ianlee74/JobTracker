# Intent — #92 Preview digest doesn't work

## Summary
Clicking **Preview digest** at the bottom of the jobs list opens a new window that stays blank.
The window should show the email preview: the To/Subject bar, both copy buttons and the rendered
digest. If the email can't be built, it should show the "Can't build the email" page.

## Type and rationale
Bug. The preview feature exists (#8) and is wired end to end: the button, the route, and the
window-open allow-list. It stopped rendering after the Electron port and the window and
navigation rules added for #89.

## Reproduction
As admin, pick a person who has an email address and at least one Interested job (otherwise the
button stays disabled). Click **Preview digest**. A framed 1100×800 window opens and stays blank.

## Likely cause (read from the code, not confirmed by running it)
- `src/renderer/App.tsx` calls `window.open(apiUrl('/api/interested-email/preview?person=N'))`.
- `setWindowOpenHandler` allows it because `isAppWindowUrl` lists that path.
- `did-create-window` then runs `wireContents(child, details.url)` on the new window. That adds a
  `will-navigate` guard which only allows `/` or `/index.html` (`isAllowedMainNavigation`).
- If the child's load of `/api/interested-email/preview` fires `will-navigate`, the guard cancels
  it and passes the URL to `openLink`. `openLink` returns `"allow-app-window"` and does nothing,
  so the window stays blank.
- `?editJob=` windows load `/` or `/index.html`, so they pass the guard. That would explain why
  they still work.

If that's wrong, the next suspects are the inline `<script>` in `previewPage()` running in a
sandboxed child with the preload, and the response headers from the protocol handler.

## Acceptance
- Clicking Preview digest opens a window showing To/Subject, both copy buttons and the digest body.
- If the email can't be built (the person has no email, or no Interested jobs), the window shows
  the "Can't build the email" page, not a blank one.
- It works in the packaged app (jobtracker:// origin) and in dev (Vite origin).
- The main window and editJob windows still can't navigate in place to arbitrary app paths, and
  editJob windows still open.
- A unit test covers the window rule that lets the preview window load.

## Open questions and the answers used
No one answered the open questions on the issue, so the spec uses these **defaults**. They are
not answers from the owner:

| Question | Default used |
|---|---|
| Is the blank window confirmed in the packaged build, dev, or both? | Treat it as both. The fix must work under both origins, and both are checked by hand. |
| Should the preview stay a separate Electron window, or become an in-app page or modal? | Keep it a separate window. That's the smallest fix and keeps today's behaviour. |
| The tooltip still promises "feedback links for the candidate", which `email.ts` no longer adds. Fix the wording? | Yes. Fix the tooltip, and fix the README, which still calls the button "✉ Email Interested". |
