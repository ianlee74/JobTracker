# Plan: #108

All steps change only `site/index.html`. Steps 1-4 belong in one commit, because the markup and
script depend on each other.

1. **Icon definitions.** In `site/index.html`, add the hidden `<svg>` with the `icon-win` and
   `icon-mac` symbols right after `<body>`, as described in the spec.
   *Check:* the page looks the same as before, with no gap at the top.

2. **Buttons.** In `site/index.html`, put the icon `<svg>` and a `<span>` around the text in all four
   `.btn` links. Leave `data-download` and `href` alone.
   *Check:* searching for `<use href="#icon-` finds four matches, two per icon, each on the button
   with the matching `data-download`.

3. **Styles.** In `site/index.html`, change `.btn` to `inline-flex` with centring and a 10px gap, and
   add the `.btn svg` rule.
   *Check:* spec checks 1, 2 and 7.

4. **Script.** In `site/index.html`, set the Mac label through `b.querySelector('span').textContent`.
   *Check:* spec checks 3, 4 and 5.

5. **Full pass.** No file changes unless something fails. Go through spec checks 6 and 8.
   *Check:* every check in the spec passes; report any that couldn't be run.

6. **Pull request.** No file changes. Title it
   `Docs: Add platform icons to the site's download buttons`, so merging it doesn't release the app.
   *Check:* after the merge, the Pages workflow succeeds and the live site shows the icons.
