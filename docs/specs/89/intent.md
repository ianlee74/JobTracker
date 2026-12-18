# Intent — #89 UI Changes

Agreed intent, taken from the issue's intent comment (`<!-- sdlc:intent -->`). Nobody has answered
its open questions yet, so the assumptions below stand in for the answers. The owner can overrule
any of them in review. None of them blocks the build.

## Summary
Three UI changes to the Electron desktop app:
1. Build out the custom title bar with app controls: a hamburger menu, a rail-collapse toggle, the
   person selector, a settings gear and a full-screen toggle. Remove Settings and the person
   selector from the left rail.
2. Turn Settings into a full-window page. Its own section list sits on the left, a back button at
   the top left, and each section has a page of its own.
3. Fix the bug where picking "Job #123" in the job detail ⋯ menu leaves a blank window that can
   only be closed by killing the app.

## Type
Feature (items 1 and 2), with one bug (item 3).

## Problem or goal
- **Goal:** navigation, the person selector and Settings move up into the title bar, styled like
  the owner's "Dr. Skilz" app. The rail can collapse to icons only. Settings becomes a page with
  sub-pages instead of one long form of cards.
- **Bug repro:** open a job → click ⋯ (top right of the detail header) → click "Job #123" → blank
  window with no way out.
- **Likely cause (not confirmed):** the menu row is a plain `<span>` with no click handler
  (`src/renderer/JobBrowser.tsx:160`). There is no React error boundary (`src/renderer/main.tsx`),
  and the window has no Windows frame (`titleBarStyle: "hidden"`). So any crash or bad navigation
  blanks the whole page, including the page-drawn title bar and its Close button. Full screen has
  the same trap: `TitleBar` returns null there, and nothing in the app leaves full screen.

## Affected areas
- `src/renderer/TitleBar.tsx`, `src/renderer/titlebar.css`, `src/renderer/main.tsx`
- `src/renderer/App.tsx`: the rail, the `rail-foot` Settings button and person `<select>`, the
  `mobile-bar` hamburger, `navigate`/`confirmLeaveSettings`
- `src/renderer/SettingsPage.tsx`, `AppSettings.tsx`, `SearchSettings.tsx`, `jobs.css`,
  `styles.css`
- `src/renderer/JobBrowser.tsx` (the job ⋯ menu)
- `src/main/index.ts`, `src/preload/index.ts`, `src/renderer/desktop.ts` (window ops; there is
  no full-screen op yet)
- `docs/decisions/0077-refactor-settings-page.md`

## Acceptance
- The title bar shows a hamburger, a rail-collapse toggle, the person selector, a gear and a
  full-screen toggle, plus the existing minimize, maximize and close buttons. The rail no longer
  has Settings or the person selector.
- The collapsed rail shows icons only, with tooltips.
- Settings fills the window: a back button at the top left, the section list on the left, one
  section per page. The unsaved-changes guard still works.
- No ⋯ menu item ever blanks the window. A render error shows a screen the user can recover from,
  and the user can always close the window or leave full screen.

## Assumptions in place of answers to the open questions
| Open question | Assumption used by the spec |
|---|---|
| What does "Dr. Skilz" look like? | Unknown. The spec keeps the existing dark title bar (`titlebar.css`) and adds the controls in a VS Code-like layout: app controls on the left, person and gear on the right next to the window buttons. Restyling to match screenshots later is a CSS-only follow-up. |
| The window is already frameless. Redesign the bar, or something else? | The window is already frameless (`src/main/index.ts:162`), so the work extends `TitleBar.tsx`. Nothing changes in the OS frame. |
| What does the hamburger open? | At ≤1130px it opens the rail as a drawer, replacing today's `.mobile-bar` hamburger. On wider windows it hides and shows the whole rail. |
| Should the rail and full-screen state persist? | The rail state (shown, icons only or hidden) persists in `localStorage`. Full screen does not persist. |
| Should "Job #123" do something? | It becomes a "Copy job number" button that copies `123` to the clipboard and shows "Copied". |
| Should the gear stay admin-only? | The question is moot: `isAdmin` is always `true` in the desktop app (`App.tsx:242`), so the gear is always shown. |
