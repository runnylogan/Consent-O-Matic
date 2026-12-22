import test from "node:test";
import assert from "node:assert/strict";
import { JSDOM } from "jsdom";

globalThis.CSS = { escape: (s) => String(s) };
const dom = new JSDOM(`<!doctype html><body></body>`, { url: "https://a.test/page", pretendToBeVisual: true });
for (const k of ["window", "document", "location", "MutationObserver", "Node", "Element", "HTMLElement", "MouseEvent", "KeyboardEvent"]) globalThis[k] = k === "window" ? dom.window : dom.window[k];

// The UI lives in closed shadow roots; keep hold of them so the test can press their buttons.
const roots = [];
// jsdom has no layout; without a height the engine thinks no banner is showing and the review card never appears.
Object.defineProperty(dom.window.HTMLElement.prototype, "offsetHeight", { get: () => 10 });
const attach = dom.window.Element.prototype.attachShadow;
dom.window.Element.prototype.attachShadow = function (o) { const r = attach.call(this, o); roots.push(r); return r; };

const data = {};
const local = {
    get(defaults, cb) { cb(Object.fromEntries(Object.keys(defaults).map(k => [k, k in data ? data[k] : defaults[k]]))); },
    set(obj, cb) { Object.assign(data, structuredClone(obj)); cb && cb(); },
    remove(keys, cb) { [].concat(keys).forEach(k => delete data[k]); cb && cb(); }
};
globalThis.chrome = {
    storage: { local, sync: local },
    runtime: { getManifest: () => ({ version: "1" }), sendMessage: (m, cb) => { cb && cb(); return Promise.resolve(); } }
};

const { discover } = await import("../Extension/Discovery.js");

const page = (html) => { document.body.innerHTML = html; roots.length = 0; };
const box = (words, attrs = 'class="panel"') => `<div ${attrs}><p>${words}</p><button>Accept</button><button>Reject</button></div>`;
const ORDER = "Order 1234: we use cookies to remember your basket.";
const tick = () => new Promise((r) => setTimeout(r, 30));
const open = () => roots.filter((r) => r.host.isConnected);
const press = async (label) => {
    const b = Array.from(open().at(-1).querySelectorAll("button")).find((x) => x.textContent === label);
    assert.ok(b, "button " + label);
    b.click(); await tick();
};
const ctx = { host: "a.test", consentTypes: {}, generalSettings: {}, onHandled: () => {} };
let visits = 0;
// Each visit is a fresh page load, so a fresh runner.
const visit = async () => {
    const runner = await import("../Extension/DiscoveryRunner.js?visit=" + (++visits));
    runner.runDiscovery(ctx).catch((e) => console.error(e));
    await tick();
    return runner;
};
const clear = () => { document.querySelectorAll("html > div").forEach((n) => n.remove()); roots.length = 0; };

test("privacy or tracking wording alone is not a cookie banner", () => {
    page(box("By continuing you agree to our privacy policy."));
    assert.equal(discover(document, "a.test"), null);
    page(box("Order tracking: your parcel is on its way."));
    assert.equal(discover(document, "a.test"), null);
    page(box("We value your privacy and use cookies."));
    assert.ok(discover(document, "a.test"));
});

test("a box flagged as not a cookie banner is not offered again, but a real banner still is", async () => {
    page(box(ORDER));
    await visit();
    assert.equal(open().length, 1);
    await press("Not a banner");
    assert.equal(open().length, 0);

    clear();
    page(box(ORDER.replace("1234", "9876")));
    await visit();
    assert.equal(open().length, 0, "same box, different order number");

    clear();
    page(box(ORDER) + box("This site uses cookies for advertising. Do you consent?", 'id="cookie-bar"'));
    await visit();
    assert.equal(open().length, 1, "the real banner");
});

test("teaching the site forgets what was flagged there", async () => {
    clear();
    page(box(ORDER));
    const runner = await import("../Extension/DiscoveryRunner.js?visit=teach");
    runner.startTeach(ctx);
    await tick();
    await press("Cancel");
    await visit();
    assert.equal(open().length, 1);
});

test("Escape closes the prompt without learning anything", async () => {
    clear();
    for (const k of Object.keys(data)) delete data[k];
    page(box(ORDER));
    await visit();
    open().at(-1).querySelector(".card").dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" }));
    await tick();
    clear();
    await visit();
    assert.equal(open().length, 1);
});

test("Escape on a choice prompt closes it without learning or carrying on", async () => {
    clear();
    for (const k of Object.keys(data)) delete data[k];
    page(`<div class="panel"><p>We use cookies on this site, among other things.</p><button>Accept all</button><button>Cookie settings</button></div>`);
    await visit();
    open().at(-1).querySelector("button").dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    await tick();
    assert.equal(open().length, 0);
    assert.equal(data.discoveryNotBanner, undefined);
});

test("every prompt can be closed with a button, without learning anything", async () => {
    for (const html of [box(ORDER), `<div class="panel"><p>We use cookies on this site, among other things.</p><button>Accept all</button><button>Cookie settings</button></div>`]) {
        clear();
        for (const k of Object.keys(data)) delete data[k];
        page(html);
        await visit();
        const close = open().at(-1).querySelector("button[aria-label='Close']");
        assert.ok(close);
        // The header captures the pointer for dragging, so a mouse click on a button inside it never arrives.
        assert.equal(close.closest("header"), null);
        close.click();
        await tick();
        assert.equal(open().length, 0);
        assert.equal(data.discoveryNotBanner, undefined);
    }
});
