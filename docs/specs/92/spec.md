---
issue: 92
type: Bug
risk: medium
files_touched:
  - src/main/window-rules.ts
  - src/main/index.ts
  - test/ui-chrome.test.ts
  - src/renderer/App.tsx
  - README.md
  - docs/decisions/0092-preview-digest-window.md
---

# Spec: #92 Preview digest doesn't work

## Goal
**Preview digest** opens a window that shows the email preview, or the "Can't build the email"
page, instead of a blank window. The navigation guards from #89 keep protecting the main window
and editJob windows.

## Scope
- **Confirm the cause first.** Run the app and see why the child window is blank (plan step 1).
  The diagnosis below comes from reading the code and hasn't been confirmed.
- **Expected fix, if the `will-navigate` guard is the cause:**
  - Add a pure rule to `src/main/window-rules.ts`: `isAllowedNavigation(url, homeUrl, appOrigins)`.
  - Use it in `wireContents`'s `will-navigate` handler in `src/main/index.ts`, in place of the
    direct `isAllowedMainNavigation` call.
- Unit tests for the new rule in `test/ui-chrome.test.ts`.
- **Tooltip.** Correct the Preview digest button tooltip in `src/renderer/App.tsx`.
- **README.** Correct the button name and wording in `README.md`, in the "Interested-jobs digest
  email" section.
- **Decision record.** Add a short record, `docs/decisions/0092-preview-digest-window.md`: what was
  wrong, the rule, and why it stays narrow.

## Non-goals
- Turning the preview into an in-app page or modal. It stays a separate Electron window.
- Changing what the email says (`src/core/email.ts`, `composeInterestedEmail`) or the preview
  page's look.
- Loosening `isAllowedMainNavigation` or `isAppWindowUrl`. Their behaviour and their existing tests
  stay as they are.
- Sending email.

## Behaviour

### The new rule
`isAllowedNavigation(url, homeUrl, appOrigins)` returns true when either of these holds:
1. `isAllowedMainNavigation(url, appOrigins)` is true (today's rule: the app document, `/` or
   `/index.html`, with any query); or
2. `isAppWindowUrl(homeUrl, appOrigins)` is true, and `url` is the same page as `homeUrl`.

"The same page" means both parse as URLs with the same protocol + host (lower-cased, as in
`originKey`), the same path (empty counts as `/`) and the same query string. The hash is ignored.
Compare the parsed parts, not the raw strings: `details.url` and the URL that `will-navigate` sees
may differ in trivial ways, such as a trailing `/` on an empty path.

The rule is otherwise false, and so is any URL that doesn't parse.

Effect:
- **Preview window** (home is `/api/interested-email/preview?person=N`):
  - Can load and reload exactly that URL.
  - Can still load `/` or `/index.html`. That's today's rule and it does no harm.
  - Can't navigate in place to any other app path, another person's preview, or `/api/document`.
    Those still go to `openLink`.
- **Main window** (home is the app document):
  - `isAppWindowUrl(home)` is false, so clause 2 never applies and nothing changes.
- **editJob window** (home is `/?editJob=N` or `/index.html?editJob=N`):
  - Clause 2 only re-allows its own home URL, which clause 1 already allows. Nothing changes.

### Wiring
In `wireContents(w, homeUrl)`, the `will-navigate` handler becomes:

```ts
if (isAllowedNavigation(url, homeUrl, appOrigins)) return;
e.preventDefault();
void openLink(url, w);
```

Nothing else in `wireContents` changes: the open handler, crash recovery, unload prompt and F11.

### Tooltip
The `title` on the Preview digest button changes:
- **From:** `Preview an email digest of every "Interested" job, with feedback links for the candidate`
- **To:** `Preview an email digest of every "Interested" job, ready to copy into an email`

The button label ("Preview digest"), its icon and the disabled rule don't change.

### If the guard turns out not to be the cause
Plan step 1 decides this. If `will-navigate` doesn't fire, or isn't cancelled, for the child's
first load, the guard change is not the fix. Investigate in this order:
1. **The inline `<script>` in `previewPage()`** (`src/main/router.ts`) running in the sandboxed
   child with the preload. Check the child's DevTools console for errors.
2. **The protocol handler's response** for `/api/...` (`src/main/protocol.ts`): status, headers,
   and whether the `Access-Control-Allow-Origin` header or the `Content-Type` is lost.

Fix whichever is the cause, and keep the acceptance criteria and tests below. Add the new rule only
if the guard is involved. Record what was found in the decision record.

