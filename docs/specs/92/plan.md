# Plan: #92

1. **Confirm the cause.** In `src/main/index.ts`, add a temporary `console.log` in `wireContents`'s
   `will-navigate` handler that prints `url`, `homeUrl` and whether it is allowed. Run `npm run dev`
   and click **Preview digest**. Open DevTools on the child window (Ctrl+Shift+I) and note any
   console errors.
   - **If** `will-navigate` fires for the preview URL and is cancelled, the guard is the cause.
     Carry on with step 2.
   - **If not,** follow "If the guard turns out not to be the cause" in `spec.md`. Investigate the
     inline script, then the protocol response. Fix that, skip steps 2 and 3, and go to step 4.
   - Remove the temporary log before committing.

   *Check:* you know why the window is blank, and the decision record (step 6) can say so.

2. **Add the rule and its tests.**
   - In `src/main/window-rules.ts`, add an exported, pure function
     `isAllowedNavigation(url, homeUrl, appOrigins)`, as described in `spec.md`. Compare parsed
     URLs: the `originKey`, the path from `pathOf`, and the `search`; ignore the hash. Reuse
     `appUrl`, `isAllowedMainNavigation` and `isAppWindowUrl`, and leave those three unchanged.
   - Add a doc comment explaining why a window may reload its own home URL.
   - In `test/ui-chrome.test.ts`, import the function and add `test('isAllowedNavigation', …)`
     with every row from the spec's table.

   *Check:* `npm test` passes, including the unchanged `isAppWindowUrl` and
   `isAllowedMainNavigation` tests.

3. **Use the rule.** In `src/main/index.ts`, import `isAllowedNavigation` and use it in the
   `will-navigate` handler: `isAllowedNavigation(url, homeUrl, appOrigins)`. Update the comment
   above the handler: a window loads the app's document, or reloads the page it was opened on.

   *Check:* `npm run typecheck` passes. In `npm run dev`, manual checks 1–4 and 6–7 from `spec.md`
   pass.

4. **Error page.** Run manual check 5, the "Can't build the email" page. If it triggers the reload
   loop, change the code as described under Risks in `spec.md`.

   *Check:* manual check 5 passes in dev.

5. **Tooltip and README.**
   - In `src/renderer/App.tsx`, on the Preview digest button, change the `title` to
     `Preview an email digest of every "Interested" job, ready to copy into an email`.
   - In `README.md`, in "Interested-jobs digest email", replace the "In the app" bullet with the
     text in `design.md`.

   *Check:* manual check 8 passes, and the README reads correctly.

6. **Decision record.** Create `docs/decisions/0092-preview-digest-window.md`, following the format
   of the earlier records in that folder. Cover:
   - the cause found in step 1;
   - the rule, and why it is limited to the window's own home URL;
   - the defaults used for the unanswered open questions: a separate window, and the tooltip fixed.

   *Check:* the file exists and matches what was built.

7. **Packaged check.** Build and package the app (`npm run build`, then the packaging script). In
   the packaged app, run manual checks 1, 5 and 6.

   *Check:* all three pass under the `jobtracker://app` origin. If packaging can't run in your
   environment, say so in the PR.
