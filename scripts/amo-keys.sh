#!/usr/bin/env bash
# Save the addons.mozilla.org API keys that release-firefox.sh signs with.
# Get them at https://addons.mozilla.org/developers/addon/api/key/
set -euo pipefail

file="${AMO_ENV:-$HOME/.config/quietly/amo.env}"
[ -t 0 ] || { echo "Run this in a real terminal: it has to ask for the keys." >&2; exit 1; }

read -rp "JWT issuer (user:...): " key
read -rsp "JWT secret (hidden as you paste): " secret
echo

key="${key//[[:space:]]/}"
secret="${secret//[[:space:]]/}"
[[ $key =~ ^user:[0-9]+:[0-9]+$ ]] || { echo "That issuer doesn't look like user:12345:67. Nothing saved." >&2; exit 1; }
[[ $secret =~ ^[0-9a-fA-F]{32,}$ ]] || { echo "That secret doesn't look like a long hex string. Nothing saved." >&2; exit 1; }

umask 077
mkdir -p "$(dirname "$file")"
rm -f "$file"
printf 'WEB_EXT_API_KEY=%s\nWEB_EXT_API_SECRET=%s\n' "$key" "$secret" > "$file"
echo "Saved to $file (readable only by you)."
