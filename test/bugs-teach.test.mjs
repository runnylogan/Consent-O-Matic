import test from "node:test";
import assert from "node:assert/strict";
import { JSDOM } from "jsdom";

// Teach a rule through the content script and see how the run that follows is reported.
const dom = new JSDOM(`<!doctype html><body><div id="cookie-banner" role="dialog" style="position:fixed"><p>We use cookies for consent.</p>
  <label><input type="checkbox" id="mk" checked> Marketing</label><button id="s">Save settings</button></div></body>`,
    { url: "https://a.test/", pretendToBeVisual: true });
const w = dom.window;
for (const k of ["document", "location", "MutationObserver", "Node", "Element", "HTMLElement", "MouseEvent"]) globalThis[k] = w[k];
globalThis.window = w;
globalThis.CSS = { escape: (s) => String(s) };
globalThis.requestAnimationFrame = (f) => setTimeout(f, 0);
globalThis.ResizeObserver = w.ResizeObserver = class { observe() {} disconnect() {} };
w.Element.prototype.scrollIntoView = () => {};
Object.defineProperty(w.HTMLElement.prototype, "offsetHeight", { get: () => 10 });
const roots = [];
const attach = w.Element.prototype.attachShadow;
w.Element.prototype.attachShadow = function (o) { const r = attach.call(this, o); roots.push(r); return r; };

const data = { generalSettings: { discoveryEnabled: false } };
const area = {
    get(d, cb) { cb(structuredClone(Object.fromEntries(Object.keys(d).map(k => [k, k in data ? data[k] : d[k]])))); },
    set(o, cb) { Object.assign(data, structuredClone(o)); cb && cb(); },
    remove(k, cb) { cb && cb(); }
};
let startTeach, handled;
const done = new Promise((r) => { handled = r; });
globalThis.chrome = {
    storage: { local: area, sync: area },
    runtime: {
        getManifest: () => ({ version: "1" }), onMessage: { addListener: (f) => { startTeach = f; } },
        sendMessage(m, reply) {
            if (m === "GetRuleList") reply([]);
            if (m.startsWith("AddCustomRule|")) { data.customRuleLists = JSON.parse(m.slice(14)); reply(); }
            if (m.startsWith("HandledCMP|")) handled(JSON.parse(m.slice(11)));
        }
    }
};
const tick = () => new Promise((r) => setTimeout(r, 30));
const press = async (label) => { Array.from(roots.at(-1).querySelectorAll("button")).find((b) => b.textContent === label).click(); await tick(); };
const pick = async (sel) => { document.querySelector(sel).click(); await tick(); };

test("a rule taught on this page is logged as a custom rule when it runs", async () => {
    await import("../Extension/contentScript.js");
    await tick();
    startTeach("StartTeach");
    await tick();
    await pick("#cookie-banner p");
    await press("Skip");
    await pick("#mk");
    await press("Done");
    await pick("#s");
    await press("Skip");
    await press("Skip");
    await press("Save rule");
    assert.equal((await done).source, "custom rule");
});
