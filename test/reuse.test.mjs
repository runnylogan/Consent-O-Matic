import test from "node:test";
import assert from "node:assert/strict";
import { JSDOM } from "jsdom";

globalThis.CSS = { escape: (s) => String(s) };
const dom = new JSDOM(`<!doctype html><body></body>`, { url: "https://b.test/", pretendToBeVisual: true });
for (const k of ["window", "document", "location", "MutationObserver", "Node", "Element", "HTMLElement", "MouseEvent", "KeyboardEvent", "Event"]) globalThis[k] = k === "window" ? dom.window : dom.window[k];
const roots = [];
// jsdom has no layout; the engine reads this to tell whether a banner is showing.
Object.defineProperty(dom.window.HTMLElement.prototype, "offsetHeight", { get: () => 10 });
const attach = dom.window.Element.prototype.attachShadow;
dom.window.Element.prototype.attachShadow = function (o) { const r = attach.call(this, o); roots.push(r); return r; };

const data = {};
const local = {
    get(defaults, cb) { cb(Object.fromEntries(Object.keys(defaults).map(k => [k, k in data ? data[k] : defaults[k]]))); },
    set(obj, cb) { Object.assign(data, structuredClone(obj)); cb && cb(); },
    remove(keys, cb) { [].concat(keys).forEach(k => delete data[k]); cb && cb(); }
};
const sent = [];
globalThis.chrome = {
    storage: { local, sync: local },
    runtime: { getManifest: () => ({ version: "1" }), sendMessage: (m, cb) => { sent.push(m); cb && cb(); return Promise.resolve(); } }
};

const { discover } = await import("../Extension/Discovery.js");
const { matchSavedRule } = await import("../Extension/DiscoveryRunner.js");
const ConsentEngine = (await import("../Extension/ConsentEngine.js")).default;
ConsentEngine.debugValues = {};
ConsentEngine.generalSettings = {};
ConsentEngine.topFrameUrl = "b.test";

const banner = ({ ads = "Advertising cookies", extra = "", save = "Save my choices", id = "onetrust-banner-sdk" } = {}) =>
    `<div id="${id}" role="dialog" style="position:fixed"><p>We use cookies. Choose what you allow.</p>
    <label><input type="checkbox" id="ot-ads"> ${ads}</label>
    <label><input type="checkbox" id="ot-stats"> Analytics cookies</label>${extra}
    <button id="ot-save">${save}</button></div>`;
const page = (html) => { document.body.innerHTML = html; document.querySelectorAll("html > div").forEach((n) => n.remove()); roots.length = 0; };

// The rule as saved on the first site.
page(banner());
const source = discover(document, "a.test");
const saved = JSON.parse(JSON.stringify(source.rule));

test("a saved rule is recognised as belonging to a cookie product", () => {
    assert.equal(saved[source.name].product, "OneTrust");
});

test("the same product with the same controls gets the rule, moved to this site", () => {
    page(banner());
    const found = matchSavedRule(saved, "b.test", document.querySelector("#onetrust-banner-sdk"));
    assert.ok(found);
    assert.match(found.name, /^auto:b\.test:/);
    assert.equal(found.reusedFrom, "a.test");
    assert.deepEqual(found.analysis.toggles.map((t) => t.label), ["Advertising cookies", "Analytics cookies"]);
    assert.equal(found.analysis.save, "Save my choices");
    assert.match(JSON.stringify(found.rule[found.name].detectors), /b\\\\\.test/);
    assert.doesNotMatch(JSON.stringify(found.rule[found.name].detectors), /a\\\\\.test/);
});

