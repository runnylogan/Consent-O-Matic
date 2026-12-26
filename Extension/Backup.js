import GDPRConfig from "./GDPRConfig.js";
import { localGet, localSet, localSetAll, localRemove } from "./storage.js";

export const BACKUP_FORMAT = "consent-o-matic-backup";
export const BACKUP_VERSION = 1;
const isCompleteRule = (r) => Boolean(r) && Array.isArray(r.detectors) && Array.isArray(r.methods);
const SNAPSHOT_KEY = "ruleBackups";
const MAX_SNAPSHOTS = 10;

export async function buildBackup() {
    return {
        format: BACKUP_FORMAT,
        version: BACKUP_VERSION,
        createdAt: new Date().toISOString(),
        customRuleLists: await GDPRConfig.getCustomRuleLists(),
        ruleLists: await GDPRConfig.getRuleLists(),
        consentValues: await GDPRConfig.getConsentValues(),
        generalSettings: await GDPRConfig.getGeneralSettings()
    };
}

/** Accepts either a full backup or a plain rules file ({ "$schema": ..., "name": { detectors, methods } }); returns backup form. */
export function normaliseImport(obj) {
    if (!obj || typeof obj !== "object" || Array.isArray(obj) || obj.format === BACKUP_FORMAT) return obj;
    const names = Object.keys(obj).filter((k) => k !== "$schema");
    const looksLikeRules = names.length > 0 && names.every((k) => isCompleteRule(obj[k]));
    return looksLikeRules ? { format: BACKUP_FORMAT, version: BACKUP_VERSION, customRuleLists: obj } : obj;
}

export function validateBackup(obj) {
    if (!obj || typeof obj !== "object") throw new Error("Not a JSON object");
    if (obj.format !== BACKUP_FORMAT) throw new Error("Not a Quietly backup file");
    if (typeof obj.version !== "number" || obj.version > BACKUP_VERSION) throw new Error("Backup was made by a newer version");
    if (!obj.customRuleLists || typeof obj.customRuleLists !== "object" || Array.isArray(obj.customRuleLists)) {
        throw new Error("Backup has no ruleset");
    }
    for (const [name, rule] of Object.entries(obj.customRuleLists)) {
        if (name === "$schema") continue;
        if (!isCompleteRule(rule)) {
            throw new Error("Rule '" + name + "' is malformed");
        }
    }
    return obj;
}

