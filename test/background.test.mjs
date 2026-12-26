import test from "node:test";
import assert from "node:assert/strict";

const data = {};
let race = null;
// Save a rule while another writer sits between its read (the nth of the rules) and its write.
const saveDuringRead = (read, name) => new Promise((started) => { race = { read, started, message: 'AddCustomRule|' + JSON.stringify({ [name]: {} }) }; });
const local = {
    get(defaults, cb) { const out = Object.fromEntries(Object.keys(defaults).map(k => [k, structuredClone(k in data ? data[k] : defaults[k])])); let wait = 5;
        if ("customRuleLists" in defaults && race && --race.read === 0) { wait = 100; const r = race; race = null; r.saved = send(r.message); r.started(r.saved); }
        setTimeout(() => cb(out), wait); },
    set(obj, cb) { setTimeout(() => { Object.assign(data, structuredClone(obj)); cb && cb(); }, 5); },
    remove(keys, cb) { cb && cb(); }
};
let onMessage, onInstalled;
const opened = [];
const noop = () => {};
globalThis.chrome = {
    storage: { local, sync: local, onChanged: { addListener: noop } },
    runtime: { onMessage: { addListener: (f) => { onMessage = f; } }, getURL: (p) => p,
        onInstalled: { addListener: (f) => { onInstalled = f; } } },
    tabs: { onUpdated: { addListener: noop }, create: ({ url }) => opened.push(url) }
};
globalThis.fetch = async () => ({ json: async () => ({}) });
await import("../Extension/background.js");

const send = (msg, sender = { tab: { id: 1, url: "https://fallback.test/" } }) => new Promise((resolve) => {
    if (onMessage(msg, sender, resolve) !== true) setTimeout(resolve, 100);
});

test("two rules saved back to back are both kept, and are stored before the reply", async () => {
    const a = send('AddCustomRule|{"auto:a.test:x":{}}');
    const b = send('AddCustomRule|{"auto:a.test:x:open":{}}');
    await Promise.all([a, b]);
    assert.deepEqual(Object.keys(data.customRuleLists).sort(), ["auto:a.test:x", "auto:a.test:x:open"]);
});

test("recent activity records the site from the content script's bare host", async () => {
    await send('HandledCMP|{"cmp":"x","clicks":1,"url":"www.bbc.co.uk:8443"}');
    await new Promise((r) => setTimeout(r, 50));
    assert.equal(data.handledLog[0].host, "www.bbc.co.uk");
});

const rule = { detectors: [], methods: [] };
const Backup = await import("../Extension/Backup.js");

test("a rule saved while bundled rules are being seeded is kept", async () => {
    data.customRuleLists = {}; data.bundledRulesVersion = 0; delete data.bundledSeeded;
    const saved = saveDuringRead(1, "during-seed");
    await Backup.seedBundledRules({ bundled: rule }, 1);
    await (await saved);
    assert.deepEqual(Object.keys(data.customRuleLists).sort(), ["bundled", "during-seed"]);
});

test("a rule saved while a backup is being restored is kept", async () => {
    data.customRuleLists = { mine: rule };
    const saved = saveDuringRead(2, "during-restore"); // the first read is the safety snapshot
    await Backup.applyBackup({ format: "consent-o-matic-backup", version: 1, customRuleLists: { restored: rule } }, "merge");
    await (await saved);
    assert.deepEqual(Object.keys(data.customRuleLists).sort(), ["during-restore", "mine", "restored"]);
});

// The options page restores in its own context, so the queue has to be a browser-wide lock.
test("saving, restoring and seeding all take the same lock", async () => {
    const taken = [];
    Object.defineProperty(globalThis.navigator, "locks", { configurable: true, value: { request: (name, fn) => { taken.push(name); return fn(); } } });
    await send('AddCustomRule|{"locked":{}}');
    await Backup.applyBackup({ format: "consent-o-matic-backup", version: 1, customRuleLists: { restored: rule } }, "merge");
    data.bundledRulesVersion = 0;
    await Backup.seedBundledRules({ bundled: rule }, 1);
    delete globalThis.navigator.locks;
    assert.equal(taken.length, 3);
    assert.equal(new Set(taken).size, 1);
});

test("an update that pauses the backup opens the options page", async (t) => {
    let granted = [];
    globalThis.browser = { permissions: { getAll: async () => ({ data_collection: granted }) } };
    t.after(() => { delete globalThis.browser; });
    const after = async (reason) => { opened.length = 0; await onInstalled({ reason }); return opened; };

    data.backupRemote = { enabled: false };
    assert.deepEqual(await after("update"), [], "backup is off");
    data.backupRemote = { enabled: true, repo: "me/private-rules", token: "tok" };
    assert.deepEqual(await after("install"), []);
    assert.deepEqual(await after("update"), ["options.html#rulesListTab"]);
    assert.deepEqual(await after("update"), [], "declined once: not reopened by every later update");
    delete data.backupConsentShown;
    granted = ["browsingActivity"];
    assert.deepEqual(await after("update"), [], "already allowed");
});