test("anything that differs means no reuse", () => {
    const tryOn = (opts, host = "b.test") => {
        page(banner(opts));
        return matchSavedRule(saved, host, document.querySelector("[role=dialog]"));
    };
    assert.equal(tryOn({ ads: "Essential partner cookies for sales" }), null, "switch relabelled");
    assert.equal(tryOn({ save: "Accept all" }), null, "button relabelled");
    assert.equal(tryOn({ extra: "<label><input type='checkbox' id='new'> Social media cookies</label>" }), null, "extra switch");
    assert.equal(tryOn({ id: "my-own-banner" }), null, "not the product");
    assert.equal(tryOn({}, "a.test"), null, "the rule's own site");
    const unlabelled = JSON.parse(JSON.stringify(saved, (k, v) => k === "label" ? undefined : v));
    page(banner());
    assert.equal(matchSavedRule(unlabelled, "b.test", document.querySelector("[role=dialog]")), null, "saved before labels");
});

test("discovery offers the other site's rule and saves it on one click", async () => {
    page(banner());
    data.customRuleLists = saved;
    const runner = await import("../Extension/DiscoveryRunner.js?visit=1");
    runner.runDiscovery({ host: "b.test", consentTypes: {}, generalSettings: {}, onHandled: () => {} }).catch((e) => console.error(e));
    await new Promise((r) => setTimeout(r, 40));
    const card = roots.find((r) => r.host.isConnected);
    assert.match(card.textContent, /Same OneTrust banner as a\.test/);
    // The header captures the pointer for dragging, so a mouse click on a button inside it never arrives.
    assert.equal(card.querySelector("button[aria-label=Close]").closest("header"), null);
    Array.from(card.querySelectorAll("button")).find((b) => b.textContent === "Save").click();
    await new Promise((r) => setTimeout(r, 40));
    const added = sent.filter((m) => m.startsWith("AddCustomRule|"));
    assert.equal(added.length, 1);
    assert.match(Object.keys(JSON.parse(added[0].slice(14)))[0], /^auto:b\.test:/);
});

// Seen in a real browser: the box discovery picks can be a wrapper, so the rule's selectors never name the product.
test("a banner inside a plain wrapper still passes its rule on", () => {
    const wrapped = () => `<div class="consent-wrap" style="position:fixed">${banner().replace(' style="position:fixed"', "")}</div>`;
    ConsentEngine.topFrameUrl = "b.test";
    page(wrapped());
    const first = discover(document, "a.test");
    assert.equal(first.banner.className, "consent-wrap");
    page(wrapped());
    assert.ok(matchSavedRule(JSON.parse(JSON.stringify(first.rule)), "b.test", document.querySelector(".consent-wrap")));
});

test("an accept/reject rule is not passed to a banner that offers choices", () => {
    ConsentEngine.topFrameUrl = "b.test";
    const simple = (extra = "") => `<div id="onetrust-banner-sdk" role="dialog" style="position:fixed"><p>We use cookies on this site, among others.</p>
        <button id="yes">Accept all</button><button id="no">Reject all</button>${extra}</div>`;
    page(simple());
    const rule = JSON.parse(JSON.stringify(discover(document, "a.test").rule));
    const tryOn = (extra) => { page(simple(extra)); return matchSavedRule(rule, "b.test", document.querySelector("[role=dialog]")); };
    assert.ok(tryOn(""), "same simple banner");
    assert.equal(tryOn("<label><input type='checkbox'> Advertising cookies</label>"), null, "has switches");
    assert.equal(tryOn("<button>Cookie settings</button>"), null, "has more options");
});

test("an accept-only rule is not passed to a banner that can also reject", () => {
    ConsentEngine.topFrameUrl = "b.test";
    const only = (extra = "") => `<div id="onetrust-banner-sdk" role="dialog" style="position:fixed"><p>We use cookies on this site, among others.</p>
        <button id="yes">Accept all</button>${extra}</div>`;
    page(only());
    const rule = JSON.parse(JSON.stringify(discover(document, "a.test").rule));
    page(only());
    assert.ok(matchSavedRule(rule, "b.test", document.querySelector("[role=dialog]")));
    page(only(`<button id="no">Reject all</button>`));
    assert.equal(matchSavedRule(rule, "b.test", document.querySelector("[role=dialog]")), null);
});
