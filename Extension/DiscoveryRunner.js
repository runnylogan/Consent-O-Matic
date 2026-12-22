import ConsentEngine from "./ConsentEngine.js";
import CMP from "./CMP.js";
import Tools from "./Tools.js";
import { discover, exploreOptions, openerRule } from "./Discovery.js";
import { showReview, teachMode, showChoicePrompt } from "./DiscoveryUI.js";
import { localGet, localSet, localRemove } from "./storage.js";

let started = false;
let manual = false;   // the user started teaching: automatic discovery stands down
let panelOpen = false; // one of our panels is on screen (or being worked through): never stack another

const DISMISS_KEY = "discoveryDismissed";
const DISMISS_MS = 7 * 24 * 3600 * 1000;
// Testing build: "Not now" is not remembered. Set to true to bring back the week-long quiet period.
const REMEMBER_NOT_NOW = false;

// A "Not now" lasts a week, but a new extension version starts fresh so a fix is not hidden behind an old dismissal.
function getDismissed() {
    const version = chrome.runtime.getManifest().version;
    return new Promise((resolve) => chrome.storage.local.get({ [DISMISS_KEY]: {}, discoveryDismissedFor: version }, (r) => {
        if (r.discoveryDismissedFor !== version) {
            chrome.storage.local.set({ [DISMISS_KEY]: {}, discoveryDismissedFor: version }, () => resolve({}));
        } else resolve(r[DISMISS_KEY]);
    }));
}

async function forgetDismissal(host) {
    const d = await getDismissed();
    if (d[host]) { delete d[host]; await localSet(DISMISS_KEY, d); }
}

async function dismissHost(host) {
    if (!REMEMBER_NOT_NOW) return;
    const d = await getDismissed();
    d[host] = Date.now();
    await localSet(DISMISS_KEY, d);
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

async function waitForCandidate(tries = 12, interval = 750) {
    for (let i = 0; i < tries; i++) {
        if (document.body) {
            const found = discover(document, location.hostname);
            if (found) return found;
        }
        await new Promise((r) => setTimeout(r, interval));
    }
    return null;
}

async function reviewAndSave(ctx, result, dry) {
    const { host, consentTypes, onHandled } = ctx;
    for (;;) {
        const decision = await showReview(result, dry);
        if (decision.action === "dismiss") { await dismissHost(host); return; }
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
        await forgetDismissal(ctx.host);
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
    if (generalSettings && generalSettings.discoveryEnabled === false) { console.info("Consent-O-Matic discovery: switched off in settings"); return; }

    const dismissed = REMEMBER_NOT_NOW ? (await getDismissed())[host] : undefined;
    if (REMEMBER_NOT_NOW && dismissed && Date.now() - dismissed < DISMISS_MS) {
        console.info("Consent-O-Matic discovery: you dismissed " + host + " " + Math.round((Date.now() - dismissed) / 3600000) + "h ago; staying quiet until " + new Date(dismissed + DISMISS_MS).toLocaleString());
        return;
    }

    started = true;
    console.info("Consent-O-Matic discovery: started on " + host + (ctx.engineSawCMP ? " (a known rule ran first)" : ""));
    // A known rule ran first: give it time to clear its banner, then look for one that is still showing.
    if (ctx.engineSawCMP) {
        await new Promise((r) => setTimeout(r, 4000));
        // Its banner is gone (or never showed): the known rule did its job, and whatever keyword-bearing widget is left
        // on the page (a "cookie settings" button, a footer) is not a banner to learn.
        if (ctx.knownBannerShowing && !ctx.knownBannerShowing()) {
            console.info("Consent-O-Matic discovery: the known rule's banner is no longer showing, nothing to do");
            return;
        }
    }
    let result = await waitForCandidate();
    if (manual) return;
    if (!result) { console.info("Consent-O-Matic discovery: no banner showing, nothing to do"); return; } // say nothing on the page
    console.info("Consent-O-Matic discovery: banner found" + (result.needsOptions ? " with a more-options control" : ""));

    panelOpen = true;
    try {
        await offerRule(ctx, result);
    } finally {
        panelOpen = false;
    }
}

/** The part of discovery that talks to the user about a banner it found. */
async function offerRule(ctx, result) {
    const { host } = ctx;
    // Came here from a "more options" link on another page: save that page's opener rule together with this one.
    const pending = await takePending();
    if (pending && !result.needsOptions && result.rule[result.name].methods.some((m) => m.name === "DO_CONSENT" && m.action && m.action.type === "consent")) {
        result.openerRule = pending.openerRule;
    }

    if (result.needsOptions) {
        const choice = await showChoicePrompt("This banner has more options",
            "It has a “" + result.analysis.manage + "” control. Open it so I can set your preferences there instead of just accepting or rejecting?",
            [["open", "Open it", true], ["binary", "Just accept/reject", false], ["no", "Not now", false]]);
        if (choice === "no") { await dismissHost(host); return; }
        if (choice === "open") {
            const opener = openerRule(result);
            await localSet(PENDING_KEY, { ts: Date.now(), fromOrigin: location.origin, openerRule: opener.rule }); // survives if the control navigates to another page
            const opened = await exploreOptions(result);
            await localRemove(PENDING_KEY);
            if (opened) {
                opened.reloadAfterSave = true;
                await reviewAndSave(ctx, opened, { ok: true, detail: "Opened the options and read " + opened.analysis.toggles.length + " choices" });
                return;
            }
            // Nothing appeared in place: either it navigated (pending was kept for the next page) or it opens nothing readable.
            const choice2 = await showChoicePrompt("Couldn’t read the options",
                "Nothing I can read appeared. Show me which buttons to use?", [["teach", "Teach it", true], ["no", "Not now", false]]);
            if (choice2 !== "teach") { await dismissHost(host); return; }
            const taught = await teachMode(host);
            if (taught) await reviewAndSave(ctx, taught, taught.dryRun);
            return;
        }
    }

    let dry = dryRun(result.rule);
    if (!dry.ok) {
        // Found a banner, but the generated rule does not hold up: fall back to teach mode.
        const choice = await showFallbackPrompt();
        if (choice !== "teach") { await dismissHost(host); return; }
        const { openerRule: opener } = result;
        result = await teachMode(host);
        if (!result) return;
        result.openerRule = opener;
        dry = result.dryRun;
    }

    await reviewAndSave(ctx, result, dry);
}

function showFallbackPrompt() {
    return showChoicePrompt("Cookie banner not recognised",
        "I found a banner but couldn’t verify a rule for it. Show me which buttons to use?",
        [["teach", "Teach it", true], ["no", "Not now", false]]);
}
