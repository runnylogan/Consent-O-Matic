import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, copyFileSync, existsSync, chmodSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const script = fileURLToPath(new URL("../scripts/release-firefox.sh", import.meta.url));

// A throwaway repository with npm, npx, unzip and gh faked; the fakes log to calls.log.
function setup(t) {
    const root = mkdtempSync(join(tmpdir(), "quietly-release-"));
    t.after(() => rmSync(root, { recursive: true, force: true }));
    const repo = join(root, "repo"), bin = join(root, "bin"), log = join(root, "calls.log");
    for (const dir of [join(repo, "scripts"), join(repo, "Extension"), bin]) mkdirSync(dir, { recursive: true });
    copyFileSync(script, join(repo, "scripts/release-firefox.sh"));
    writeFileSync(join(repo, "package.json"), '{"version":"9.9.9"}\n');
    writeFileSync(join(repo, "Extension/manifest.firefox.json"), '{"browser_specific_settings":{"gecko":{"id":"x@test"}}}\n');
    writeFileSync(join(repo, ".gitignore"), "dist/\n");
    writeFileSync(join(root, "keys"), "WEB_EXT_API_KEY=user:1:2\nWEB_EXT_API_SECRET=sekrit\n");
    const fake = (name, body) => { writeFileSync(join(bin, name), "#!/bin/bash\n" + body + "\n"); chmodSync(join(bin, name), 0o755); };
    fake("npm", `echo "npm $1 secret=\${WEB_EXT_API_SECRET:-none}" >> ${log}`);
    fake("unzip", "exit 0");
    fake("npx", `echo "sign secret=\${WEB_EXT_API_SECRET:-none}" >> ${log}
[ -z "$SIGN_FAILS" ] || exit 1
for a; do case $a in --artifacts-dir=*) d=\${a#*=};; esac; done; mkdir -p "$d"; echo signed > "$d/x.xpi"`);
    const releases = join(root, "releases");
    mkdirSync(releases);
    fake("gh", `case "$2" in
view) [ -e ${releases}/$3 ];;
create) [ -z "$PUBLISH_FAILS" ] || exit 1; touch ${releases}/$3; echo "publish $3" >> ${log};;
download) cat ${releases}/updates.json 2>/dev/null;;
upload) [ -z "$FEED_FAILS" ] || exit 1; cp "$4" ${releases}/updates.json; echo "feed $3" >> ${log};;
esac`);
    const env = { ...process.env, PATH: bin + ":" + process.env.PATH, AMO_ENV: join(root, "keys"), GIT_CONFIG_GLOBAL: "/dev/null",
        GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@t", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@t" };
    const git = (...args) => execFileSync("git", args, { cwd: repo, env, stdio: "pipe" });
    execFileSync("git", ["init", "-q", "--bare", join(root, "origin.git")], { env });
    git("init", "-q");
    git("remote", "add", "origin", join(root, "origin.git"));
    const commit = (name) => { writeFileSync(join(repo, name), name); git("add", "-A"); git("commit", "-qm", name); git("push", "-q", "origin", "HEAD:main"); };
    commit("first");
    return {
        repo, commit,
        version: (v) => { writeFileSync(join(repo, "package.json"), `{"version":"${v}"}\n`); commit("v" + v); },
        checkout: (ref) => git("checkout", "-q", ref),
        feed: () => JSON.parse(readFileSync(join(releases, "updates.json"), "utf8")),
        calls: () => existsSync(log) ? readFileSync(log, "utf8") : "",
        run: (extra = {}) => spawnSync("bash", ["scripts/release-firefox.sh"], { cwd: repo, env: { ...env, ...extra }, encoding: "utf8" })
    };
}

test("only the signing step sees the Mozilla secret", (t) => {
    const s = setup(t);
    assert.equal(s.run().status, 0);
    assert.match(s.calls(), /sign secret=sekrit/);
    assert.doesNotMatch(s.calls(), /npm \w+ secret=sekrit/);
    assert.match(s.calls(), /publish quietly-v9\.9\.9/);
});

test("installed copies are told about the release at the fixed update address", (t) => {
    const s = setup(t);
    assert.equal(s.run().status, 0);
    assert.match(s.calls(), /feed firefox-updates/);
    assert.equal(s.feed().addons["x@test"].updates[0].version, "9.9.9");
});

test("an update list that failed to upload is sent by running again", (t) => {
    const s = setup(t);
    assert.notEqual(s.run({ FEED_FAILS: "1" }).status, 0);
    assert.equal(s.run().status, 0);
    assert.equal(s.calls().match(/publish quietly-v/g).length, 1);
    assert.match(s.calls(), /feed firefox-updates/);
});

test("a file signed from an older commit is not released as the new one", (t) => {
    const s = setup(t);
    assert.notEqual(s.run({ PUBLISH_FAILS: "1" }).status, 0);
    s.commit("fix");
    const again = s.run();
    assert.notEqual(again.status, 0);
    assert.match(again.stderr, /version/);
    assert.doesNotMatch(s.calls(), /publish/);
});

test("a publish that failed is retried without signing twice", (t) => {
    const s = setup(t);
    s.run({ PUBLISH_FAILS: "1" });
    assert.equal(s.run().status, 0);
    assert.equal(s.calls().match(/sign /g).length, 1);
});

test("after a signing timeout the download can be dropped into place and released", (t) => {
    const s = setup(t);
    assert.notEqual(s.run({ SIGN_FAILS: "1" }).status, 0);
    writeFileSync(join(s.repo, "dist/signed/quietly-9.9.9-firefox.xpi"), "signed");
    assert.equal(s.run().status, 0);
    assert.match(s.calls(), /publish/);
});

test("running an older release again does not point installed copies back at it", (t) => {
    const s = setup(t);
    assert.equal(s.run().status, 0);
    s.version("9.9.10");
    assert.equal(s.run().status, 0);
    s.checkout("HEAD~1");
    assert.notEqual(s.run().status, 0);
    assert.equal(s.feed().addons["x@test"].updates[0].version, "9.9.10");
});

test("a failed update list can still be sent after later commits", (t) => {
    const s = setup(t);
    assert.notEqual(s.run({ FEED_FAILS: "1" }).status, 0);
    s.commit("roadmap");
    assert.equal(s.run().status, 0);
    assert.equal(s.feed().addons["x@test"].updates[0].version, "9.9.9");
});
