import ConsentEngine from "./ConsentEngine.js";
import CMP from "./CMP.js";
import Tools from "./Tools.js";
import GDPRConfig from "./GDPRConfig.js";
import { discover, exploreOptions, openerRule, bannerSignature, classifyToggles, classifyButtons, oneClickRejects, controlLabel, generatedHost, productOfElement, moveRule } from "./Discovery.js";
import { showReview, teachMode, showChoicePrompt } from "./DiscoveryUI.js";
import { localGet, localSet, localRemove } from "./storage.js";

let started = false;
let manual = false;   // the user started teaching: automatic discovery stands down
let panelOpen = false; // one of our panels is on screen (or being worked through): never stack another

// Boxes the user said are not cookie banners, by site.
const NOT_BANNER_KEY = "discoveryNotBanner";
const NOT_BANNER_MAX = 20;

async function flagNotBanner(host, signature) {
    const all = await localGet(NOT_BANNER_KEY, {});
    all[host] = [...(all[host] || []), signature].slice(-NOT_BANNER_MAX);
    await localSet(NOT_BANNER_KEY, all);
}

// Teaching a site is how to undo a mistaken flag.
async function forgetNotBanners(host) {
    const all = await localGet(NOT_BANNER_KEY, {});
    if (all[host]) { delete all[host]; await localSet(NOT_BANNER_KEY, all); }
}

/** Every {parent,target} selector pair in a rule must resolve on the live page. */
function collectTargets(node, out = []) {
    if (Array.isArray(node)) node.forEach((n) => collectTargets(n, out));
    else if (node && typeof node === "object") {
        if (node.target && node.target.selector) out.push({ parent: node.parent, target: node.target });
        Object.values(node).forEach((v) => collectTargets(v, out));
    }
    return out;
}

/** Any if-allow-all action whose two branches click the same element is a broken rule. */
function sameButtonBranches(node) {
    if (Array.isArray(node)) { for (const n of node) { const r = sameButtonBranches(n); if (r) return r; } return null; }
    if (!node || typeof node !== "object") return null;
    if (node.trueAction && node.falseAction && node.trueAction.target && node.falseAction.target) {
        const a = Tools.find(node.trueAction).target, b = Tools.find(node.falseAction).target;
        if (a && b && a === b) return node.trueAction.target.selector;
    }
    for (const v of Object.values(node)) { const r = sameButtonBranches(v); if (r) return r; }
    return null;
}

/** Non-destructive check: instantiate the rule with the real engine classes, never click. */
export function dryRun(rule) {
    const name = Object.keys(rule)[0];
    try {
        const cmp = new CMP(name, rule[name]);
        if (!cmp.detect()) return { ok: false, detail: "Detector does not match the banner" };
        if (!cmp.isShowing()) return { ok: false, detail: "Banner is not showing" };
        for (const { parent, target } of collectTargets(rule[name].methods)) {
            const r = Tools.find({ parent, target });
            if (r.target == null) return { ok: false, detail: "Could not resolve " + target.selector };
        }
        const methods = rule[name].methods;
        if (!methods.some((m) => m.name === "SAVE_CONSENT" && m.action)) {
            return { ok: false, detail: "No button found that saves the choices" };
        }
        const same = sameButtonBranches(rule[name].methods);
        if (same) return { ok: false, detail: "Accept and reject resolve to the same element (" + same + ")" };
        return { ok: true, detail: "All selectors resolved" };
    } catch (e) {
        return { ok: false, detail: String(e) };
    }
}

/** Every click in a rule, with where it sits in it. */
function clicksIn(node, out = []) {
    if (Array.isArray(node)) node.forEach((n) => clicksIn(n, out));
    else if (node && typeof node === "object") {
        if (node.type === "click") out.push(node);
        else Object.values(node).forEach((v) => clicksIn(v, out));
    }
    return out;
}

/** Without clicking anything: is every button and switch of the rule here, saying what it said, with no switch it misses? */
function sameControls(rule, banner, rejectOnly) {
    const name = Object.keys(rule)[0];
    if (!dryRun(rule).ok) return false;
    const clicks = clicksIn(rule[name].methods);
    const found = new Set();
    for (const c of clicks) {
        const el = Tools.find(c).target;
        if (!c.label || !el || controlLabel(el) !== c.label) return false;
        found.add(el);
    }
    const consent = rule[name].methods.find((m) => m.name === "DO_CONSENT")?.action;
    // Accept-or-reject must not stand in for choices this banner offers and the other site's did not.
    const buttons = classifyButtons(banner);
    const oneClicks = rejectOnly ? oneClickRejects(buttons) : [];
    // A one-click button beats setting switches; a rule that presses it may pass over the banner's other choices.
    if (oneClicks.length && (consent || !oneClicks.some((b) => found.has(b.el)))) return false;
    if (!consent) {
        const { acceptAll, rejectAll, manage } = buttons;
        if (!oneClicks.length && (manage.length || classifyToggles(banner).some((t) => !t.necessary))) return false;
        if ([...acceptAll, ...rejectAll].some((b) => !found.has(b.el))) return false;
    }
    for (const c of consent?.consents || []) {
        const box = Tools.find({ target: c.toggleAction.parent || c.toggleAction.target }).target;
        if (box && classifyToggles(box).some((t) => !t.necessary && !found.has(t.el))) return false;
    }
    return clicks.length > 0;
}