/** mode: "merge" keeps existing rules (backup wins on name clash); "replace" overwrites everything. */
export async function applyBackup(obj, mode = "merge", { settings = true } = {}) {
    // Consent choices and general settings are only overwritten by a full replace, never by bringing rules back.
    const choices = settings && mode === "replace";
    obj = normaliseImport(obj);
    validateBackup(obj);
    await snapshotLocal("before-restore");

    const incoming = Object.assign({}, obj.customRuleLists);
    delete incoming["$schema"];
    await GDPRConfig.updateCustomRuleLists((current) => Object.assign({}, mode === "replace" ? {} : current, incoming));

    if (settings) {
        // Settings come from a file or repository: accept only the shapes the extension itself writes.
        if (Array.isArray(obj.ruleLists)) {
            const urls = obj.ruleLists.filter((u) => typeof u === "string" && /^https?:\/\//i.test(u));
            const existing = mode === "replace" ? [] : await GDPRConfig.getRuleLists();
            await GDPRConfig.setRuleLists(Array.from(new Set([...existing, ...urls])));
        }
        if (choices && obj.consentValues && typeof obj.consentValues === "object") {
            const cv = {};
            for (const k of Object.keys(GDPRConfig.defaultValues)) if (typeof obj.consentValues[k] === "boolean") cv[k] = obj.consentValues[k];
            await GDPRConfig.setConsentValues(Object.assign(await GDPRConfig.getConsentValues(), cv));
        }
        if (choices && obj.generalSettings && typeof obj.generalSettings === "object") {
            const gs = {};
            for (const [k, v] of Object.entries(obj.generalSettings)) if (typeof v === "boolean") gs[k] = v;
            await GDPRConfig.setGeneralSettings(Object.assign(await GDPRConfig.getGeneralSettings(), gs));
        }
    }
    return Object.keys(incoming).length;
}

export function listSnapshots() {
    return localGet(SNAPSHOT_KEY, []);
}

/** Rotating in-extension history. Survives rule edits, not an uninstall. */
export async function snapshotLocal(reason = "auto") {
    const backup = await buildBackup();
    if (Object.keys(backup.customRuleLists).length === 0) return null; // never record an empty ruleset
    const snaps = await listSnapshots();
    const last = snaps[0];
    if (last && JSON.stringify(last.backup.customRuleLists) === JSON.stringify(backup.customRuleLists)) return last;
    const entry = { id: Date.now(), reason, ruleCount: Object.keys(backup.customRuleLists).length, backup };
    const next = [entry, ...snaps].slice(0, MAX_SNAPSHOTS);
    await localSet(SNAPSHOT_KEY, next);
    return entry;
}

// ---------- Online backup (GitHub repository) ----------
//
// Each change is pushed as a commit, so the repository history is the dated backup trail.
// Two files are written: backup.json (rules + settings, for restoring) and custom-rules.json
// (rules only, usable as a rule-list URL). The token is stored only in storage.local and is never
// part of a backup. Rule names contain site hostnames: use a private repository.

const REMOTE_KEY = "backupRemote";
const STATUS_KEY = "backupRemoteStatus";
const HASH_KEY = "backupRemoteHash";
const LINK_KEY = "backupRemoteLinked"; // the target this install has pushed to or fully restored from
const targetOf = (cfg) => cfg.repo + "@" + cfg.branch + ":" + cfg.dir;

export const REMOTE_DEFAULTS = {
    enabled: false, repo: "", branch: "main", dir: "consent-o-matic", token: ""
};
const LEGACY_GIST_KEYS = ["gistEnabled", "gistId", "gistFile", "gistToken"];
const RULES_SCHEMA = "https://raw.githubusercontent.com/cavi-au/Consent-O-Matic/master/rules.schema.json";

export async function getRemote() {
    const stored = Object.assign({}, await localGet(REMOTE_KEY, {}));
    for (const k of LEGACY_GIST_KEYS) delete stored[k];
    return Object.assign({}, REMOTE_DEFAULTS, stored);
}

/** The gist target was removed: wipe any saved gist settings (including its token) and status. */
export async function dropGistConfig() {
    const stored = await localGet(REMOTE_KEY, null);
    if (stored && LEGACY_GIST_KEYS.some((k) => k in stored)) {
        for (const k of LEGACY_GIST_KEYS) delete stored[k];
        await localSet(REMOTE_KEY, stored);
    }
    await localRemove(["backupGistHash", "backupGistStatus"]);
}

export async function setRemote(cfg) {
    const previous = await getRemote();
    const next = Object.assign({}, previous, cfg);
    next.repo = String(next.repo || "").trim().replace(/^https?:\/\/github\.com\//, "").replace(/\.git$/, "").replace(/\/$/, "");
    next.branch = String(next.branch || "main").trim() || "main";
    next.dir = String(next.dir || "").trim().replace(/^\/+|\/+$/g, "");
    if (next.repo && (!/^[\w.-]+\/[\w.-]+$/.test(next.repo) || next.repo.split("/").some((part) => /^\.+$/.test(part)))) {
        throw new Error("Repository must look like owner/name");
    }
    if (next.dir.split("/").some((part) => part === "." || part === "..")) throw new Error("Folder must not contain . or .. segments");
    // Installs that pushed before the link was recorded: a stored hash shows the old target is theirs.
    if (!(await localGet(LINK_KEY, "")) && await localGet(HASH_KEY, "")) await localSet(LINK_KEY, targetOf(previous));
    await localSet(REMOTE_KEY, next);
    await localSet(HASH_KEY, ""); // new target: push again even if content is unchanged
    return next;
}

export function getRemoteStatus() {
    return localGet(STATUS_KEY, null);
}
async function setStatus(ok, message) {
    await localSet(STATUS_KEY, { time: Date.now(), ok, message });
}

function toBase64(text) {
    let bin = "";
    new TextEncoder().encode(text).forEach((b) => { bin += String.fromCharCode(b); });
    return btoa(bin);
}
function fromBase64(b64) {
    const bin = atob(b64.replace(/\s/g, ""));
    return new TextDecoder().decode(Uint8Array.from(bin, (c) => c.charCodeAt(0)));
}

async function sha256(text) {
    const buf = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
    return Array.from(new Uint8Array(buf)).map((b) => b.toString(16).padStart(2, "0")).join("");
}

function contentsUrl(cfg, name) {
    const path = (cfg.dir ? cfg.dir + "/" : "") + name;
    return "https://api.github.com/repos/" + cfg.repo + "/contents/" + path.split("/").map(encodeURIComponent).join("/");
}

function gh(cfg, url, init = {}) {
    return fetch(url, Object.assign({ cache: "no-store" }, init, {
        headers: Object.assign({
            "Authorization": "Bearer " + cfg.token,
            "Accept": "application/vnd.github+json",
            "X-GitHub-Api-Version": "2022-11-28"
        }, init.body ? { "Content-Type": "application/json" } : {}, init.headers || {})
    }));
}

const readFile = (cfg, name) => gh(cfg, contentsUrl(cfg, name) + "?ref=" + encodeURIComponent(cfg.branch));

async function explain(res, what) {
    let detail = "";
    try { detail = (await res.json()).message || ""; } catch (e) { /* no body */ }
    const hint = res.status === 401 ? "token rejected"
        : res.status === 403 ? "token lacks Contents: write on this repository, or rate limited"
        : res.status === 404 ? "repository, branch or path not found, or token cannot see it"
        : res.status === 422 ? "branch does not exist?" : "";
    return new Error(what + " failed (" + res.status + (hint ? ", " + hint : "") + (detail ? ": " + detail : "") + ")");
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/**
 * Create or update one file. The background page and the options page can both push at once, so a 409
 * ("sha does not match") means the version we read is stale: read again and retry. Identical content is
 * never written, so no empty commits. Returns true if a commit was made.
 */
async function putFile(cfg, name, text, message) {
    const url = contentsUrl(cfg, name);
    const content = toBase64(text);
    for (let attempt = 0; ; attempt++) {
        let sha;
        const existing = await readFile(cfg, name);
        if (existing.ok) {
            const file = await existing.json();
            if (typeof file.content === "string" && file.content.replace(/\s/g, "") === content) return false;
            sha = file.sha;
        } else if (existing.status !== 404) throw await explain(existing, "Reading " + name);

        const res = await gh(cfg, url, {
            method: "PUT",
            body: JSON.stringify({ message, content, branch: cfg.branch, ...(sha ? { sha } : {}) })
        });
        if (res.ok) return true;
        if (res.status === 409 && attempt < 4) { await sleep(300 + Math.random() * 700); continue; }
        throw await explain(res, "Writing " + name);
    }
}

function stamp(d = new Date()) {
    const p = (n) => String(n).padStart(2, "0");
    return d.getFullYear() + "-" + p(d.getMonth() + 1) + "-" + p(d.getDate()) + " " + p(d.getHours()) + ":" + p(d.getMinutes());
}

// Firefox's built-in data consent: a backup sends site names, declared as optional "browsing activity".
const BACKUP_DATA = ["browsingActivity"];

/** False only where Firefox has data consent and the user has not allowed it. */
async function backupAllowed() {
    const api = globalThis.browser?.permissions;
    if (!api) return true;
    const granted = (await api.getAll()).data_collection;
    return !granted || BACKUP_DATA.every((type) => granted.includes(type));
}

/** True when backup is set up and only the missing consent stops it. */
export async function backupPaused() {
    const cfg = await getRemote();
    return Boolean(cfg.enabled && cfg.repo && cfg.token) && !(await backupAllowed());
}

/** Ask for that consent. Call straight from a click, before any await, or Firefox refuses to prompt. */
export async function requestBackupConsent() {
    try {
        const api = globalThis.browser?.permissions;
        return api ? await api.request({ data_collection: BACKUP_DATA }) : true;
    } catch (e) {
        return true; // no data consent in this browser; where there is, backupAllowed() still guards the push
    }
}

/**
 * Push the current backup. Skips when not configured, when the ruleset is empty (a fresh install must
 * never overwrite a good backup) or when nothing changed since the last successful push.
 * An automatic push is also held when a new target already has a backup this install has never restored.
 * Returns "pushed" | "unchanged" | "skipped" | "held".
 */
let pushChain = Promise.resolve();
export function pushRemote(opts = {}) {
    const run = pushChain.then(() => pushRemoteNow(opts));
    pushChain = run.catch(() => {});
    return run;
}

async function pushRemoteNow({ force = false } = {}) {
    const cfg = await getRemote();
    if (!cfg.enabled || !cfg.repo || !cfg.token) return "skipped";

    const backup = await buildBackup();
    const count = Object.keys(backup.customRuleLists).length;
    if (count === 0) return "skipped";

    const hash = await sha256(JSON.stringify([backup.customRuleLists, backup.ruleLists, backup.consentValues, backup.generalSettings]));
    const lastHash = await localGet(HASH_KEY, "");
    if (!force && hash === lastHash) return "unchanged";

    if (!(await backupAllowed())) {
        await setStatus(false, "Firefox has not allowed this backup to send browsing activity. Press \u201cSave\u201d and allow it.");
        return "held";
    }

    try {
        const linked = await localGet(LINK_KEY, "");
        if (!force && linked !== targetOf(cfg) && !(!linked && lastHash) && await hasRemoteBackup(cfg)) {
            await setStatus(false, "A backup already exists there. Press “Restore from GitHub” with “Replace” ticked to take it on, or “Back up now” to overwrite it.");
            return "held";
        }
        const message = "Backup " + stamp() + " (" + count + " rule" + (count === 1 ? "" : "s") + ")";
        const rulesOnly = Object.assign({ "$schema": RULES_SCHEMA }, backup.customRuleLists);
        await putFile(cfg, "backup.json", JSON.stringify(backup, null, 2) + "\n", message);
        await putFile(cfg, "custom-rules.json", JSON.stringify(rulesOnly, null, 2) + "\n", message);
        await localSet(HASH_KEY, hash);
        await localSet(LINK_KEY, targetOf(cfg));
        await setStatus(true, message);
        return "pushed";
    } catch (e) {
        await setStatus(false, e.message);
        throw e;
    }
}

async function hasRemoteBackup(cfg) {
    for (const name of ["backup.json", "custom-rules.json"]) {
        const res = await readFile(cfg, name);
        if (res.ok) return true;
        if (res.status !== 404) throw await explain(res, "Reading " + name);
    }
    return false;
}

/** Restore from the configured repository (used on a new install after entering repo + token). */
export async function restoreRemote(mode = "merge") {
    const cfg = await getRemote();
    if (!cfg.repo || !cfg.token) throw new Error("Enter the repository and token first");

    let res = await readFile(cfg, "backup.json");
    let obj;
    if (res.ok) {
        obj = JSON.parse(fromBase64((await res.json()).content));
    } else if (res.status === 404) {
        // Fall back to the rules-only file.
        res = await readFile(cfg, "custom-rules.json");
        if (!res.ok) throw await explain(res, "Reading backup");
        obj = { format: BACKUP_FORMAT, version: BACKUP_VERSION, customRuleLists: JSON.parse(fromBase64((await res.json()).content)) };
    } else {
        throw await explain(res, "Reading backup");
    }
    const count = await applyBackup(obj, mode, { settings: Boolean(obj.ruleLists || obj.consentValues || obj.generalSettings) });
    // After a merge the backup's settings have not been taken on, so pushing over them still needs "Back up now".
    if (mode === "replace") await localSet(LINK_KEY, targetOf(cfg));
    return count;
}

let timer = null;
/** Called from the background page whenever custom rules change: snapshot now, push shortly after. */
export function scheduleBackup(delay = 3000) {
    snapshotLocal("auto").catch((e) => console.warn("Snapshot failed", e));
    clearTimeout(timer);
    timer = setTimeout(() => {
        pushRemote().catch((e) => console.warn("Online backup failed:", e.message));
    }, delay);
}


// Names seeded by versions that kept no record, so that a rule deleted back then is not brought back.
const UNRECORDED_NAMES = { 1: ["ConsentMagic", "BBC"], 2: ["ConsentMagic", "BBC", "google_cwiz"] };

// Fingerprints of the rules as shipped up to version 2, to tell an unedited old copy from an edited one.
const UNRECORDED_HASHES = {"ConsentMagic":"f72ca22f","BBC":"9190fc4e","google_cwiz":"833d7aea"};
function fingerprint(text) {
    let h = 0x811c9dc5;
    for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 0x01000193) >>> 0;
    return h.toString(16);
}

// Storage may reorder object keys, so compare rules with their keys sorted.
const canonical = (v) => JSON.stringify(v, (k, x) => x && typeof x === "object" && !Array.isArray(x)
    ? Object.fromEntries(Object.keys(x).sort().map((key) => [key, x[key]])) : x);

async function seedState() {
    return { seededVersion: await localGet("bundledRulesVersion", 0), bundledSeeded: await localGet("bundledSeeded", null) };
}

/** Whether seeding has anything to do, so the bundled file need not be read on every start. */
export async function needsSeeding(version) {
    const { seededVersion, bundledSeeded } = await seedState();
    return seededVersion < version || !bundledSeeded;
}

/**
 * Seed rules bundled with the extension into custom rules, once per bundle version.
 * A record of what was seeded lets a later version fix a rule the user has not edited,
 * while edited rules are left alone and deleted ones are not brought back.
 * Returns the number of rules added or updated.
 */
export async function seedBundledRules(bundled, version) {
    const { seededVersion, bundledSeeded } = await seedState();
    if (seededVersion >= version && bundledSeeded) return 0;
    const rules = Object.entries(bundled).filter(([, rule]) => isCompleteRule(rule));
    const record = Object.assign({}, bundledSeeded);
    if (!bundledSeeded) {
        const names = UNRECORDED_NAMES[seededVersion] || [];
        // Already at this version: what it seeded is what it ships.
        for (const [name, rule] of rules) if (names.includes(name) || seededVersion >= version) record[name] = canonical(rule);
    }
    const changes = {};
    const merge = (current) => {
        if (!bundledSeeded) {
            for (const [name, hash] of Object.entries(UNRECORDED_HASHES)) {
                if (name in current && fingerprint(canonical(current[name])) === hash) record[name] = canonical(current[name]);
            }
        }
        if (seededVersion < version) {
            for (const [name, rule] of rules) {
                const next = canonical(rule);
                if (!(name in current)) {
                    if (!(name in record)) changes[name] = rule;
                } else if (canonical(current[name]) === record[name] && record[name] !== next) {
                    changes[name] = rule;
                } else if (canonical(current[name]) !== next) {
                    continue; // edited by the user, or their own rule of the same name
                }
                record[name] = next;
            }
        }
        return Object.assign({}, current, changes);
    };
    await GDPRConfig.updateCustomRuleLists(merge);
    await localSetAll({ bundledRulesVersion: Math.max(version, seededVersion), bundledSeeded: record });
    return Object.keys(changes).length;
}
