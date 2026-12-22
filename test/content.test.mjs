import test from "node:test";
import assert from "node:assert/strict";
import { JSDOM } from "jsdom";

// End to end through the content script: saved rule -> engine -> clicks -> report to the background.
const dom = new JSDOM(`<!doctype html><body><div id="banner"><input type="checkbox" id="ads" checked><button id="save">Save</button></div></body>`,
    { url: "https://a.test/", pretendToBeVisual: true });
const w = dom.window;
for (const k of ["document", "location", "MutationObserver", "Node", "Element", "HTMLElement", "MouseEvent"]) globalThis[k] = w[k];
globalThis.window = w;
Object.defineProperty(w.HTMLElement.prototype, "offsetHeight", { get: () => 10 });

const target = (selector) => ({ target: { selector } });
const rule = {
    detectors: [{
        presentMatcher: [{ type: "url", regexp: true, url: ["^[a-z-]+://a\\.test"] }, { type: "css", ...target("#banner") }],
        showingMatcher: [{ type: "css", ...target("#banner") }]
    }],
    methods: [
        { name: "DO_CONSENT", action: { type: "consent", consents: [{ type: "F", matcher: { type: "checkbox", ...target("#ads") }, toggleAction: { type: "click", ...target("#ads") } }] } },
        { name: "SAVE_CONSENT", action: { type: "click", ...target("#save") } }
    ]
};
const data = { debugFlags: { debugLog: true } };
const area = {
    get(defaults, cb) { cb(structuredClone(Object.fromEntries(Object.keys(defaults).map(k => [k, k in data ? data[k] : defaults[k]])))); },
    set(obj, cb) { Object.assign(data, obj); cb && cb(); },
    remove(keys, cb) { cb && cb(); }
};
const sent = [];
let handled;
const done = new Promise((r) => { handled = r; });
globalThis.chrome = {
    storage: { local: area, sync: area },
    runtime: {
        getManifest: () => ({ version: "1" }), onMessage: { addListener() {} },
        sendMessage(message, reply) {
            sent.push(message);
            // The rule is saved while the lists are still being fetched (bundled rules seeding after an update, say).
            if (message === "GetRuleList") setTimeout(() => { data.customRuleLists = { "taught:a.test:banner": rule }; reply([]); }, 30);
            if (message.startsWith("HandledCMP|")) handled(JSON.parse(message.slice(11)));
        }
    }
};

test("a saved rule (in the old host format) unticks a declined toggle, saves and reports it", async () => {
    let saved = 0;
    document.querySelector("#save").addEventListener("click", () => saved++);
    await import("../Extension/contentScript.js");
    const result = await done;
    assert.equal(document.querySelector("#ads").checked, false);
    assert.equal(saved, 1);
    assert.equal(result.cmp, "taught:a.test:banner");
    assert.equal(result.clicks, 2);
    assert.equal(result.source, "custom rule");
});
