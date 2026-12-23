import test from "node:test";
import assert from "node:assert/strict";
import { JSDOM } from "jsdom";

globalThis.CSS = { escape: (s) => String(s).replace(/([^a-zA-Z0-9_\u00A0-\uFFFF-])/g, "\\$1").replace(/^(\d)/, "\\3$1 ") };
const dom = new JSDOM(`<!doctype html><body><main><h1>Shop</h1></main>
<div id="cookie-banner" role="dialog" style="position:fixed">
  <p>We only use cookies with your explicit consent.</p>
  <button id="a">Accept</button><button id="r">Essential cookies only</button><a href="#s" id="m">Adapt settings</a>
</div></body>`, { url: "https://shop.test/", pretendToBeVisual: true });
for (const k of ["window", "document", "location", "MutationObserver", "Node", "Element", "HTMLElement", "MouseEvent"]) globalThis[k] = k === "window" ? dom.window : dom.window[k];

// jsdom has no layout: without this every banner counts as not showing.
Object.defineProperty(dom.window.HTMLElement.prototype, "offsetHeight", { get: () => 10 });

const roots = [];
const attach = dom.window.Element.prototype.attachShadow;
dom.window.Element.prototype.attachShadow = function (o) { const r = attach.call(this, o); roots.push(r); return r; };

const sent = [];
const stored = {};
const local = { get(defaults, cb) { cb({ ...defaults, ...stored }); }, set(obj, cb) { cb && cb(); }, remove(keys, cb) { cb && cb(); } };
globalThis.chrome = { storage: { local, sync: local }, runtime: { getManifest: () => ({ version: "1" }), sendMessage: (m, cb) => { sent.push(m); cb && cb(); return Promise.resolve(); } } };

const { discover, classifyButtons } = await import("../Extension/Discovery.js");
const { runDiscovery, matchSavedRule } = await import("../Extension/DiscoveryRunner.js");
const ConsentEngine = (await import("../Extension/ConsentEngine.js")).default;
ConsentEngine.debugValues = {};
ConsentEngine.generalSettings = {};
ConsentEngine.topFrameUrl = "shop.test";
dom.window.consentScrollBehaviours = {}; // set by the content script on a real page
globalThis.requestAnimationFrame = (cb) => setTimeout(cb, 0);
globalThis.ResizeObserver = class { observe() {} disconnect() {} };
dom.window.Element.prototype.scrollIntoView = () => {};

test("essentials-only wordings are reject buttons", () => {
    const words = ["Essential cookies only", "Necessary cookies only", "Essentials only", "Accept essentials", "Only essential cookies",
        "Use necessary cookies only", "Allow only the strictly necessary", "Required cookies only"];
    const box = document.createElement("div");
    box.innerHTML = words.map((w) => `<button>${w}</button>`).join("");
    assert.deepEqual(classifyButtons(box, { hidden: true }).rejectAll.map((b) => b.text), words);
});

test("one-click reject is only preferred when asked for", () => {
    assert.equal(discover(document, "shop.test").needsOptions, true);
    const one = discover(document, "shop.test", [], { rejectOnly: true });
    assert.equal(one.needsOptions, undefined);
    assert.equal(one.analysis.reject, "Essential cookies only");
});

const banner = (html) => { document.body.innerHTML = `<div id="cookie-banner" role="dialog" style="position:fixed"><p>We use cookies with your consent.</p>${html}</div>`; };
const wait = () => new Promise((r) => setTimeout(r, 300));
let run = 0;
// A fresh copy of the runner each time: it only runs discovery once per page.
const discoverWith = async (consentTypes) => {
    const fresh = await import("../Extension/DiscoveryRunner.js?run=" + ++run);
    const from = roots.length;
    fresh.runDiscovery({ host: "shop.test", consentTypes, generalSettings: {}, onHandled: () => {} }).catch((e) => console.error(e));
    await wait();
    return roots.slice(from);
};

test("with every category off, the essentials button is just clicked: no prompt, and the rule is saved", async () => {
    const clicked = [];
    document.querySelectorAll("button").forEach((b) => b.addEventListener("click", () => clicked.push(b.id)));
    const shown = await discoverWith({ A: false, F: false });
    const text = shown.map((r) => r.textContent).join();
    assert.ok(!/New cookie banner found|This banner has more options/.test(text), text);
    assert.equal(sent.filter((m) => m.startsWith("AddCustomRule|")).length, 1);
    await new Promise((r) => setTimeout(r, 1500)); // the engine scans every half second
    assert.deepEqual(clicked, ["r"]);
});

for (const [name, types, html, label] of [
    ["some allowed: names the essentials button", { A: true, F: false }, `<button>Accept</button><button>Essential cookies only</button><button>Cookie settings</button>`, "Use “Essential cookies only”"],
    ["all allowed: names the accept button", { A: true, F: true }, `<button>Accept</button><button>Essential cookies only</button><button>Cookie settings</button>`, "Use “Accept”"],
    ["nothing to press: says it only hides", { A: false, F: false }, `<button>Accept</button><button>Cookie settings</button>`, "Just hide it"]
]) {
    test("more options prompt, " + name, async () => {
        banner(html);
        const shown = await discoverWith(types);
        const labels = shown.flatMap((r) => Array.from(r.querySelectorAll("button"), (b) => b.textContent));
        assert.ok(labels.includes(label), labels.join(" | "));
        shown.forEach((r) => r.host.remove());
    });
}

const box = (buttons, extra = "") => {
    const d = document.createElement("div");
    d.id = "cookie-x";
    d.style.position = "fixed";
    d.innerHTML = `<p>We use cookies with your consent.</p>${buttons}${extra}`;
    document.body.replaceChildren(d);
    return d;
};
const reject = { rejectOnly: true };

