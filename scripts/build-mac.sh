#!/usr/bin/env bash
# Builds the macOS app into dist/ on a macOS runner (after `electron-vite build`), checks it, and
# smoke-tests the packaged app. With the signing secrets in the environment (CSC_LINK,
# CSC_KEY_PASSWORD, APPLE_API_KEY_P8_BASE64, APPLE_API_KEY_ID, APPLE_API_ISSUER) it signs with the
# Developer ID certificate and notarizes; without them it signs ad hoc (Apple silicon runs no
# unsigned app), which is for testing only, as such an app can't install updates.
# Writes signed=true|false to GITHUB_OUTPUT.
set -euo pipefail

ver="$(node -p "require('./package.json').version")"
tmp="${RUNNER_TEMP:-$(mktemp -d)}"

if [ -n "${CSC_LINK:-}" ] && [ -n "${APPLE_API_KEY_P8_BASE64:-}" ]; then
  printf '%s' "$APPLE_API_KEY_P8_BASE64" | base64 --decode > "$tmp/AuthKey.p8"
  APPLE_API_KEY="$tmp/AuthKey.p8" npx electron-builder --mac --publish never -c.mac.notarize=true
  signed=true
else
  echo "::warning::No Mac signing secrets: built an ad-hoc signed Mac app for testing only; it won't be released."
  unset CSC_LINK CSC_KEY_PASSWORD
  CSC_IDENTITY_AUTO_DISCOVERY=false npx electron-builder --mac --publish never -c.mac.identity=-
  signed=false
fi
echo "signed=$signed" >> "${GITHUB_OUTPUT:-/dev/null}"

for f in "dist/JobTracker-$ver-mac.dmg" "dist/JobTracker-$ver-mac.zip" dist/latest-mac.yml; do
  [ -s "$f" ] || { echo "Missing $f"; exit 1; }
done

app="$(ls -d dist/mac*/JobTracker.app | head -1)"
codesign --verify --deep --strict --verbose=2 "$app"
if [ "$signed" = true ]; then
  spctl --assess --type execute --verbose=2 "$app"
  xcrun stapler validate "$app"
fi

# The packaged app starts and its page loads without errors.
mkdir -p "$tmp/jt-home"
SMOKE_APP="$app/Contents/MacOS/JobTracker" node e2e/smoke.mjs "$tmp/jt-home" "$tmp/smoke.png" | tee "$tmp/smoke.json"
if grep -q '\[pageerror\]' "$tmp/smoke.json"; then
  echo "::error::The page threw an error on macOS"
  exit 1
fi
