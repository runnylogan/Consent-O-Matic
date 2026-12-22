import test from "node:test";
import assert from "node:assert/strict";

// Minimal in-memory chrome.storage stub (local + sync share semantics for these tests).
function area() {
    const data = {};
    return {
        get(defaults, cb) { cb(Object.fromEntries(Object.keys(defaults).map(k => [k, k in data ? data[k] : defaults[k]]))); },
        set(obj, cb) { Object.assign(data, JSON.parse(JSON.stringify(obj))); cb && cb(); },
        remove(keys, cb) { [].concat(keys).forEach(k => delete data[k]); cb && cb(); }
    };
}
globalThis.chrome = { storage: { local: area(), sync: area() }, runtime: {} };

const { buildBackup, validateBackup, applyBackup, normaliseImport, seedBundledRules, snapshotLocal, listSnapshots } = await import("../Extension/Backup.js");
const GDPRConfig = (await import("../Extension/GDPRConfig.js")).default;

const rule = (n) => ({ [n]: { detectors: [{ presentMatcher: [{ type: "css", target: { selector: "#x" } }] }], methods: [] } });

test("empty ruleset is never snapshotted", async () => {
    assert.equal(await snapshotLocal(), null);
});

test("round trip: backup -> wipe -> restore on 'new install'", async () => {
    await GDPRConfig.setCustomRuleLists({ ...rule("auto:a.test:x"), ...rule("taught:b.test:y") });
    await GDPRConfig.setConsentValues({ A: true, F: false });
    const backup = await buildBackup();
    JSON.parse(JSON.stringify(backup)); // serialisable

    await GDPRConfig.setCustomRuleLists({});   // fresh install
    await GDPRConfig.setConsentValues({});
    const n = await applyBackup(backup, "replace");
    assert.equal(n, 2);
    assert.deepEqual(Object.keys(await GDPRConfig.getCustomRuleLists()).sort(), ["auto:a.test:x", "taught:b.test:y"]);
    assert.equal((await GDPRConfig.getConsentValues()).A, true);
});

test("merge keeps existing rules; replace drops them", async () => {
    await GDPRConfig.setCustomRuleLists(rule("keep-me"));
    const backup = { ...(await buildBackup()), customRuleLists: rule("from-backup") };
    await applyBackup(backup, "merge");
    assert.deepEqual(Object.keys(await GDPRConfig.getCustomRuleLists()).sort(), ["from-backup", "keep-me"]);
    await applyBackup(backup, "replace");
    assert.deepEqual(Object.keys(await GDPRConfig.getCustomRuleLists()), ["from-backup"]);
});

test("restore takes a safety snapshot first", async () => {
    await GDPRConfig.setCustomRuleLists(rule("precious"));
    await applyBackup({ ...(await buildBackup()), customRuleLists: rule("other") }, "replace");
    const snaps = await listSnapshots();
    assert.ok(snaps.some(s => "precious" in s.backup.customRuleLists), "pre-restore state is recoverable");
});

test("malformed or foreign files are rejected", () => {
    assert.throws(() => validateBackup({}), /Not a Consent-O-Matic backup/);
    assert.throws(() => validateBackup({ format: "consent-o-matic-backup", version: 99, customRuleLists: {} }), /newer/);
    assert.throws(() => validateBackup({ format: "consent-o-matic-backup", version: 1, customRuleLists: { bad: {} } }), /malformed/);
});

test("plain rules file (e.g. custom-rules.json from a gist) imports as custom rules", async () => {
    await GDPRConfig.setCustomRuleLists({});
    const plain = { "$schema": "https://example.invalid/rules.schema.json", ...rule("ConsentMagic"), ...rule("BBC") };
    const n = await applyBackup(plain, "merge");
    assert.equal(n, 2);
    assert.deepEqual(Object.keys(await GDPRConfig.getCustomRuleLists()).sort(), ["BBC", "ConsentMagic"]);
});

test("normaliseImport leaves non-rule objects alone so they still fail validation", () => {
    assert.throws(() => validateBackup(normaliseImport({ foo: 1 })), /Not a Consent-O-Matic backup/);
    assert.throws(() => validateBackup(normaliseImport({ a: { detectors: [] } })), /Not a Consent-O-Matic backup/);
});

test("bundled rules seed once, add only missing names, and never resurrect deleted ones", async () => {
    await GDPRConfig.setCustomRuleLists(rule("Mine"));
    const bundled = { "$schema": "x", ...rule("ConsentMagic"), ...rule("Mine"), junk: { nope: 1 } };
    assert.equal(await seedBundledRules(bundled, 1), 2 - 1);            // ConsentMagic only; Mine kept, junk skipped
    assert.deepEqual(Object.keys(await GDPRConfig.getCustomRuleLists()).sort(), ["ConsentMagic", "Mine"]);
    const edited = await GDPRConfig.getCustomRuleLists();
    delete edited.ConsentMagic;
    await GDPRConfig.setCustomRuleLists(edited);
    assert.equal(await seedBundledRules(bundled, 1), 0);                // same version: no resurrection
    assert.equal(await seedBundledRules(bundled, 2), 0);                // newer bundle version: a deleted rule stays deleted
});

