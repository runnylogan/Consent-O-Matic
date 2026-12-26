# Quietly roadmap

Fork of Consent-O-Matic (add-on ID `consent-o-matic-fork@runnylogan`). This file is the plan and where each item stands.

Markers: `[ ]` to do, `[~]` started (say where it stands), `[x]` done,
`[-]` decided against or out of scope (say why).

## Next
- [x] **Signed, self-updating Firefox build** (26 December 2026): unlisted on AMO, released on GitHub; Jason saw 1.2.28 update itself to 1.2.29.
- [~] **Repository renamed to `quietly`** (26 December 2026): addresses updated in 1.2.30; still needs 1.2.29 seen updating to it through GitHub's redirect. Never create another repository called `Consent-O-Matic`, or the redirect stops.
- [x] Repository tidy-up (26 December 2026): README covers only the differences, tests run on GitHub, minor dependency updates.
- [~] **Reuse a saved rule on other sites with the same cookie product**: built with a one-time confirmation; not yet seen on two real sites.
- [~] **Press a one-click "essentials only" button without asking** when every category is off; the other prompt's button now names what it will press: in 1.2.25; the unasked click is not yet seen on a real site (the one site tried asked, because a category was allowed).
- [ ] **Drop the confirmation click** on reused rules, once reuse has proved reliable (asked by Jason, 22 December 2026).
- [ ] Try the current build on real sites: teach, reload, reuse, "Not a banner", Back up now.
- [ ] A failed rule save is reported to the page as a success (`background.js`).

- [x] Design critique of 22 December 2026: all recommendations applied (report button removed, popup, cards, editor, contrast); checked in Chromium only.

## Housekeeping for Jason
- [x] Old learned rules removed from the laptop (Jason, 22 December 2026).
- [ ] Upstream PR cavi-au/Consent-O-Matic#613 is still open; the `add-consentmagic` branch stays until it closes.
