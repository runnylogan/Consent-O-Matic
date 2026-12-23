// Heuristic discovery of cookie banners that no rule covers.
//
// Pure DOM analysis, no network access. Produces a rule in the same JSON format the
// engine already consumes, so a generated rule can be dry-run through CMP/Detector
// and then stored with the other custom rules.

const BANNER_WORDS = /\b(cookie|cookies|consent|gdpr|privacy|tracking|ccpa|cmp)\b/i;
// "privacy" and "tracking" turn up on ordinary pages, so one of these has to be there as well.
const REQUIRED_WORDS = /\b(cookie|cookies|consent|gdpr|ccpa|cmp)\b/i;
const BUTTON_SELECTOR = "button, [role='button'], a[href], input[type='button'], input[type='submit'], summary";
export const TOGGLE_SELECTOR = "input[type='checkbox'], input[type='radio'], [role='switch'], [role='checkbox']";

const BANNER_WORDS_ALL = new RegExp(BANNER_WORDS, "gi");
const DIALOG_SELECTOR = "dialog, [role='dialog'], [role='alertdialog'], [aria-modal='true']";

const VENDOR_LIST = /\b(vendors?|partners?|suppliers?|third[- ]parties|companies)\b/i;

const TEXT = {
    acceptAll: /\b(accept|allow|agree|consent to|got it|ok(ay)?|i understand|yes,? i)\b.*\b(all|everything)?\b|\b(accept|agree|allow all|alles akzeptieren|tout accepter|accepter|accetta|aceptar|akzeptieren|zustimmen)\b/i,
    rejectAll: /\b(reject|decline|deny|refuse|disagree|no,? thanks|continue without|ablehnen|refuser|tout refuser|rifiuta|rechazar|nur (notwendige|erforderliche))\b/i,
    save: /\b(save|confirm|apply|submit|update|speichern|auswahl|enregistrer|confirmer|salva|guardar)\b/i,
    manage: /\b(manage|customi[sz]e|settings|preferences|options|more (info|options)|choices|configure|purposes|einstellungen|paramétrer|personnaliser|impostazioni|configurar|vendors?|partners?)\b/i,
    necessary: /\b(necessary|essentials?|strictly|required|notwendig|erforderlich|nécessaire|necessari|necesari|technically)\b/i
};

// Wording that keeps to the essentials: once these words are gone nothing is left. Anything else it names ("marketing",
// "all", "not only") stays behind, so an unfamiliar label is never taken for essentials-only.
const ESSENTIALS_FILLER = /\b(accept|allow|agree( to)?|use|continue( with)?|i|yes|just|only|the|strictly|technically|necessary|essentials?|required|cookies?|all(?= (the )?(strictly )?(necessary|essential|required))|and (continue|close|proceed))\b|& (continue|close|proceed)\b|[^\p{L}&+]/giu;
const essentialsOnly = (text) => TEXT.necessary.test(text) && /\b(accept|allow|agree|use|continue|only)\b/i.test(text)
    && !text.replace(ESSENTIALS_FILLER, "");
const isReject = (text) => TEXT.rejectAll.test(text) || essentialsOnly(text);

// Order matters for ties. Letters are the engine's consent types.
const CATEGORY_RULES = [
    ["F", /\b(advertis|advert\b|marketing|targeting|targeted|retarget|interest-based|personali[sz]ed ads?|ads?\b|sponsored|werbung|publicité|pubblicit|publicidad)/i],
    ["B", /\b(analytic|statistic|performance|measurement|measure|metrics|usage|how (you|visitors|people) use|traffic|audience|statistik|statistique|analisi|estadístic)/i],
    ["A", /\b(preference|functional|functionality|personali[sz]ation|customi[sz]ation|remember|settings|language|präferenz|préférence|funzional)/i],
    ["E", /\b(content|social media|social|video|embedded|media|recommend|inhalte|contenu)/i],
    ["D", /\b(storage|stor(e|ing)( and\/or access)?|access(ing)? (to )?information|information (on|stored on) (a|your) device|on your device|device information|geolocation|information storage|speicher)/i]
];

/**
 * Is this element inside a section the page has closed: display:none or visibility:hidden somewhere above it,
 * hidden/aria-hidden/inert, or a clipped box squeezed to nothing (a height:0 accordion)? Layout is only used for that
 * last case, and only when the window itself has size, so it also works from a background pane.
 */
function inClosedSection(el) {
    const view = el.ownerDocument.defaultView;
    const sized = view.innerHeight > 50;
    for (let n = el; n && n.nodeType === 1 && n !== el.ownerDocument.documentElement; n = n.parentElement) {
        const cs = view.getComputedStyle(n);
        if (cs.display === "none" || cs.visibility === "hidden") return true;
        if (n.getAttribute("aria-hidden") === "true" || n.hasAttribute("inert") || n.hidden) return true;
        // A scrollable list is not collapsed: rows below its fold are still part of the open panel, so position never counts.
        if (sized && n !== el && /hidden|clip/.test(cs.overflowY + cs.overflowX) && n.getBoundingClientRect().height < 2) return true;
    }
    return false;
}

/** A toggle counts as showing unless it sits in a closed section. Switch inputs are often invisible, so their own size is ignored. */
export function toggleShown(input) {
    return !inClosedSection(input);
}

