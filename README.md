<img src="Extension/logo.svg" width="96" alt="">

# Quietly

Quietly answers cookie consent banners for you, using the choices you set once. It is a fork of
[Consent-O-Matic](https://github.com/cavi-au/Consent-O-Matic) by CAVI, Aarhus University.

For how consent handling works, the supported cookie platforms, the research behind it and the rule
format, read the [Consent-O-Matic README](https://github.com/cavi-au/Consent-O-Matic#readme). This page
covers only what is different here.

## Why a fork

Consent-O-Matic handles the banners it has a rule for. On any other site you are on your own unless you
write a rule in JSON. Quietly aims to close that gap from inside the browser, and to keep what you have
taught it safe.

## What is different

### Banners with no rule

- **Discovery.** Quietly looks for a cookie banner that no rule covers, works out its buttons and
  switches, checks them against the page and offers you a rule to review before saving.
- **Teach this site.** When discovery gets it wrong, point at the banner, its switches and its buttons
  and Quietly builds the rule from your clicks.
- **Not a banner.** Flag a false prompt and that box is not offered again on that site.
- **One-click refusal.** With every category turned off, a clear "reject" or "essentials only" button is
  pressed without asking.
- **Reuse across sites.** A rule saved on one site is offered on another that uses the same cookie
  product, only when every button and switch matches, and after you confirm it.

Discovery is guesswork. Check what it offers before saving. Reuse and one-click refusal are the newest
parts and have had little use on real sites.

### Keeping your rules

- **Your rules come first:** they are tried before the downloaded lists.
- **Local history** of the last 10 versions, plus export to and restore from a file.
- **GitHub backup** (optional): each change is committed to a repository you choose. Rule names include
  site addresses, so use a private one.
- **Recent activity** on the About page shows which rule handled each site and what you had asked for.

### Other changes

- A new name, icon and interface, with a dark theme.
- The button that reported broken sites to the original project is gone.
- A few rules ship with the extension ([`custom-rules.json`](Extension/custom-rules.json)).
- Its own add-on ID, so it installs separately from Consent-O-Matic. Running both at once is not advised.

The downloaded rule list is still Consent-O-Matic's, so fixes made there reach Quietly.

## What it connects to

- The rule lists you have configured (by default Consent-O-Matic's, on GitHub).
- Your backup repository, if you set one up. Firefox 140 and later asks your permission first.
- GitHub, when Firefox checks for a new version of Quietly.

## Install

Firefox is the only browser with releases. Download the `.xpi` from the
[latest release](https://github.com/runnylogan/Consent-O-Matic/releases/latest), then in `about:addons`
choose the gear, **Install Add-on From File**. It is signed by Mozilla and updates itself.

Chromium and Safari builds come from the same source (`npm run build-chromium`, `npm run build-safari`)
but are not released, and recent changes have not been tried in Safari.

## Development

```
npm ci
npm test
npm run build-firefox
```

[BUILD.md](BUILD.md) covers building and releasing, and [ROADMAP.md](ROADMAP.md) what is planned.

## Licence

MIT, as for Consent-O-Matic. Copyright of the original work remains with its authors; see
[LICENSE](LICENSE).
