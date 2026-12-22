# Quietly roadmap

Fork of Consent-O-Matic (add-on ID `consent-o-matic-fork@runnylogan`). This file is the plan and where each item stands.

Markers: `[ ]` to do, `[~]` started (say where it stands), `[x]` done,
`[-]` decided against or out of scope (say why).

## Next
- [~] **Reuse a saved rule on other sites with the same cookie product**: built with a one-time confirmation; not yet seen on two real sites.
- [ ] **Drop the confirmation click** on reused rules, once reuse has proved reliable (asked by Jason, 22 December 2026).
- [ ] Try the current build on real sites: teach, reload, reuse, "Not a banner", Back up now.
- [ ] A failed rule save is reported to the page as a success (`background.js`).

- [x] Design critique of 22 December 2026: all recommendations applied (report button removed, popup, cards, editor, contrast); checked in Chromium only.

## Housekeeping for Jason
- [ ] Delete the old learned rules on the laptop (options page, restore with Replace ticked).
- [ ] Upstream PR cavi-au/Consent-O-Matic#613 is still open; the `add-consentmagic` branch stays until it closes.