/**
 * The banner or panel a click landed in: nearest fixed/sticky/dialog ancestor, else the largest ancestor that is still
 * just a small block of text (so we never select the whole page).
 */
export function containerOf(el) {
    const doc = el.ownerDocument, view = doc.defaultView;
    let small = el;
    for (let n = el; n && n !== doc.body && n !== doc.documentElement; n = n.parentElement) {
        if (/fixed|sticky/.test(view.getComputedStyle(n).position) || n.matches("dialog,[role='dialog'],[aria-modal='true']")) return n;
    }
    for (let n = el.parentElement; n && n !== doc.body && n !== doc.documentElement; n = n.parentElement) {
        if (cleanText(n).length > 1500 || n.querySelector("main,header,nav,footer")) break;
        small = n;
    }
    return small;
}

export function visible(el) {
    if (!el || !el.isConnected) return false;
    const view = el.ownerDocument.defaultView;
    // display:none is not inherited, so check every ancestor (works without layout, e.g. jsdom).
    for (let node = el; node && node.nodeType === 1; node = node.parentElement) {
        const style = view.getComputedStyle(node);
        if (style.display === "none" || style.visibility === "hidden") return false;
        if (node === el && style.opacity === "0") return false;
    }
    // Real browsers: zero-size boxes are not visible. jsdom has no layout, so skip there.
    if (view.navigator.userAgent.indexOf("jsdom") === -1 &&
        el.offsetHeight === 0 && el.getClientRects().length === 0) return false;
    return true;
}

function cleanText(el) {
    return (el.textContent || el.value || el.getAttribute("aria-label") || el.title || "")
        .replace(/\s+/g, " ").trim();
}

function labelFor(el) {
    const doc = el.ownerDocument;
    const candidates = [];
    if (el.id) {
        const l = doc.querySelector(`label[for="${CSS.escape(el.id)}"]`);
        if (l) candidates.push(cleanText(l));
    }
    if (el.closest("label")) candidates.push(cleanText(el.closest("label")));
    if (el.getAttribute("aria-label")) candidates.push(el.getAttribute("aria-label").trim());
    if (el.getAttribute("aria-labelledby")) {
        candidates.push(el.getAttribute("aria-labelledby").split(/\s+/)
            .map(id => doc.getElementById(id)).filter(Boolean).map(cleanText).join(" "));
    }
    if (el.getAttribute("name")) candidates.push(el.getAttribute("name"));
    // First label that actually says something: a styled switch often carries a placeholder like "Switch Label"
    // while the real name sits in aria-label.
    let text = candidates.find(c => c && !GENERIC_LABEL.test(c.trim())) || candidates.find(Boolean) || "";
    if (!text) {
        // Nearest row-ish container text, trimmed
        const row = el.closest("li, tr, [class*='row'], [class*='item'], [class*='category'], div");
        if (row) text = cleanText(row).slice(0, 120);
    }
    return text;
}

/** The words on a button or switch, kept in the rule so another site's copy of the banner can be compared. Digits are blanked. */
export function controlLabel(el) {
    const text = el.matches(TOGGLE_SELECTOR) ? labelFor(el) : cleanText(el);
    return text.replace(/\d+/g, "#").replace(/\s+/g, " ").trim().slice(0, 80);
}

// ---------- Selector generation ----------

const UNSTABLE = /^(css-|sc-|jsx-|_|[a-z]{1,2}[0-9a-f]{5,}|[0-9a-f]{8,}|.*[0-9]{4,}.*)/i;

function stableToken(token) {
    return token && !UNSTABLE.test(token) && token.length < 40;
}

function esc(v) {
    return CSS.escape(v);
}

function simpleSelector(el) {
    const tag = el.tagName.toLowerCase();
    if (el.id && stableToken(el.id)) return `#${esc(el.id)}`;
    for (const attr of ["data-testid", "data-test", "data-cy", "data-action", "data-role", "name"]) {
        const v = el.getAttribute(attr);
        if (v && stableToken(v)) return `${tag}[${attr}="${v.replace(/"/g, '\\"')}"]`;
    }
    const classes = Array.from(el.classList).filter(stableToken).slice(0, 2);
    if (classes.length) return tag + classes.map(c => "." + esc(c)).join("");
    const role = el.getAttribute("role");
    if (role) return `${tag}[role="${role}"]`;
    return tag;
}

// Selector for `el` that is unique inside `root` (or document), preferring short ones.
export function uniqueSelector(el, root = null) {
    const scope = root || el.ownerDocument;
    const matchesOnlyEl = (sel) => {
        try {
            const found = scope.querySelectorAll(sel);
            return found.length === 1 && found[0] === el;
        } catch (e) { return false; }
    };

    let sel = simpleSelector(el);
    if (matchesOnlyEl(sel)) return sel;

    // Walk up adding ancestors until unique.
    const parts = [sel];
    let node = el.parentElement;
    while (node && node !== root && node !== el.ownerDocument.body && parts.length < 5) {
        parts.unshift(simpleSelector(node));
        const candidate = parts.join(" ");
        if (matchesOnlyEl(candidate)) return candidate;
        node = node.parentElement;
    }
    // Fall back to a structural path (nth-of-type at every level): unique by construction.
    const segs = [];
    const docEl = el.ownerDocument.documentElement;
    for (let n = el; n && n.nodeType === 1 && n !== docEl; n = n.parentElement) {
        const tag = n.tagName.toLowerCase();
        const sibs = n.parentElement ? Array.from(n.parentElement.children).filter(c => c.tagName === n.tagName) : [n];
        segs.unshift(sibs.length > 1 ? `${tag}:nth-of-type(${sibs.indexOf(n) + 1})` : tag);
    }
    // Shorten from the top while the selector still matches only this element.
    while (segs.length > 1 && matchesOnlyEl(segs.slice(1).join(" > "))) segs.shift();
    return segs.join(" > ");
}

