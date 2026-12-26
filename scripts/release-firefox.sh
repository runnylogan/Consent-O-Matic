#!/usr/bin/env bash
# Build Quietly for Firefox, have Mozilla sign it (unlisted), and publish it as a GitHub
# release that installed copies update from. Bump the version in package.json first.
set -euo pipefail
cd "$(dirname "$0")/.."

repo="runnylogan/consent-o-matic"
addon_id="consent-o-matic-fork@runnylogan"
web_ext="web-ext@10.10.0"
keys="${AMO_ENV:-$HOME/.config/quietly/amo.env}"
fail() { echo "$*" >&2; exit 1; }

version="$(node -p 'require("./package.json").version')"
tag="quietly-v$version"
name="quietly-$version-firefox.xpi"
xpi="dist/signed/$name"

[ -z "$(git status --porcelain -- . ':!.claude')" ] || fail "Commit your changes first: the release has to match a commit."
git fetch -q origin
[ -n "$(git branch -r --contains HEAD)" ] || fail "Push first: GitHub doesn't have this commit yet."
gh auth status >/dev/null 2>&1 || fail "Sign in to GitHub first: gh auth login"
if gh release view "$tag" -R "$repo" >/dev/null 2>&1; then
    fail "$tag is already released. Bump the version in package.json."
fi

work="$(mktemp -d)"
trap 'rm -rf "$work"' EXIT

# Mozilla signs each version number only once, so an earlier run's file is reused, but only
# for the commit it was built from. The record is written before signing, for a later download.
head="$(git rev-parse HEAD)"
record="$xpi.commit"
if [ -f "$record" ] && [ "$(cat "$record")" != "$head" ]; then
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

gh release create "$tag" "$xpi" "$work/updates.json" -R "$repo" --latest \
    --target "$head" --title "Quietly $version" --notes "Signed Firefox build."
echo "Released $version. Signed file: $PWD/$xpi"
