import test from "node:test";
import assert from "node:assert/strict";
import { JSDOM } from "jsdom";

globalThis.CSS = { escape: (s) => String(s).replace(/([^a-zA-Z0-9_\u00A0-\uFFFF-])/g, "\\$1").replace(/^(\d)/, "\\3$1 ") };
globalThis.chrome = { storage: { local: {}, sync: {} }, runtime: {} };

const Discovery = await import("../Extension/Discovery.js");
const { discover, generateRuleFromPicks, exploreOptions } = Discovery;
const { dryRun } = await import("../Extension/DiscoveryRunner.js");
const ConsentEngine = (await import("../Extension/ConsentEngine.js")).default;
const Consent = (await import("../Extension/Consent.js")).default;
ConsentEngine.debugValues = { debugLog: !!process.env.DBG };
ConsentEngine.generalSettings = {};
ConsentEngine.topFrameUrl = "a.test";
ConsentEngine.singleton = { pipEnabled: false, registerClick() {} };

function load(html) {
    const dom = new JSDOM(`<!doctype html><body><main><h1>Site</h1></main>${html}</body>`, { pretendToBeVisual: true });
    globalThis.window = dom.window;
    globalThis.document = dom.window.document;
    for (const k of ["Node", "Element", "HTMLElement", "MouseEvent"]) globalThis[k] = dom.window[k];
    // jsdom has no layout; the engine treats a zero-height banner as not showing.
    Object.defineProperty(dom.window.HTMLElement.prototype, "offsetHeight", { get: () => 10, configurable: true });
    Object.defineProperty(dom.window.HTMLElement.prototype, "offsetParent", { get() { return this.parentElement; }, configurable: true });
    return dom.window.document;
}
const methodsOf = (r) => r.rule[r.name].methods;
const step = (r, name) => methodsOf(r).find((m) => m.name === name);

for (const [attrs, allow, clicked] of [
    ['role="switch" aria-checked="false"', false, 0], ['role="switch" aria-checked="true"', false, 1],
    ['role="checkbox" aria-checked="false"', true, 1], ['role="checkbox" aria-checked="true"', true, 0],
    ['role="switch"', false, 0]
]) {
    test(`toggle <div ${attrs}> with consent ${allow} is clicked ${clicked} times`, async () => {
        const doc = load(`<div id="t" ${attrs}></div>`);
        let n = 0;
        doc.querySelector("#t").addEventListener("click", () => n++);
        const target = { selector: "#t" };
        await new Consent({ type: "F", matcher: { type: "checkbox", target }, toggleAction: { type: "click", target } }, {}).setEnabled(allow);
        assert.equal(n, clicked);
    });
}

const banner = (inner) => `<div id="cookie-banner" role="dialog" style="position:fixed">
  <p>We use cookies for consent, analytics and advertising.</p>${inner}</div>`;
const TOGGLE = `<label><input type="checkbox" id="mk"> Marketing and advertising</label>`;

test("toggles with no save button never use Accept all or Reject all as the save step", () => {
    load(banner(`${TOGGLE}<button>Accept all</button><button>Reject all</button>`));
    const found = discover(document, "a.test");
    assert.equal(step(found, "SAVE_CONSENT"), undefined);
    assert.equal(step(found, "HIDE_CMP"), undefined, "banner stays for the user to save");
});

test("hidden toggles with only an Accept button are not saved by accepting", () => {
    load(banner(`<button id="m">Cookie settings</button><button id="ok">Accept all</button>
      <div style="display:none">${TOGGLE}</div>`));
    const found = discover(document, "a.test");
    assert.ok(!step(found, "DO_CONSENT"));
    assert.equal(found.needsOptions, true, "offers to open the options instead");
});

test("taught toggles with no Save pick do not fall back to reject or accept", () => {
    load(banner(`${TOGGLE}<button id="r">Reject all</button>`));
    const built = generateRuleFromPicks({
        banner: document.querySelector("#cookie-banner"),
        toggles: [{ el: document.querySelector("#mk"), type: "F" }], reject: document.querySelector("#r")
    }, "a.test");
    assert.equal(step(built, "SAVE_CONSENT"), undefined);
    assert.equal(step(built, "HIDE_CMP"), undefined);
});

test("an opened panel with no save button builds no rule", async () => {
    load(banner(`<button id="m">More options</button><button>Accept all</button>`));
    const found = discover(document, "a.test");
    found.manageEl.addEventListener("click", () => found.banner.insertAdjacentHTML("beforeend", TOGGLE));
    assert.equal(await exploreOptions(found, document, "a.test", { timeout: 300, interval: 20 }), null);
});

test("a binary rule never clicks Manage", () => {
    load(banner(`<button id="m">Manage settings</button><button id="ok">Accept all</button>`));
    const found = discover(document, "a.test");
    assert.equal(step(found, "OPEN_OPTIONS"), undefined);
    assert.equal(found.needsOptions, true);
});

test("hidden toggles with no accept, reject or save never yield a rule that only hides the banner", () => {
    load(banner(`<button id="m">Cookie settings</button><div style="display:none">${TOGGLE}</div>`));
    const found = discover(document, "a.test");
    assert.equal(step(found, "HIDE_CMP"), undefined);
    assert.match(dryRun(found.rule).detail, /No button found/);
});

test("hidden toggles without a Manage control still give a usable accept/reject rule", () => {
    load(banner(`<button>Accept all</button><button>Reject all</button><div style="display:none">${TOGGLE}</div>`));
    const found = discover(document, "a.test");
    assert.equal(step(found, "DO_CONSENT"), undefined);
    assert.equal(dryRun(found.rule).ok, true);
});

test("a rule that leaves saving to the user is recognised, so discovery stays quiet", () => {
    load(banner(TOGGLE));
    const built = generateRuleFromPicks({ banner: document.querySelector("#cookie-banner"),
        toggles: [{ el: document.querySelector("#mk"), type: "F" }] }, "a.test");
    assert.equal(Discovery.leavesSavingToUser(built.name, built.rule[built.name]), true);
    assert.equal(Discovery.leavesSavingToUser("OneTrust", built.rule[built.name]), false, "downloaded rules are unaffected");
});
