---
issue: 108
type: Feature
risk: low
files_touched:
  - site/index.html
---

# Spec: #108 Platform icons on the site's download buttons

## Goal
Each download button on the Pages site shows its platform's logo to the left of its text.

## Scope
Everything is in `site/index.html`:
- The four `.btn` links: hero (lines 142-143) and Install section (lines 249-250).
- The `.btn` styles (lines 62-69).
- The line in the download script that relabels the Mac buttons (line 292).

## Non-goals
- No change to button text, colours, padding, link targets or how installers are looked up.
- No icons on other links, and no highlighting or reordering for the visitor's own platform.
- No new image files, icon library, font or network request.
- No change to the app, README or `.github/workflows/pages.yml`.

## Behaviour

### Icons
- Define each icon once, as a `<symbol>` in one hidden `<svg>` at the start of `<body>`:
  `icon-win` (four equal squares, the current Windows logo) and `icon-mac` (the Apple logo).
  Hide the holder with `style="display:none"`. Both use `viewBox="0 0 24 24"`.
- The paths set no `fill` of their own, so they inherit the button's colour.
- Windows path:
  `M2 2h9.5v9.5H2zM12.5 2H22v9.5h-9.5zM2 12.5h9.5V22H2zM12.5 12.5H22V22h-9.5z`
- Apple path: the 24×24 "Apple" glyph from Simple Icons (CC0). Take it from that project and
  confirm by eye that it renders correctly.

### Buttons
Each button becomes (Mac is the same, with `icon-mac` and its own text and attributes):
```html
<a class="btn" data-download="win" href="…unchanged…"><svg aria-hidden="true" focusable="false"><use href="#icon-win"/></svg><span>Download for Windows</span></a>
```
The icon is decorative. The accessible name stays exactly "Download for Windows" or
"Download for Mac", with no `<title>` in the SVG.

### Styles
- `.btn`: replace `display: inline-block` with `display: inline-flex; align-items: center; gap: 10px`.
- New rule: `.btn svg { width: 20px; height: 20px; flex-shrink: 0; fill: currentColor; }`
- Colours need no new rules. `currentColor` gives white on navy in light mode and navy on yellow
  in dark mode, and hover changes only the background.

### Script
When no Mac installer is found, set the label's text, not the whole link's:
```js
for (const b of buttons) b.querySelector('span').textContent = 'Mac version coming soon';
```
The `href` updates and the version note are unchanged.

## Edge cases
- **No Mac installer in any release:** both Mac buttons read "Mac version coming soon" and keep the
  Apple icon.
- **Lookup fails, or JavaScript is off:** icons and original text show, and links open GitHub
  releases as now. The icons don't depend on the script.
- **Narrow phones (320px):** each button is about 30px wider. By estimate, "Mac version coming soon"
  may no longer fit on one line. Wrapping inside the button is fine; the icon must keep its size and
  stay centred, and the page must not scroll sideways.
- **Install section just above 820px:** the left column is narrow (about 314px at 821px), so the
  buttons stack. They must stay inside the column.
- **Forced colours (Windows high contrast):** the icon follows the link text through `currentColor`.

## Tests
No automated tests cover `site/`, and one isn't worth adding for static markup. These checks prove
the change; do them in a browser with the page open and the releases response stubbed where noted:

1. Light mode, 1280px: all four buttons show the right icon, left of the text and vertically centred.
2. Dark mode: icons are navy on yellow, matching the text. Hover in both modes: still legible.
3. Releases stubbed with both installers: all four `href`s point at the stubbed files, and the
   version note is filled in.
4. Releases stubbed with no `.dmg`: both Mac buttons read "Mac version coming soon" with the icon
   still there. Windows buttons are unaffected.
5. Releases request blocked: original text, icons and GitHub links remain, with no console exception.
6. Widths 320, 375, 821 and 1280px, including case 4: no sideways scroll, no clipped or squashed icon.
7. Accessibility tree: link names are exactly the visible text, with no extra image node.
8. `git diff --stat main...HEAD` shows only `site/index.html` and `docs/specs/108/`.

## Risks
- **The Mac relabel deletes the icon** if the script line isn't updated with the markup. Check 4 covers it.
- **Layout shift from wider buttons** on small screens. Check 6 covers it. The page has not been
  rendered for this spec, so the widths above are estimates.
- **An unintended app release.** The PR title must start with `Docs:` (for example
  `Docs: Add platform icons to the site's download buttons`). A `Feature:` title counts as a minor
  release in `scripts/release-plan.mjs`, and an unprefixed one as a patch.
- **Trademarks.** The logos belong to Microsoft and Apple. They are used only to name the platform
  each download is for, unaltered apart from the single colour.

Rollback: revert the PR; the Pages workflow republishes the site.
