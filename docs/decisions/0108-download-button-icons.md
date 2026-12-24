# 0108 — Platform icons on the site's download buttons (#108)

**Built:** in `site/index.html`, all four download buttons (hero and "Install JobTracker") show their platform's logo to the left of the text. The logos are two `<symbol>`s, `icon-win` and `icon-mac`, in one hidden `<svg>` at the start of `<body>`. Each button holds a decorative `<svg><use>` and a `<span>` with the label. `.btn` is now `inline-flex`, centred, with a 10px gap; the icon is 20px and doesn't shrink.

**Decisions and why:**
- All four buttons are in scope: the pair appears twice and the issue doesn't single one out.
- "Mac icon" is taken to mean the Apple logo. This was an assumption in the intent comment that no one contested.
- Icons are one colour, `currentColor`, so they follow the button text in light, dark and forced-colours modes with no extra colour rules.
- Each logo is defined once and inline, so there is no new file or network request, and the icons don't depend on the script.
- Icons are `aria-hidden` with no `<title>`, so each link's accessible name is still just its text.
- When no Mac installer is found, the script now sets only the label `<span>` to "Mac version coming soon". Setting the whole link's text, as before, would have deleted the icon.
- On narrow screens a long label may wrap inside its button; the icon keeps its size.
- The PR title must start with `Docs:`, so that merging a site-only change doesn't release the app.

**Turned down:** full-colour brand logos (the icons should match the button text). An icon library, font or image files (not needed for two glyphs). Icons on other links, and highlighting or reordering for the visitor's platform (non-goals). An automated test (nothing covers `site/`, and the spec judged one not worth adding for static markup).

**Known gaps:** the page was not checked in a browser, because the unattended build wasn't allowed to run its check script. Still to check: appearance in light and dark mode and on hover, download links with the release lookup stubbed and blocked, the "coming soon" label, widths 320/375/821/1280, and the accessibility tree. The Apple path was not compared with the Simple Icons original or confirmed by eye. Typecheck, `npm test` (81 passed, 1 skipped) and `npm run build` pass, but none of them cover `site/`.

**Leftover:** `tmp-check-108.mjs`, the build's unrun check script, was committed in 758f92b although the build meant to leave it out. It isn't part of the change and should be deleted before merging.
