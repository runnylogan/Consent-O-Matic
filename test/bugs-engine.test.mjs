import test from "node:test";
import assert from "node:assert/strict";
import { JSDOM } from "jsdom";

const dom = new JSDOM(`<!doctype html><body><div class="fronttab"></div><div id="banner"><button id="open">More</button></div><p id="bare">x</p></body>`,
    { url: "https://a.test/", pretendToBeVisual: true });
const w = dom.window;
for (const k of ["document", "location", "MutationObserver", "Node", "Element", "HTMLElement", "MouseEvent", "NodeFilter"]) globalThis[k] = w[k];
globalThis.window = w;
Object.defineProperty(w.HTMLElement.prototype, "offsetHeight", { get: () => 10 });
Object.defineProperty(globalThis, "navigator", { configurable: true, value: { language: "xx" } });
const data = { debugFlags: { debugTranslations: true } };
const area = { get(d, cb) { cb(Object.fromEntries(Object.keys(d).map(k => [k, k in data ? data[k] : d[k]]))); }, set(o, cb) { cb && cb(); } };
globalThis.chrome = { storage: { local: area, sync: area }, runtime: {}, tabs: { query() {} } };

const ConsentEngine = (await import("../Extension/ConsentEngine.js")).default;
const CMP = (await import("../Extension/CMP.js")).default;
const target = (selector) => ({ target: { selector } });
const detectors = [{ presentMatcher: [{ type: "css", ...target("#banner") }], showingMatcher: [{ type: "css", ...target("#banner") }] }];

test("the skip-open-method setting skips OPEN_OPTIONS", async () => {
    let opened = 0;
    document.querySelector("#open").addEventListener("click", () => opened++);
    ConsentEngine.debugValues = { skipOpenMethod: true, skipHideMethod: true };
    ConsentEngine.generalSettings = {};
    ConsentEngine.topFrameUrl = "a.test";
    const result = await new Promise((resolve) => {
        ConsentEngine.singleton = new ConsentEngine({ r: { detectors, methods: [{ name: "OPEN_OPTIONS", action: { type: "click", noTimeout: true, ...target("#open") } }] } }, {}, resolve);
    });
    assert.equal(result.handled, true);
    assert.equal(opened, 0);
});

test("unhiding an element that had no style leaves it without one", () => {
    const cmp = new CMP("r", { detectors, methods: [] });
    const el = document.querySelector("#bare");
    for (const [attr, saved] of [["position: fixed", null], ["left: 1px; color: red", null]]) {
        el.setAttribute("style", attr);
        el.savedStyles = saved;
        cmp.hiddenTargets = [el];
        cmp.unHideAll();
        assert.notEqual(el.getAttribute("style"), "null");
    }
    assert.equal(el.style.color, "red", "styles set by the page are kept");
});

// HIDE_CMP runs twice, so the same element is listed twice; clicking the progress dialog also unhides early.
test("unhiding the same element again does not throw", () => {
    const cmp = new CMP("r", { detectors, methods: [] });
    const el = document.querySelector("#bare");
    el.setAttribute("style", "position: fixed");
    el.savedStyles = null;
    cmp.hiddenTargets = [el, el];
    cmp.unHideAll();
    cmp.unHideAll();
    assert.equal(el.getAttribute("style"), null);
});

test("the debug-translations setting reaches the translator", async () => {
    document.body.insertAdjacentHTML("beforeend", '<span id="t">[[OTHER_NAME]]</span>');
    await import("../Extension/popup.js");
    window.dispatchEvent(new window.Event("DOMContentLoaded"));
    await new Promise((r) => setTimeout(r, 30));
    assert.equal(document.querySelector("#t").textContent, "[OTHER_NAME-xx]");
});