/** What the review card shows for a rule that came from another site. */
function describeRule(body) {
    const method = (name) => body.methods.find((m) => m.name === name)?.action;
    const save = clicksIn(method("SAVE_CONSENT"));
    const binary = save.length > 1 || method("SAVE_CONSENT")?.type === "list";
    const either = method("SAVE_CONSENT")?.actions?.find((a) => a.type === "ifallowall");
    return {
        accept: either?.trueAction?.label, reject: either?.falseAction?.label,
        save: binary ? undefined : save[0]?.label,
        manage: clicksIn(method("OPEN_OPTIONS"))[0]?.label,
        toggles: (method("DO_CONSENT")?.consents || []).map((c) => ({ label: c.toggleAction.label, type: c.type })),
        confidence: 1
    };
}

/** A rule saved on another site that uses the same cookie product and fits this page exactly, or null. */
export function matchSavedRule(customRules, host, banner, { rejectOnly = false } = {}) {
    const product = productOfElement(banner);
    if (!product) return null;
    for (const [name, body] of Object.entries(customRules)) {
        const from = generatedHost(name);
        // ":open" rules only lead to another page, so there is nothing to compare.
        if (!from || from === host || name.endsWith(":open") || body.product !== product) continue;
        try {
            const moved = moveRule(name, body, host);
            const rule = { [moved.name]: moved.body };
            if (sameControls(rule, banner, rejectOnly)) return { name: moved.name, rule, analysis: describeRule(moved.body), banner, reusedFrom: from, product };
        } catch (e) { console.warn("Quietly discovery: could not check the rule from " + from, e); }
    }
    return null;
}

function applyTypes(result, types) {
    const name = result.name;
    const method = result.rule[name].methods.find((m) => m.name === "DO_CONSENT");
    if (method && method.action.type === "consent" && types) {
        method.action.consents.forEach((c, i) => { if (types[i]) c.type = types[i]; });
    }
}

const PENDING_KEY = "discoveryPending";
const PENDING_MS = 2 * 60 * 1000;

async function takePending() {
    const p = await localGet(PENDING_KEY, null);
    await localRemove(PENDING_KEY);
    if (!p || Date.now() - p.ts >= PENDING_MS) return null;
    // Only when we arrived from the page that opened it: another tab must not pick up this opener rule.
    try { if (new URL(document.referrer).origin !== p.fromOrigin) return null; } catch (e) { return null; }
    return p;
}

async function waitForCandidate(notBanners, options, tries = 12, interval = 750) {
    for (let i = 0; i < tries; i++) {
        if (document.body) {
            const found = discover(document, location.hostname, notBanners, options);
            if (found) return found;
        }
        await new Promise((r) => setTimeout(r, interval));
    }
    return null;
}

/** notBanner: how to remember that the detected box is not a banner; absent when the user picked it themselves. */
async function reviewAndSave(ctx, result, dry, notBanner) {
    const { host } = ctx;
    for (;;) {
        const decision = await showReview(result, dry);
        if (decision.action === "dismiss") return;
        if (decision.action === "notBanner") { if (notBanner) await notBanner(); return; }
        if (decision.action === "teach") {
            const taught = await teachMode(host);
            if (!taught) continue;
            taught.openerRule = result.openerRule; // teaching this page again does not change how it was reached
            result = taught; dry = taught.dryRun;
            continue;
        }
        applyTypes(result, decision.types);
        break;
    }

    await saveAndRun(ctx, result);
}

async function saveAndRun({ consentTypes, onHandled }, result) {
    // Callback form: in every browser this resolves only once the background has stored the rule.
    const add = (rule) => new Promise((resolve) => chrome.runtime.sendMessage("AddCustomRule|" + JSON.stringify(rule), resolve));
    await add(result.rule);
    if (result.openerRule) await add(result.openerRule);

    started = true; // the page is now mid-way through the new rule: do not discover again on what is left of it
    if (result.reloadAfterSave) { location.reload(); return; }

    // Run it straight away so the user sees it work rather than reloading.
    ConsentEngine.singleton = new ConsentEngine(result.rule, consentTypes, onHandled);
}

/** Manual teach mode, started from the popup. */
export async function startTeach(ctx) {
    if (panelOpen) return;
    panelOpen = manual = started = true;
    try {
        await forgetNotBanners(ctx.host);
        const result = await teachMode(ctx.host);
        if (!result) return;
        await reviewAndSave(ctx, result, result.dryRun);
    } finally {
        panelOpen = false;
    }
}