test("accept buttons that take more than the essentials are not reject buttons", () => {
    const d = box(["Accept all, including non-essential cookies", "Accept essential and analytics cookies", "Allow all cookies, not just required ones",
        "Accept essential & optional cookies"].map((w) => `<button>${w}</button>`).join(""));
    assert.deepEqual(classifyButtons(d, { hidden: true }).rejectAll.map((b) => b.text), []);
});

test("an options control or a navigating link is not a one-click reject", () => {
    for (const control of [`<button>Reject or customise</button>`, `<a href="/policy">Only essential cookies are set until you choose</a>`]) {
        box(`<button>Accept</button>${control}<button>Cookie settings</button>`);
        assert.equal(discover(document, "shop.test", [], reject).needsOptions, true, control);
    }
});

test("with no accept button the reject button is pressed whatever is allowed later, never just hidden", () => {
    box(`<button id="r">Reject all</button>`, `<label><input type="checkbox" id="an"> Analytics</label><button>Save settings</button>`);
    const found = discover(document, "shop.test", [], reject);
    const save = found.rule[found.name].methods.find((m) => m.name === "SAVE_CONSENT").action;
    assert.deepEqual(save.actions.map((a) => a.type), ["click"]);
});

test("a one-click rule is reused on a banner that also has an options control", () => {
    const html = `<button id="a">Accept</button><button id="r">Essential cookies only</button><button>Cookie settings</button>`;
    const first = discover((box(html).id = "onetrust-banner-sdk", document), "a.test", [], reject);
    const banner = document.querySelector("#onetrust-banner-sdk");
    ConsentEngine.topFrameUrl = "shop.test";
    assert.ok(matchSavedRule(first.rule, "shop.test", banner, reject));
    assert.equal(matchSavedRule(first.rule, "shop.test", banner), null, "not when some categories are allowed");
});

test("a saved rule that sets options does not beat a one-click button", () => {
    const toggles = `<label><input type="checkbox" id="an"> Analytics</label><button id="s">Save settings</button><button id="r">Essential only</button>`;
    box(toggles).id = "onetrust-banner-sdk";
    const saved = discover(document, "a.test");
    const banner = document.querySelector("#onetrust-banner-sdk");
    assert.ok(matchSavedRule(saved.rule, "shop.test", banner), "offered otherwise");
    assert.equal(matchSavedRule(saved.rule, "shop.test", banner, reject), null);
});

test("labels that add a category are not essentials-only, and ones that add an action still are", () => {
    const more = ["Accept all, not only necessary", "Accept essential, analytics cookies", "Accept essential plus marketing", "Allow necessary with statistics"];
    const only = ["Allow essential cookies and continue", "Accept necessary cookies & close", "Continue with essential cookies only", "Accept all necessary cookies"];
    const d = box([...more, ...only].map((w) => `<button>${w}</button>`).join(""));
    assert.deepEqual(classifyButtons(d, { hidden: true }).rejectAll.map((b) => b.text), only);
});

test("nothing is pressed unasked in a box that is not clearly a cookie banner", () => {
    document.body.innerHTML = `<div id="app"><p>Sam invited you to the project.</p><button>Accept</button><button>Decline</button><footer>We use a cookie. <a href="/c">Cookie policy</a></footer></div>`;
    assert.ok(!discover(document, "shop.test", [], reject)?.pressNow);
    document.body.innerHTML = `<div role="dialog" style="position:fixed"><p>Sam invited you to the project.</p><button>Accept</button><button>Decline</button><a href="/c">Cookie policy</a></div>`;
    assert.ok(!discover(document, "shop.test", [], reject)?.pressNow);
});

const essentialsBanner = `<button>Accept</button><button>Essential cookies only</button>`;

test("a rule already saved for the site is not replaced without asking", async () => {
    stored.customRuleLists = { "taught:shop.test:other": { detectors: [], methods: [] } };
    banner(essentialsBanner);
    const shown = await discoverWith({ A: false });
    assert.ok(shown.map((r) => r.textContent).join().includes("New cookie banner found"));
    shown.forEach((r) => r.host.remove());
    delete stored.customRuleLists;
});

test("a one-click page reached through Open it keeps the rule that leads there", async () => {
    stored.discoveryPending = { ts: Date.now(), fromOrigin: "https://shop.test", openerRule: { "auto:shop.test:p:open": {} } };
    Object.defineProperty(document, "referrer", { value: "https://shop.test/", configurable: true });
    banner(essentialsBanner);
    const before = sent.length;
    await discoverWith({ A: false });
    assert.ok(sent.slice(before).some((m) => m.includes("auto:shop.test:p:open")));
    delete stored.discoveryPending;
});

test("no second choice is offered when there is nothing to press or hide", async () => {
    banner(`<button>Cookie settings</button><div style="display:none"><label><input type="checkbox"> Analytics</label></div>`);
    const shown = await discoverWith({ A: false });
    const labels = shown.flatMap((r) => Array.from(r.querySelectorAll("button"), (b) => b.textContent));
    assert.ok(labels.includes("Open it") && !labels.includes("Just hide it"), labels.join(" | "));
    shown.forEach((r) => r.host.remove());
});

// jsdom cannot apply the media query, so this checks what decides the colours: which rule comes last.
test("the prompt's dark style for its secondary buttons is not overridden by the light one", async () => {
    const { showChoicePrompt } = await import("../Extension/DiscoveryUI.js");
    showChoicePrompt("t", "p", [["no", "No", false]]);
    const css = roots.at(-1).querySelector("style").textContent;
    assert.ok(css.indexOf("prefers-color-scheme:dark") > css.indexOf("button.ghost{background:#fff"), css);
    roots.at(-1).host.remove();
});