## Edge cases
- **Email can't be built.** The person has no email address, or all their Interested jobs belong to
  flagged companies. The route returns a 400 HTML page.
  - The window must show "Can't build the email" with the message.
  - It must not start the `did-fail-load` reload loop. A 400 response with a body is not a load
    failure, but confirm this by hand.
- **Links inside the digest.** Job postings in the digest are http(s) links, and there may be
  mailto links. They still open in the default browser or mail app, through the open handler or
  `will-navigate` → `openLink`, and never in the preview window.
- **Reload.** Ctrl+R, or `location.reload()`, in the preview window reloads the preview, not a
  blank page.
- **Crash recovery.** `recover()` reloads `homeUrl` with `loadURL`, which doesn't fire
  `will-navigate`. That's unchanged.
- **Dev.**
  - `apiUrl` gives `jobtracker://app/...` even when the opener is the Vite origin, so the home URL
    is on `jobtracker://app`.
  - The rule must also accept a Vite-origin home URL, because `appOrigins` includes it.
- **Several preview windows**, for different people: each window may only load its own home URL.
- **A home URL that doesn't parse**, or a foreign home URL: clause 2 is false.

## Tests

### Unit tests (`test/ui-chrome.test.ts`, new `test('isAllowedNavigation', …)`)
`ORIGINS = ['jobtracker://app', 'http://localhost:5173']`, `P = 'jobtracker://app/api/interested-email/preview?person=1'`.

| `url` | `homeUrl` | Expected |
|---|---|---|
| `P` | `P` | true |
| `P + '#x'` | `P` | true (hash ignored) |
| `'JOBTRACKER://APP/api/interested-email/preview?person=1'` | `P` | true (scheme and host case-insensitive) |
| `'jobtracker://app/api/interested-email/preview?person=2'` | `P` | false (another person) |
| `'jobtracker://app/api/document?job=1&kind=resume'` | `P` | false |
| `'jobtracker://app/foo'` | `P` | false |
| `'jobtracker://app/'` | `P` | true (today's rule) |
| `P` | `'jobtracker://app/'` | false (the main window can't load the preview in place) |
| `P` | `'jobtracker://app/index.html?editJob=5'` | false (an editJob window can't) |
| `'jobtracker://app/index.html?editJob=5'` | `'jobtracker://app/index.html?editJob=5'` | true |
| `'jobtracker://app/www.acme.com/job'` | `'jobtracker://app/'` | false |
| `'http://localhost:5173/api/interested-email/preview?person=1'` | the same | true (dev origin) |
| `'https://evil.example/api/interested-email/preview?person=1'` | the same | false (not an app origin) |
| `'jobtracker://other/api/interested-email/preview?person=1'` | the same | false |
| `'not a url'` | `P` | false |
| `P` | `'not a url'` | false |

The existing `isAppWindowUrl` and `isAllowedMainNavigation` tests stay unchanged and must still pass.

### Commands
`npm test` (vitest) and `npm run typecheck` pass.

### Manual checks (`npm run dev` and a packaged build, `npm run build` plus the packaging script)
1. As admin, choose a person with an email address and Interested jobs, then click **Preview
   digest**. The window shows To/Subject, **Copy email (paste into compose window)**, **Copy raw
   HTML** and the digest body.
2. Click **Copy email**. "✓ Copied" flashes, and pasting into Gmail or Outlook gives the formatted
   digest.
3. Press Ctrl+R in the preview. It reloads the preview.
4. Click a job link in the digest. It opens in the default browser, and the preview stays as it was.
5. Make the email impossible to build: clear the person's email address in Settings, then click
   **Preview digest**. The button's disabled rule only looks at jobs, so it stays enabled. The
   window shows "Can't build the email", and there's no reload loop or error dialog.
6. Click ✎ on a job. The editJob window still opens and works.
7. The main window still refuses in-place navigation to an app sub-path. For example, run
   `location.href = '/foo'` in DevTools: it's blocked, as today.
8. Hover the button. The tooltip shows the new wording.

## Risks
- **Unconfirmed diagnosis.** The cause comes from reading the code. If Electron doesn't emit
  `will-navigate` for a `window.open` child's first load, the guard change won't fix anything.
  Step 1 of the plan confirms the cause before anything is built, and there's a fallback path.
- **Loosening a navigation guard.** Clause 2 is limited to the window's own home URL, and only when
  that URL is already on the app-window allow-list. So no window gains a destination it couldn't
  already be opened at. The unit tests pin the cases that must stay blocked.
- **The 400 error page and `did-fail-load`.** If Electron treats the 400 response as a failed load,
  the error case loops and then shows the "stopped responding" dialog. Manual check 5 covers this.
  If it happens, return the error page with status 200, or skip recovery for HTTP errors.