const GENERIC_SELECTOR = /^(#(dialog|modal|popup|overlay|banner|container|wrapper|content|root|app|main|window)|(div|section|aside|dialog|body|main))$/i;

const escapeRegExp = (t) => String(t).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** Generated rules only apply on the site they were made for: the selectors come from one page and must not fire elsewhere. */
function hostMatcher(hostname) {
    // The engine matches against the page's host alone (no scheme), so the scheme part has to be optional.
    return { type: "url", regexp: true, url: ["^(?:[a-z-]+://)?" + escapeRegExp(hostname) + "(:\\d+)?([/?#]|$)"] };
}

/** Rules saved by earlier builds required "scheme://" before the host, which the engine never supplies. */
export function upgradeGeneratedRule(rule) {
    const json = JSON.stringify(rule);
    return json.includes("^[a-z-]+://") ? JSON.parse(json.split("^[a-z-]+://").join("^(?:[a-z-]+://)?")) : rule;
}

/** presentMatcher/showingMatcher target for a banner; generic selectors get a text filter so they only match cookie banners. */
export function bannerTarget(banner, selector, extra = {}) {
    const target = { selector, ...extra };
    if (GENERIC_SELECTOR.test(selector)) {
        const word = (cleanText(banner).match(BANNER_WORDS) || [])[0];
        if (word) target.textFilter = word.toLowerCase();
    }
    return target;
}

/** What to remember about a box the user says is not a cookie banner. Digits are blanked: order numbers and the like change. */
export function bannerSignature(el) {
    return { selector: uniqueSelector(el), text: cleanText(el).replace(/\d+/g, "#").slice(0, 120) };
}

// Only a specific id identifies a box by itself; classes and paths are reused by other things, including real banners.
const sameBox = (a, b) => a.text === b.text
    || (a.selector === b.selector && a.selector.startsWith("#") && !a.selector.includes(" ") && !GENERIC_SELECTOR.test(a.selector));

// ---------- Banner detection ----------

export function findBannerCandidates(doc = document, { maxText = 6000 } = {}) {
    const candidates = [];
    const seen = new Set();

    const roots = doc.querySelectorAll(
        DIALOG_SELECTOR + ", " +
        "[id*='cookie' i], [class*='cookie' i], [id*='consent' i], [class*='consent' i], " +
        "[id*='gdpr' i], [class*='gdpr' i], [id*='privacy' i], [class*='privacy' i], [id*='cmp' i], [class*='cmp' i], " +
        "body > div, body > section, body > aside"
    );

    // Banners with unremarkable ids and classes (OneTrust's own wrapper, say): reach them through their accept/reject buttons.
    const found = new Set(roots);
    for (const b of doc.querySelectorAll(BUTTON_SELECTOR)) {
        const t = cleanText(b);
        if (!t || t.length > 40 || !(isReject(t) || TEXT.acceptAll.test(t)) || !visible(b)) continue;
        const c = containerOf(b);
        if (c && c !== doc.body) found.add(c);
    }

    for (const el of found) {
        if (seen.has(el) || !visible(el)) continue;
        seen.add(el);
        if (!el.querySelector(BUTTON_SELECTOR)) continue;
        const text = cleanText(el);
        if (text.length < 20 || text.length > maxText) continue;
        const keywordHits = (text.match(BANNER_WORDS_ALL) || []).length;
        if (!REQUIRED_WORDS.test(text)) continue;

        const style = el.ownerDocument.defaultView.getComputedStyle(el);

        let score = 0;
        score += Math.min(keywordHits, 5) * 2;
        if (/fixed|sticky/.test(style.position)) score += 3;
        if (parseInt(style.zIndex, 10) > 100) score += 2;
        if (el.matches(DIALOG_SELECTOR)) score += 2;
        if (/cookie|consent|gdpr|cmp/i.test(el.id + " " + el.className)) score += 3;
        if (el.querySelector(TOGGLE_SELECTOR)) score += 1;
        // Prefer tighter containers over full-page wrappers.
        score -= Math.min(Math.floor(text.length / 1500), 3);
        // Penalise huge page wrappers
        if (el === el.ownerDocument.body) score -= 10;

        candidates.push({ el, score, text: text.slice(0, 300) });
    }

    // Drop containers that merely wrap a better-scoring descendant of similar content.
    candidates.sort((a, b) => b.score - a.score);
    return candidates.filter((c, i) =>
        !candidates.slice(0, i).some(better => c.el.contains(better.el) && better.score >= c.score - 1));
}

// ---------- Control classification ----------

export function classifyButtons(root, { hidden = false } = {}) {
    const out = { acceptAll: [], rejectAll: [], save: [], manage: [], other: [] };
    for (const el of root.querySelectorAll(BUTTON_SELECTOR)) {
        if (!hidden && !visible(el)) continue;
        const text = cleanText(el);
        if (!text || text.length > 80) continue;

        // Reject first: "Accept only necessary" must not count as accept-all.
        let kind;
        if (isReject(text)) kind = "rejectAll";
        else if (TEXT.save.test(text) && !TEXT.acceptAll.test(text)) kind = "save"; // before manage: "Save settings"
        else if (TEXT.manage.test(text) && !TEXT.acceptAll.test(text)) kind = "manage";
        else if (TEXT.acceptAll.test(text)) kind = "acceptAll";
        else kind = "other";
        out[kind].push({ el, text });
    }
    return out;
}

/** Reject buttons safe to press unasked: not ones that also lead to options, nor links that load another page. */
export function oneClickRejects(buttons) {
    return buttons.rejectAll.filter(({ el, text }) => !TEXT.manage.test(text) && /^(#|javascript:|$)/i.test(el.getAttribute("href") || ""));
}

/** An overlay that is itself about cookies, not a page or a dialog that merely links to a cookie policy. */
function clearlyCookieBanner(el) {
    const view = el.ownerDocument.defaultView;
    let overlay = false;
    for (let n = el; n && n !== el.ownerDocument.body && !overlay; n = n.parentElement) {
        overlay = /fixed|sticky/.test(view.getComputedStyle(n).position) || n.matches(DIALOG_SELECTOR);
    }
    if (!overlay || el.querySelector("main,nav,footer,article")) return false;
    const own = el.cloneNode(true);
    own.querySelectorAll("a").forEach((a) => a.remove());
    return /cookie/i.test(own.textContent);
}

// Text around a toggle that belongs only to it (its row or card), used when the label alone says nothing.
function contextFor(el) {
    let best = "";
    for (let n = el.parentElement; n && n !== el.ownerDocument.body; n = n.parentElement) {
        if (n.querySelectorAll(TOGGLE_SELECTOR).length > 1) break;
        const t = cleanText(n);
        if (t.length > 600) break;
        best = t;
    }
    return best;
}

const GENERIC_LABEL = /^(switch|toggle|checkbox|slider|button)( label)?$/i;

/** Label to show for a toggle: its own label, or the start of the text beside it when the label says nothing. */
export function displayLabel(el) {
    const label = labelFor(el);
    if (label && !GENERIC_LABEL.test(label.trim())) return label;
    const near = contextFor(el);
    const tidy = near.replace(/^[+\-\u2212\u2013\u25b8\u25be\s]+/, "");
    return tidy ? tidy.slice(0, 60) : label;
}

// A group's own description, when the page links one: aria-describedby on the toggle, or the text an accordion button
// controls. Only for the first toggle of its section (the group's header switch), never for the switches inside it.
function describedText(el) {
    const doc = el.ownerDocument;
    const ids = (el.getAttribute("aria-describedby") || "").split(/\s+/).filter(Boolean);
    let n = el.parentElement;
    for (let depth = 0; depth < 6 && n && n !== doc.body; depth++, n = n.parentElement) {
        if (n.querySelector(TOGGLE_SELECTOR) !== el) break;
        for (const b of n.querySelectorAll("[aria-controls]")) ids.push(...b.getAttribute("aria-controls").split(/\s+/));
    }
    return ids.map(id => doc.getElementById(id)).filter(Boolean).map(cleanText).join(" ");
}

/** Best-guess consent type (A,B,D,E,F or X) from a toggle's label, then from the description beside it. */
export function categoryFor(el, label = labelFor(el)) {
    for (const [t, re] of CATEGORY_RULES) if (re.test(label)) return t;
    const context = contextFor(el) + " " + describedText(el);
    let best = "X", top = 0;
    for (const [t, re] of CATEGORY_RULES) {
        const hits = (context.match(new RegExp(re.source, "gi")) || []).length;
        if (hits > top) { top = hits; best = t; }
    }
    return best;
}

// Switches inside a vendor/partner list (one per company, or "select all vendors") are a separate screen, not the choices.
const VENDOR_TOKEN = /(^|[^a-z])(vendors?|hosts?|partners?|vlst)([^a-z]|$)/i;
function inVendorList(el, root) {
    for (let n = el; n && n !== root && n.nodeType === 1; n = n.parentElement) {
        if (VENDOR_TOKEN.test(n.id + " " + (n.getAttribute("class") || ""))) return true;
    }
    return VENDOR_TOKEN.test(el.id || "");
}

const isNecessary = (el, label) => el.disabled || el.getAttribute("aria-disabled") === "true" || TEXT.necessary.test(label);
const isHidden = (el) => !visible(el) && !visible(el.parentElement);

export function classifyToggles(root) {
    const toggles = [];
    for (const el of root.querySelectorAll(TOGGLE_SELECTOR)) {
        if (inVendorList(el, root)) continue;
        const label = labelFor(el);
        toggles.push({ el, label, type: categoryFor(el, label), necessary: isNecessary(el, label), hidden: isHidden(el) });
    }
    return toggles;
}

// ---------- Rule synthesis ----------

function sel(el, root) {
    return { selector: uniqueSelector(el, root) };
}

export function ruleNameFor(hostname, banner) {
    const clean = (t) => String(t || "").replace(/[^a-z0-9_-]/gi, "");
    const cls = clean(banner.id) || clean(Array.from(banner.classList).find(stableToken)) || "banner";
    return `auto:${hostname}:${cls}`.slice(0, 80);
}

/** Which buttons a rule with no toggles presses. accept and reject are click actions, either may be missing. */
function binaryActions(accept, reject) {
    if (accept && reject) return [{ type: "ifallowall", trueAction: accept, falseAction: reject }];
    if (reject) return [{ type: "ifallownone", trueAction: reject }];
    // Only an accept button: press it only if the user allows everything.
    return accept ? [{ type: "ifallowall", trueAction: accept }] : [];
}

const asAction = (list) => list.length === 1 ? list[0] : { type: "list", actions: list };

/** targetFor(extra) is the css target for the banner. */
const detectorsFor = (hostname, targetFor) => [{
    presentMatcher: [hostMatcher(hostname), { type: "css", target: targetFor() }],
    showingMatcher: [{ type: "css", target: targetFor({ displayFilter: true }) }]
}];

/**
 * Analyse the banner and return { rule, name, analysis } or null if no usable controls.
 * rejectOnly: the user allows nothing, so a one-click reject or essentials-only button beats opening or setting options.
 */
export function generateRule(banner, hostname, { rejectOnly = false } = {}) {
    const bannerSelector = uniqueSelector(banner);
    const buttons = classifyButtons(banner);
    const oneClicks = rejectOnly ? oneClickRejects(buttons) : [];
    const oneClick = oneClicks.length > 0;
    const toggles = oneClick ? [] : classifyToggles(banner).filter(t => !t.necessary);

    const first = (list) => list[0];
    const accept = first(buttons.acceptAll);
    const reject = first(oneClick ? oneClicks : buttons.rejectAll);
    // A closed panel's own save button is hidden along with its toggles.
    const hiddenToggles = toggles.length > 0 && toggles.every(t => t.hidden);
    const save = first(buttons.save) || (hiddenToggles ? first(classifyButtons(banner, { hidden: true }).save) : undefined);
    // A vendor or partner list is a separate screen of per-company switches, not the purposes the user chooses between.
    const manage = oneClick ? undefined : first(buttons.manage.filter(b => !VENDOR_LIST.test(b.text)));
    // Hidden choices that nothing here can save: leave them, and offer to open the panel and read it.
    const unreadable = hiddenToggles && !save;

    const analysis = {
        bannerSelector,
        accept: accept?.text, reject: reject?.text, save: save?.text, manage: manage?.text,
        toggles: toggles.map(t => ({ label: t.label, type: t.type, hidden: t.hidden })),
        confidence: 0
    };

    // Need at least one way to record a decision.
    if (!accept && !reject && toggles.length === 0) return null;

    const methods = [];
    const parent = { selector: bannerSelector };

    // OPEN_OPTIONS: only when toggles exist but are not yet visible. A rule with no choices to set must never open the panel.
    if (manage && hiddenToggles && !unreadable) {
        methods.push({
            name: "OPEN_OPTIONS",
            action: { type: "click", parent, target: sel(manage.el, banner), label: controlLabel(manage.el) }
        });
    }

    const visibleToggles = unreadable ? [] : toggles.filter(t => !t.hidden || hiddenToggles);

    if (visibleToggles.length > 0) {
        // Granular path: one consent per toggle, then save.
        const consents = visibleToggles.map(t => ({
            type: t.type,
            matcher: { type: "checkbox", parent, target: sel(t.el, banner) },
            toggleAction: { type: "click", parent, target: sel(t.el, banner), label: controlLabel(t.el) }
        }));
        methods.push({ name: "DO_CONSENT", action: { type: "consent", consents } });
        analysis.toggles = visibleToggles.map(t => ({ label: t.label, type: t.type, hidden: t.hidden }));

        // Only a real save button: "Accept all" or "Reject all" here would override the choices just set.
        if (save) {
            methods.push({
                name: "SAVE_CONSENT",
                action: { type: "click", parent, target: sel(save.el, banner), label: controlLabel(save.el) }
            });
        }
        analysis.confidence = save ? 0.85 : 0.6;
    } else {
        // Binary path: choose accept-all or reject-all depending on the user's settings.
        analysis.toggles = [];
        if (accept && reject && uniqueSelector(accept.el, banner) === uniqueSelector(reject.el, banner)) return null;
        const press = (b) => b && { type: "click", parent, target: sel(b.el, banner), label: controlLabel(b.el) };
        // A one-click banner's switches are not in the rule, so with no accept button reject is pressed whatever is allowed later.
        const actions = oneClick && !accept ? [press(reject)] : binaryActions(press(accept), press(reject));
        if (actions.length) methods.push({ name: "SAVE_CONSENT", action: { type: "list", actions } });
        analysis.confidence = accept && reject ? 0.8 : 0.5;
    }

    // Choices with no way to save them: the banner stays on screen for the user to finish.
    // With nothing that records a decision, hiding would only sweep the banner out of sight.
    if (methods.some(m => m.name === "SAVE_CONSENT")) {
        methods.push({
            name: "HIDE_CMP",
            action: { type: "hide", target: { selector: bannerSelector } }
        });
    }

    const name = ruleNameFor(hostname, banner);
    const rule = {
        [name]: withProduct({
            detectors: detectorsFor(hostname, (extra) => bannerTarget(banner, bannerSelector, extra)),
            methods
        }, banner)
    };

    const result = { name, rule, analysis };
    // "No thanks" alone could be a sign-up offer.
    if (oneClick && !/^no,? thanks/i.test(reject.text) && clearlyCookieBanner(banner)) result.pressNow = true;
    // A control that opens more options but no visible toggles: the runner should offer to open it and read the choices.
    if (manage && (toggles.length === 0 || unreadable)) { result.needsOptions = true; result.manageEl = manage.el; }
    return result;
}

/** Discover the best candidate and generate a rule. notBanners: signatures of boxes to leave alone. */
export function discover(doc = document, hostname = location.hostname, notBanners = [], options = {}) {
    const candidates = findBannerCandidates(doc);
    const flagged = notBanners.length
        ? candidates.filter((c) => { const s = bannerSignature(c.el); return notBanners.some((n) => sameBox(n, s)); })
        : [];
    for (const c of candidates) {
        // Neither the flagged box itself nor a wrapper or part of it.
        if (flagged.some((f) => f.el.contains(c.el) || c.el.contains(f.el))) continue;
        const result = generateRule(c.el, hostname, options);
        if (result) return { ...result, banner: c.el, score: c.score };
    }
    return null;
}

const GENERATED = /^(?:auto|taught):/;
export const isGeneratedName = (name) => GENERATED.test(name);
/** The site a generated rule was made for, or undefined for any other rule. */
export const generatedHost = (name) => /^(?:auto|taught):([^:]+):/.exec(name)?.[1];

// Cookie tools sold to many sites, told apart by the ids and classes they put on the page.
const PRODUCTS = [
    ["OneTrust", ["#onetrust-consent-sdk", "#onetrust-banner-sdk", "#onetrust-pc-sdk"]],
    ["Cookiebot", ["#CybotCookiebotDialog"]],
    ["Didomi", ["#didomi-host"]],
    ["Quantcast", ["#qc-cmp2-container", ".qc-cmp2-container"]],
    ["TrustArc", ["#truste-consent-track", ".truste_box_overlay"]],
    ["CookieYes", [".cky-consent-container", ".cky-modal"]],
    ["Complianz", ["#cmplz-cookiebanner-container"]],
    ["Iubenda", ["#iubenda-cs-banner"]],
    ["Osano", [".osano-cm-window", ".osano-cm-dialog"]]
];

export function productOfElement(el) {
    return PRODUCTS.find(([, marks]) => el.closest(marks.join()) || el.querySelector(marks.join()))?.[0];
}

// Kept in the rule itself: its selectors may only name a wrapper around the product's own elements.
const withProduct = (body, banner) => {
    const product = productOfElement(banner);
    return product ? { ...body, product } : body;
};

/** A copy of a generated rule that applies on another site. */
export function moveRule(name, body, hostname) {
    const copy = structuredClone(body);
    for (const d of copy.detectors) d.presentMatcher = d.presentMatcher.map((m) => m.type === "url" ? hostMatcher(hostname) : m);
    return { name: name.replace(/^(auto|taught):[^:]+:/, (all, kind) => `${kind}:${hostname}:`), body: copy };
}

/** A rule we built that sets the choices but has no save step: the banner staying on screen is expected. */
export function leavesSavingToUser(name, rule) {
    return isGeneratedName(name) && !name.endsWith(":open")
        && rule.methods.some(m => m.name === "DO_CONSENT" && m.action)
        && !rule.methods.some(m => m.name === "SAVE_CONSENT" && m.action);
}

/**
 * Teach mode: build a rule from elements the user picked by hand.
 * picks = { banner: Element, manage?: Element, toggles?: [{el, type}], save?: Element,
 *           accept?: Element, reject?: Element }
 */
// Taught toggles start as "X" (unset): fill in a guess from their text, but never override a type the caller chose.
const pickType = (t) => (t.type && t.type !== "X") ? t.type : categoryFor(t.el);

/**
 * Toggles revealed by expanding a group take the category of the group's own toggle: the nearest earlier toggle
 * on the page that was not itself revealed. Returns Map(child toggle -> parent toggle).
 */
function parentToggles(toggles) {
    const inOrder = toggles.slice().sort((a, b) =>
        a.el.compareDocumentPosition(b.el) & 4 /* b follows a */ ? -1 : 1);
    const parents = new Map();
    let header = null;
    for (const t of inOrder) {
        if (t.child && header) parents.set(t, header);
        else if (!t.child) header = t;
    }
    return parents;
}

export const whereIs = (el, banner, panel) => panel && panel.contains(el) && !banner.contains(el) ? "panel" : "banner";

export function generateRuleFromPicks(picks, hostname) {
    const banner = picks.banner;
    // Teach mode records selectors while the page is still as the user saw it (opening the options can replace the banner).
    const bannerSelector = picks.bannerSelector || uniqueSelector(banner);
    const panel = picks.panel && picks.panel !== banner && !banner.contains(picks.panel) ? picks.panel : null;
    const panelSelector = panel ? (picks.panelSelector || uniqueSelector(panel)) : null;
    const parents = { banner: { selector: bannerSelector }, panel: panelSelector && { selector: panelSelector } };
    const act = (el) => {
        const known = picks.info && picks.info.get(el);
        const where = known ? known.where : whereIs(el, banner, panel);
        const selector = known ? known.selector : uniqueSelector(el, where === "panel" ? panel : banner);
        return { parent: parents[where] || parents.banner, target: { selector } };
    };
    // The label noted when the element was picked wins: it may have left the page since.
    const click = (el) => ({ type: "click", ...act(el), label: picks.info?.get(el)?.label ?? controlLabel(el) });
    const toggleList = picks.toggles || [];
    const parentOf = parentToggles(toggleList);
    const typeOf = (t) => parentOf.has(t) ? pickType(parentOf.get(t)) : pickType(t);
    // Teach mode snapshots the target while the banner is on screen; its text may differ once the options are open.
    const bannerTargetFor = (extra = {}) => picks.bannerTargetBase
        ? { ...picks.bannerTargetBase, ...extra } : bannerTarget(banner, bannerSelector, extra);
    const methods = [];

    const reveals = picks.reveals || [];
    if (picks.manage || reveals.length) {
        // Open the options, wait for the first toggle, replay any sections the user expanded, then wait for the last toggle.
        const toggles = picks.toggles || [];
        const wait = (t) => ({ type: "waitcss", ...act(t.el), retries: 20, waitTime: 150 });
        const steps = [];
        if (picks.manage) steps.push(click(picks.manage));
        if (toggles.length) steps.push(wait(toggles[0]));
        reveals.forEach(r => steps.push(click(r.el)));
        if (reveals.length && toggles.length > 1) steps.push(wait(toggles[toggles.length - 1]));
        methods.push({ name: "OPEN_OPTIONS", action: asAction(steps) });
    }

    if (picks.toggles && picks.toggles.length) {
        methods.push({
            name: "DO_CONSENT",
            action: {
                type: "consent",
                consents: picks.toggles.map(t => ({
                    type: typeOf(t),
                    matcher: { type: "checkbox", ...act(t.el) },
                    toggleAction: click(t.el)
                }))
            }
        });
        if (picks.save) methods.push({ name: "SAVE_CONSENT", action: click(picks.save) });
    } else {
        const actions = binaryActions(picks.accept && click(picks.accept), picks.reject && click(picks.reject));
        if (!actions.length) return null;
        methods.push({ name: "SAVE_CONSENT", action: { type: "list", actions } });
    }

    const hides = [{ type: "hide", target: { selector: bannerSelector } }];
    if (panelSelector) hides.push({ type: "hide", target: { selector: panelSelector } });
    if (!toggleList.length || picks.save) {
        methods.push({ name: "HIDE_CMP", action: asAction(hides) });
    }

    const name = ruleNameFor(hostname, banner).replace("auto:", "taught:");
    return {
        taught: true,
        name,
        rule: {
            [name]: withProduct({ detectors: detectorsFor(hostname, bannerTargetFor), methods }, banner)
        },
        analysis: {
            bannerSelector,
            accept: picks.accept && cleanText(picks.accept), reject: picks.reject && cleanText(picks.reject),
            save: picks.save && cleanText(picks.save), manage: picks.manage && cleanText(picks.manage),
            toggles: toggleList.map(t => ({
                label: displayLabel(t.el), type: typeOf(t), hidden: false,
                parent: parentOf.has(t) ? toggleList.indexOf(parentOf.get(t)) : undefined
            })),
            confidence: 1
        },
        banner
    };
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function panelWithToggles(root) {
    return Array.from(root.querySelectorAll(TOGGLE_SELECTOR))
        .some(el => !inVendorList(el, root) && !isNecessary(el, labelFor(el)) && !isHidden(el));
}

/** After clicking "more options": find the container that now shows the toggles. */
export function findOptionsPanel(doc, original) {
    if (original && original.isConnected && visible(original) && panelWithToggles(original)) return original;
    for (const c of findBannerCandidates(doc, { maxText: 40000 })) if (panelWithToggles(c.el)) return c.el;
    for (const d of doc.querySelectorAll(DIALOG_SELECTOR)) {
        if (visible(d) && panelWithToggles(d)) return d;
    }
    return null;
}

/**
 * Click the banner's "more options" control, wait for toggles to appear, and build one rule:
 * detector from the original banner, OPEN_OPTIONS + DO_CONSENT + SAVE_CONSENT from what the opened panel shows.
 * Returns null if nothing usable appears (e.g. the control navigates away, or reveals no toggles).
 */
export async function exploreOptions(result, doc = document, hostname = location.hostname, { timeout = 3000, interval = 150 } = {}) {
    const banner = result.banner;
    const bannerSelector = result.analysis.bannerSelector;
    // Selector must be computed before the click changes the DOM.
    const openAction = { type: "click", parent: { selector: bannerSelector }, target: sel(result.manageEl, banner), label: controlLabel(result.manageEl) };
    const manageText = result.analysis.manage;

    result.manageEl.click();
    let panel = null;
    for (const end = Date.now() + timeout; Date.now() < end && !panel;) {
        await sleep(interval);
        panel = findOptionsPanel(doc, banner);
    }
    if (!panel) return null;

    // Groups the page keeps closed (an accordion of sub-purposes): open them and read what is inside.
    const expanded = await expandSections(panel, doc, { timeout, interval });
    if (expanded) {
        const built = ruleFromExpanded(result, expanded, panel, hostname);
        if (built) return built;
    }

    const opened = generateRule(panel, hostname);
    if (!opened) return null;
    const open = opened.rule[opened.name].methods;
    const consent = open.find(m => m.name === "DO_CONSENT");
    if (!consent || consent.action.type !== "consent" || !open.some(m => m.name === "SAVE_CONSENT")) return null;

    const first = result.rule[result.name];
    const hides = [{ type: "hide", target: { selector: bannerSelector } }];
    const panelHide = open.find(m => m.name === "HIDE_CMP");
    if (panelHide && panelHide.action.target.selector !== bannerSelector) hides.push(panelHide.action);

    const methods = [
        { name: "HIDE_CMP", action: asAction(hides) },
        { name: "OPEN_OPTIONS", action: openAction },
        ...open.filter(m => m.name === "DO_CONSENT" || m.name === "SAVE_CONSENT")
    ];
    const rule = { [result.name]: { ...first, methods } };
    const analysis = { ...opened.analysis, manage: manageText, bannerSelector, confidence: Math.min(opened.analysis.confidence, 0.85) };
    return { name: result.name, rule, analysis, banner, panel };
}

const COLLAPSED = "[aria-expanded='false'], summary";

/** The control that opens the closed section holding this toggle: the nearest collapsed control among its ancestors' descendants. */
function expanderFor(input, panel) {
    for (let n = input.parentElement; n && n !== panel.parentElement; n = n.parentElement) {
        const found = Array.from(n.querySelectorAll(COLLAPSED)).filter(c => !c.contains(input) || c.tagName === "SUMMARY");
        // Prefer a control that names this section through aria-controls.
        const named = found.find(c => { const id = c.getAttribute("aria-controls"); const t = id && n.ownerDocument.getElementById(id); return t && t.contains(input); });
        const pick = named || found.find(c => !c.closest("[aria-hidden='true']") && !inClosedSection(c));
        if (pick) return pick;
    }
    return null;
}

/**
 * Open every closed section of an options panel so its switches can be read. Returns null when nothing was closed,
 * else { toggles: [{el, child}], reveals: [{el, selector}], save } with selectors taken before each click.
 */
export async function expandSections(panel, doc, { timeout = 3000, interval = 150 } = {}) {
    const all = classifyToggles(panel).filter(t => !t.necessary);
    const closed = new Set(all.filter(t => inClosedSection(t.el)).map(t => t.el));
    if (!closed.size) return null;

    const reveals = [];
    const seen = new Set();
    for (const el of closed) {
        const ex = expanderFor(el, panel);
        if (!ex || seen.has(ex)) continue;
        seen.add(ex);
        reveals.push({ el: ex, selector: uniqueSelector(ex, panel) });
    }
    if (!reveals.length) return null;
    for (const r of reveals) r.el.click();

    for (const end = Date.now() + timeout; Date.now() < end;) {
        await sleep(interval);
        if (Array.from(closed).every(el => !inClosedSection(el))) break;
    }
    const buttons = classifyButtons(panel);
    return {
        toggles: all.map(t => ({ el: t.el, type: "X", child: closed.has(t.el), shown: !inClosedSection(t.el) })).filter(t => t.shown || !t.child),
        reveals,
        save: buttons.save[0]?.el,
        opened: Array.from(closed).filter(el => !inClosedSection(el)).length
    };
}

/** Build the finished rule from an options panel whose sections were expanded, reusing the taught-rule builder. */
function ruleFromExpanded(result, expanded, panel, hostname) {
    if (!expanded.opened || !expanded.save) return null;
    const banner = result.banner;
    const bannerSelector = result.analysis.bannerSelector;
    const panelSelector = uniqueSelector(panel);
    const scoped = banner.isConnected && (panel === banner || banner.contains(panel)) ? null : panel;
    const info = new Map();
    const note = (el, selector) => info.set(el, { where: scoped ? "panel" : "banner", selector, label: controlLabel(el) });
    expanded.reveals.forEach(r => note(r.el, r.selector));
    const root = scoped || panel;
    expanded.toggles.forEach(t => note(t.el, uniqueSelector(t.el, root)));
    if (expanded.save) note(expanded.save, uniqueSelector(expanded.save, root));

    const picks = {
        banner, bannerSelector, panel: scoped, panelSelector: scoped ? panelSelector : null, info,
        manage: result.manageEl, toggles: expanded.toggles, reveals: expanded.reveals, save: expanded.save
    };
    if (result.manageEl) info.set(result.manageEl, { where: "banner", selector: uniqueSelector(result.manageEl, banner), label: controlLabel(result.manageEl) });
    const built = generateRuleFromPicks(picks, hostname);
    if (!built) return null;
    // Detect the original banner, not whatever the page swapped it for.
    const first = result.rule[result.name];
    const body = built.rule[built.name];
    body.detectors = first.detectors;
    if (first.product) body.product = first.product;
    const name = result.name;
    return {
        name, rule: { [name]: body },
        analysis: { ...built.analysis, manage: result.analysis.manage, confidence: 0.85 },
        banner, panel
    };
}

/** Rule for the page that "more options" navigates to: this page only opens the options page, nothing else. */
export function openerRule(result) {
    const first = result.rule[result.name];
    const name = result.name + ":open";
    return {
        name,
        rule: { [name]: {
            detectors: first.detectors,
            methods: [
                { name: "OPEN_OPTIONS", action: { type: "click", parent: { selector: result.analysis.bannerSelector }, target: sel(result.manageEl, result.banner) } },
                { name: "DO_CONSENT" },
                { name: "SAVE_CONSENT" }
            ]
        } }
    };
}

export const CONSENT_TYPE_NAMES = {
    A: "Preferences", B: "Performance", D: "Information storage", E: "Content", F: "Advertising", X: "Other"
};
