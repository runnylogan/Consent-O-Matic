import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { JSDOM } from "jsdom";

function area() {
    const data = {};
    return {
        get(defaults, cb) { cb(Object.fromEntries(Object.keys(defaults).map(k => [k, k in data ? data[k] : defaults[k]]))); },
        set(obj, cb) { Object.assign(data, JSON.parse(JSON.stringify(obj))); cb && cb(); },
        remove(keys, cb) { [].concat(keys).forEach(k => delete data[k]); cb && cb(); }
    };
}
const local = area(), sync = area();

test("allowing consent with Save backs up straight away", async () => {
    const dom = new JSDOM(await readFile(new URL("../Extension/options.html", import.meta.url), "utf8"), { url: "https://ext.invalid/options.html" });
    let granted = [];
    const pushed = [];
    Object.assign(globalThis, {
        window: dom.window, document: dom.window.document, location: dom.window.location, NodeFilter: dom.window.NodeFilter, Node: dom.window.Node, DOMParser: dom.window.DOMParser,
        chrome: { storage: { local, sync, onChanged: { addListener() {} } }, i18n: { getMessage: (k) => k }, runtime: { sendMessage() {}, getURL: (p) => p, getManifest: () => ({ version: "0" }) } },
        browser: { permissions: {
            getAll: async () => ({ data_collection: granted, origins: ["<all_urls>"], permissions: ["tabs", "activeTab", "storage"] }),
            request: async (p) => { if (p.data_collection) granted = p.data_collection; return true; }
        } },
        fetch: async (url, init = {}) => {
            if (!String(url).startsWith("https://api.github.com/")) throw new Error("no network");
            if (init.method === "PUT") pushed.push(url);
            return { ok: init.method === "PUT", status: init.method === "PUT" ? 200 : 404, json: async () => ({}) };
        }
    });
    const GDPRConfig = (await import("../Extension/GDPRConfig.js")).default;
    await GDPRConfig.setCustomRuleLists({ "taught:a.test:x": { detectors: [], methods: [] } });
    await import("../Extension/options.js");
    const settle = () => new Promise((r) => setTimeout(r, 200));
    await settle();

    const field = (id) => document.querySelector("#" + id);
    field("remoteRepo").value = "me/private-rules";
    field("remoteToken").value = "tok";
    field("remoteEnabled").checked = true;
    field("remoteForm").dispatchEvent(new dom.window.Event("submit", { cancelable: true }));
    await settle();

    assert.equal(pushed.length, 2);
    assert.match(field("remoteStatus").textContent, /Backup/);
});
