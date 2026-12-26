import test from "node:test";
import assert from "node:assert/strict";
import { area, waitFor } from "./helpers.mjs";
import { readFile } from "node:fs/promises";
import { JSDOM } from "jsdom";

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
    await waitFor(() => document.querySelector("#remoteBranch").value);

    const field = (id) => document.querySelector("#" + id);
    field("remoteRepo").value = "me/private-rules";
    field("remoteToken").value = "tok";
    field("remoteEnabled").checked = true;
    field("remoteForm").dispatchEvent(new dom.window.Event("submit", { cancelable: true }));
    await waitFor(() => /Backup/.test(field("remoteStatus").textContent));

    assert.equal(pushed.length, 2);
    assert.match(field("remoteStatus").textContent, /Backup/);
});

test("the options page opens on the backup panel and says backup is paused", async () => {
    globalThis.browser.permissions.getAll = async () => ({ data_collection: [], origins: ["<all_urls>"], permissions: ["tabs", "activeTab", "storage"] });
    const html = await readFile(new URL("../Extension/options.html", import.meta.url), "utf8");
    const dom = new JSDOM(html, { url: "https://ext.invalid/options.html#rulesListTab" });
    Object.assign(globalThis, { window: dom.window, document: dom.window.document, location: dom.window.location });
    await import("../Extension/options.js?again");
    const status = () => document.querySelector("#remoteStatus").textContent;
    await waitFor(() => /paused/.test(status()));

    assert.match(status(), /paused.*Save/);
    assert.equal(document.querySelector("#rulesListTab").style.display, "block");
});