/** Automatic discovery after the engine found nothing. Stays silent when the page has no banner. */
export async function runDiscovery(ctx) {
    const { host, generalSettings } = ctx;
    if (started) return;
    if (generalSettings && generalSettings.discoveryEnabled === false) { console.info("Quietly discovery: switched off in settings"); return; }

    started = true;
    console.info("Quietly discovery: started on " + host + (ctx.engineSawCMP ? " (a known rule ran first)" : ""));
    // A known rule ran first: give it time to clear its banner, then look for one that is still showing.
    if (ctx.engineSawCMP) {
        await new Promise((r) => setTimeout(r, 4000));
        // Its banner is gone (or never showed): the known rule did its job, and whatever keyword-bearing widget is left
        // on the page (a "cookie settings" button, a footer) is not a banner to learn.
        if (ctx.knownBannerShowing && !ctx.knownBannerShowing()) {
            console.info("Quietly discovery: the known rule's banner is no longer showing, nothing to do");
            return;
        }
    }
    const rejectOnly = !Object.values(ctx.consentTypes).includes(true);
    let result = await waitForCandidate((await localGet(NOT_BANNER_KEY, {}))[host], { rejectOnly });
    if (manual) return;
    if (!result) { console.info("Quietly discovery: no banner showing, nothing to do"); return; } // say nothing on the page
    console.info("Quietly discovery: banner found" + (result.needsOptions ? " with a more-options control" : ""));

    panelOpen = true;
    try {
        await offerRule({ ...ctx, rejectOnly }, result);
    } finally {
        panelOpen = false;
    }
}

/** The part of discovery that talks to the user about a banner it found. */
async function offerRule(ctx, result) {
    const { host, rejectOnly } = ctx;
    // Taken now: opening the options can change or remove the banner.
    const signature = bannerSignature(result.banner);
    const notBanner = () => flagNotBanner(host, signature);
    // Came here from a "more options" link on another page: save that page's opener rule together with this one.
    const pending = await takePending();
    if (pending && !result.needsOptions && (result.pressNow || result.rule[result.name].methods.some((m) => m.name === "DO_CONSENT" && m.action && m.action.type === "consent"))) {
        result.openerRule = pending.openerRule;
    }

    // The user allows nothing and the banner has a button for exactly that: press it, with nothing to ask.
    // Saving replaces the site's earlier rules, so where there is one the review card asks first.
    const saved = await GDPRConfig.getCustomRuleLists();
    if (result.pressNow && dryRun(result.rule).ok && !Object.keys(saved).some((name) => generatedHost(name) === host)) {
        await saveAndRun(ctx, result);
        return;
    }

    const reused = !pending && matchSavedRule(saved, host, result.banner, { rejectOnly });
    if (reused) {
        await reviewAndSave(ctx, reused, { ok: true, detail: "Every button and switch matches" }, notBanner);
        return;
    }

    if (result.needsOptions) {
        // Named for what the other button will really do with these settings.
        const { accept, reject, manage } = result.analysis;
        const press = Object.values(ctx.consentTypes).includes(false) ? reject : accept;
        // With no way to record anything there is no second choice to offer.
        const records = result.rule[result.name].methods.some((m) => m.name === "SAVE_CONSENT");
        const other = records && ["binary", press ? "Use “" + press + "”" : "Just hide it", false];
        const choice = await showChoicePrompt("This banner has more options",
            "It has a “" + manage + "” control. Open it so I can set your preferences there?",
            [["open", "Open it", true], other, ["no", "Not a banner", false]].filter(Boolean));
        if (choice === "no") await notBanner();
        if (choice === "no" || choice === "close") return;
        if (choice === "open") {
            const opener = openerRule(result);
            await localSet(PENDING_KEY, { ts: Date.now(), fromOrigin: location.origin, openerRule: opener.rule }); // survives if the control navigates to another page
            const opened = await exploreOptions(result);
            await localRemove(PENDING_KEY);
            if (opened) {
                opened.reloadAfterSave = true;
                await reviewAndSave(ctx, opened, { ok: true, detail: "Opened the options and read " + opened.analysis.toggles.length + " choices" }, notBanner);
                return;
            }
            // Nothing appeared in place: either it navigated (pending was kept for the next page) or it opens nothing readable.
            const choice2 = await showChoicePrompt("Couldn’t read the options",
                "Nothing I can read appeared. Show me which buttons to use?", [["teach", "Teach it", true], ["no", "Not a banner", false]]);
            if (choice2 === "no") await notBanner();
            if (choice2 !== "teach") return;
            const taught = await teachMode(host);
            if (taught) await reviewAndSave(ctx, taught, taught.dryRun);
            return;
        }
    }

    let dry = dryRun(result.rule);
    if (!dry.ok) {
        // Found a banner, but the generated rule does not hold up: fall back to teach mode.
        const choice = await showFallbackPrompt();
        if (choice === "no") await notBanner();
        if (choice !== "teach") return;
        const { openerRule: opener } = result;
        result = await teachMode(host);
        if (!result) return;
        result.openerRule = opener;
        dry = result.dryRun;
    }

    await reviewAndSave(ctx, result, dry, notBanner);
}

function showFallbackPrompt() {
    return showChoicePrompt("Cookie banner not recognised",
        "I found a banner but couldn’t verify a rule for it. Show me which buttons to use?",
        [["teach", "Teach it", true], ["no", "Not a banner", false]]);
}