test("restored settings are filtered to the shapes the extension writes", async () => {
    await GDPRConfig.setConsentValues({ A: false, B: false, D: false, E: false, F: false, X: false });
    await applyBackup({
        format: "consent-o-matic-backup", version: 1, customRuleLists: rule("r1"),
        ruleLists: ["https://good.example/list.json", "javascript:alert(1)", 5],
        consentValues: { A: true, B: "yes", Z: true },
        generalSettings: { hideInsteadOfPIP: true, evil: { nested: 1 } }
    }, "replace");
    assert.ok((await GDPRConfig.getRuleLists()).includes("https://good.example/list.json"));
    assert.ok(!(await GDPRConfig.getRuleLists()).some(u => String(u).startsWith("javascript")));
    const cv = await GDPRConfig.getConsentValues();
    assert.equal(cv.A, true); assert.equal(cv.B, false); assert.equal(cv.Z, undefined);
    const gs = await GDPRConfig.getGeneralSettings();
    assert.equal(gs.hideInsteadOfPIP, true); assert.equal(gs.evil, undefined);
});

test("merge restore leaves consent choices and settings alone", async () => {
    await GDPRConfig.setConsentValues({ F: false });
    await GDPRConfig.setGeneralSettings({ hideInsteadOfPIP: false });
    await applyBackup({ format: "consent-o-matic-backup", version: 1, customRuleLists: rule("r"),
        consentValues: { F: true }, generalSettings: { hideInsteadOfPIP: true } }, "merge");
    assert.equal((await GDPRConfig.getConsentValues()).F, false);
    assert.equal((await GDPRConfig.getGeneralSettings()).hideInsteadOfPIP, false);
});

test("a bundle update fixes unedited rules, keeps edited ones, and does not bring back deleted ones", async () => {
    const v = (n, sel) => ({ [n]: { detectors: [{ presentMatcher: [{ type: "css", target: { selector: sel } }] }], methods: [] } });
    await chrome.storage.local.set({ bundledRulesVersion: 0 });
    await chrome.storage.local.remove("bundledSeeded");
    await GDPRConfig.setCustomRuleLists({});
    await seedBundledRules({ ...v("plain", "#1"), ...v("edited", "#1"), ...v("deleted", "#1") }, 1);
    const cur = await GDPRConfig.getCustomRuleLists();
    delete cur.deleted;
    Object.assign(cur, v("edited", "#mine"));
    await GDPRConfig.setCustomRuleLists(cur);
    await seedBundledRules({ ...v("plain", "#2"), ...v("edited", "#2"), ...v("deleted", "#2") }, 2);
    assert.deepEqual(await GDPRConfig.getCustomRuleLists(), { ...v("plain", "#2"), ...v("edited", "#mine") });
});

test("an install seeded before the record existed still receives later fixes", async () => {
    const v = (sel) => ({ old: { detectors: [{ presentMatcher: [{ type: "css", target: { selector: sel } }] }], methods: [] } });
    await chrome.storage.local.set({ bundledRulesVersion: 2 });
    await chrome.storage.local.remove("bundledSeeded");
    await GDPRConfig.setCustomRuleLists(v("#1"));
    await seedBundledRules(v("#1"), 2);
    await seedBundledRules(v("#2"), 3);
    assert.deepEqual(await GDPRConfig.getCustomRuleLists(), v("#2"));
});

test("an install seeded before the record existed gets a fix even when it skips straight to a newer bundle", async () => {
    const { default: fs } = await import("node:fs");
    const shipped = JSON.parse(fs.readFileSync(new URL("../Extension/custom-rules.json", import.meta.url)));
    delete shipped.$schema;
    await chrome.storage.local.set({ bundledRulesVersion: 2 });
    await chrome.storage.local.remove("bundledSeeded");
    await GDPRConfig.setCustomRuleLists(shipped);
    const fixed = { ...shipped, BBC: { ...shipped.BBC, methods: [] } };
    await seedBundledRules(fixed, 3);
    assert.deepEqual((await GDPRConfig.getCustomRuleLists()).BBC, fixed.BBC);
});

test("seeding stores its record and version in one write", async () => {
    const real = chrome.storage.local.set, writes = [];
    chrome.storage.local.set = (obj, cb) => { writes.push(Object.keys(obj)); real(obj, cb); };
    await chrome.storage.local.remove("bundledSeeded");
    await seedBundledRules(rule("one-write"), 99);
    chrome.storage.local.set = real;
    assert.ok(writes.some((k) => k.includes("bundledSeeded") && k.includes("bundledRulesVersion")), JSON.stringify(writes));
});
