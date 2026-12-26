# Building Quietly for Firefox

The add-on's scripts are bundled and minified by webpack. To rebuild them from this source:

- Linux, Node.js 22 or later with npm 10 or later
- `npm ci`
- `npm run build-firefox`

The add-on is `build/dist/consent-o-matic-v<version>-unpacked-release-firefox.zip`.
All tools are open source, installed from npm at the versions in `package-lock.json`.

## Releasing (maintainer)

1. Once: `scripts/amo-keys.sh` saves the addons.mozilla.org API keys.
2. Bump the version in `package.json` (and `package-lock.json`), commit and push.
3. `scripts/release-firefox.sh` signs the build and publishes the GitHub release that
   installed copies update from. Install the first signed file by hand; later ones arrive by themselves.

Installed copies look for `updates.json` on the repository's **latest** release, so only this script
should publish a release marked latest.
