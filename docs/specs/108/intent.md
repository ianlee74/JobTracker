# Intent: #108 Add the Windows and Mac icons to the download buttons on the Pages site

Source: the issue and its intent comment (2026-12-24). That comment left no blocking questions, and
nothing has been added since.

## Summary
On the JobTracker GitHub Pages site, show each platform's icon inside its download button, to the
left of the text: the Windows logo on "Download for Windows" and the Apple logo on "Download for Mac".

## Type and rationale
Feature. The buttons work today; this is a visual improvement.

## Goal
The two buttons differ only in their text. Icons should let visitors spot their platform's download
at a glance. (The issue gives no reason; this one is presumed.)

The pair appears twice, in the hero and in the "Install JobTracker" section. The issue doesn't single
out either, so all four buttons are in scope.

## Acceptance
- All four buttons show the correct icon left of the text, inside the button and vertically centred.
- Icons match the button's text colour and stay legible in light mode, dark mode and on hover.
- Button text and each link's accessible name are unchanged.
- Links still point to the newest installers, and still fall back to GitHub releases if the lookup fails.
- The icon remains when the script changes the Mac button to "Mac version coming soon".
- Buttons still lay out and wrap cleanly at phone widths.

## Assumptions (stated in the intent comment, not contested)
- "Mac icon" means the Apple logo.
- Icons are single-colour, matching the button text, not full-colour brand logos.
- The Apple icon stays when the button reads "Mac version coming soon".
