#!/usr/bin/env bash
# Build Quietly for Firefox, have Mozilla sign it (unlisted), and publish it as a GitHub
# release that installed copies update from. Bump the version in package.json first.
set -euo pipefail
cd "$(dirname "$0")/.."

repo="runnylogan/consent-o-matic"
web_ext="web-ext@10.10.0"
keys="${AMO_ENV:-$HOME/.config/quietly/amo.env}"
fail() { echo "$*" >&2; exit 1; }

version="$(node -p 'require("./package.json").version')"
addon_id="$(node -p 'require("./Extension/manifest.firefox.json").browser_specific_settings.gecko.id')"
tag="quietly-v$version"
feed="firefox-updates" # a release that only holds updates.json, at the address in the manifest
name="quietly-$version-firefox.xpi"
xpi="dist/signed/$name"

[ -z "$(git status --porcelain -- . ':!.claude')" ] || fail "Commit your changes first: the release has to match a commit."
git fetch -q origin
[ -n "$(git branch -r --contains HEAD)" ] || fail "Push first: GitHub doesn't have this commit yet."
gh auth status >/dev/null 2>&1 || fail "Sign in to GitHub first: gh auth login"
# The update list only moves forward, so an older build is never offered over a newer one.
listed="$(gh release download "$feed" -R "$repo" -p updates.json -O - 2>/dev/null \
    | node -e 'try { const u = JSON.parse(require("fs").readFileSync(0, "utf8")); console.log(Object.values(u.addons)[0].updates[0].version); } catch {}' || true)"
if [ -n "$listed" ] && [ "$(printf '%s\n%s\n' "$version" "$listed" | sort -V | tail -n1)" = "$listed" ]; then
    fail "Installed copies are already offered $listed. Bump the version in package.json."
fi
released=""
if gh release view "$tag" -R "$repo" >/dev/null 2>&1; then released=1; fi
# Released but not listed: sending the list failed, and the signed file is all that's needed.
if [ -n "$released" ] && [ ! -f "$xpi" ]; then
    fail "$tag is released but $PWD/$xpi is gone. Download it from the release and run this again."
fi

work="$(mktemp -d)"
trap 'rm -rf "$work"' EXIT

# Mozilla signs each version number only once, so an earlier run's file is reused, but only
# for the commit it was built from. The record is written before signing, for a later download.
head="$(git rev-parse HEAD)"
record="$xpi.commit"
if [ -z "$released" ] && [ -f "$record" ] && [ "$(cat "$record")" != "$head" ]; then
    fail "Version $version was already sent for signing from another commit. Bump the version in package.json
(or delete $PWD/$record if Mozilla never received it)."
fi
if [ -f "$xpi" ] && [ ! -f "$record" ]; then
    fail "$PWD/$xpi is there, but not which commit it was built from. Delete it or bump the version."
fi

if [ ! -f "$xpi" ]; then
    [ -f "$keys" ] || fail "No API keys yet. Run scripts/amo-keys.sh first."

    npm ci
    npm test
    npm run build-firefox
    unzip -q "build/dist/consent-o-matic-v$version-unpacked-release-firefox.zip" -d "$work/ext"
    git archive -o "$work/source.zip" HEAD
    mkdir -p dist/signed
    echo "$head" > "$record"

    # The keys are loaded in a subshell, so only web-ext ever has them.
    (
        set -a; . "$keys"; set +a
        npx --yes "$web_ext" sign --channel=unlisted --source-dir="$work/ext" \
            --artifacts-dir="$work/signed" --upload-source-code="$work/source.zip"
    ) || fail "Signing did not finish. If Mozilla is still reviewing $version, download the signed file from
https://addons.mozilla.org/developers/addons when it is ready, save it as $PWD/$xpi and run this again."

    mv "$work"/signed/*.xpi "$xpi"
fi

hash="$(sha256sum "$xpi" | cut -d' ' -f1)"
cat > "$work/updates.json" <<JSON
{
  "addons": {
    "$addon_id": {
      "updates": [
        {
          "version": "$version",
          "update_link": "https://github.com/$repo/releases/download/$tag/$name",
          "update_hash": "sha256:$hash"
        }
      ]
    }
  }
}
JSON

[ -n "$released" ] || gh release create "$tag" "$xpi" -R "$repo" --latest \
    --target "$head" --title "Quietly $version" --notes "Signed Firefox build."
gh release view "$feed" -R "$repo" >/dev/null 2>&1 || gh release create "$feed" -R "$repo" --latest=false \
    --target "$head" --title "Firefox update list" --notes "Installed copies read updates.json here. Keep this release."
gh release upload "$feed" "$work/updates.json" -R "$repo" --clobber
echo "Released $version. Signed file: $PWD/$xpi"
