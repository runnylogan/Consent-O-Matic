import test from "node:test";
import assert from "node:assert/strict";
import { JSDOM } from "jsdom";

globalThis.CSS = { escape: (s) => String(s).replace(/([^a-zA-Z0-9_\u00A0-\uFFFF-])/g, "\\$1").replace(/^(\d)/, "\\3$1 ") };
const dom = new JSDOM(`<!doctype html><body><main><h1>Site</h1></main>
<div id="cookie-banner" role="dialog" style="position:fixed">
  <p>We use cookies for consent, analytics and advertising.</p>
  <label><input type="checkbox" id="mk"> Marketing and advertising</label>
  <button id="s">Save settings</button>
</div></body>`, { url: "https://a.test/page", referrer: "https://a.test/", pretendToBeVisual: true });
for (const k of ["window", "document", "location", "MutationObserver", "Node", "Element", "HTMLElement", "MouseEvent"]) globalThis[k] = k === "window" ? dom.window : dom.window[k];

// The UI lives in closed shadow roots; keep hold of them so the test can press their buttons.
const roots = [];
const attach = dom.window.Element.prototype.attachShadow;
dom.window.Element.prototype.attachShadow = function (o) { const r = attach.call(this, o); roots.push(r); return r; };

const data = {};
const local = {
    get(defaults, cb) { cb(Object.fromEntries(Object.keys(defaults).map(k => [k, k in data ? data[k] : defaults[k]]))); },
    set(obj, cb) { Object.assign(data, obj); cb && cb(); },
    remove(keys, cb) { [].concat(keys).forEach(k => delete data[k]); cb && cb(); }
};
const sent = [];
globalThis.chrome = {
    storage: { local, sync: local },
    runtime: { getManifest: () => ({ version: "1" }), sendMessage: (m, cb) => { sent.push(m); cb && cb(); return Promise.resolve(); } }
};

const ConsentEngine = (await import("../Extension/ConsentEngine.js")).default;
ConsentEngine.debugValues = {};
ConsentEngine.generalSettings = {};
const { runDiscovery, startTeach } = await import("../Extension/DiscoveryRunner.js");

const tick = () => new Promise((r) => setTimeout(r, 20));
const panels = () => roots.filter((r) => r.host.isConnected).length;
const press = async (label) => {
    const b = Array.from(roots.at(-1).querySelectorAll("button")).find((x) => x.textContent === label);
    assert.ok(b, "button " + label);
    b.click(); await tick();
};
const pick = async (sel) => { document.querySelector(sel).click(); await tick(); };
const ctx = { host: "a.test", consentTypes: {}, generalSettings: {}, onHandled: () => {} };

test("Teach it on the review card keeps the opener rule, and Teach cannot stack on an open panel", async () => {
    data.discoveryPending = { ts: Date.now(), fromOrigin: "https://a.test", openerRule: { "auto:a.test:p:open": {} } };
    runDiscovery(ctx).catch((e) => console.error("DISCOVERY", e));
    await tick();
    assert.equal(panels(), 1, "review card");
    startTeach(ctx);
    await tick();
    assert.equal(panels(), 1, "no second panel on top");

    await press("Teach it");
    await pick("#cookie-banner p");
    await press("Skip");
    await pick("#mk");
    await press("Done");
    await pick("#s");
    await press("Skip");
    await press("Skip");
    await press("Save rule");
    const added = sent.filter((m) => m.startsWith("AddCustomRule|")).map((m) => Object.keys(JSON.parse(m.slice(14)))[0]);
    assert.equal(added.length, 2, added.join());
    assert.equal(added[1], "auto:a.test:p:open");
});
