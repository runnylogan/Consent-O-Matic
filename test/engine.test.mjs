import test from "node:test";
import assert from "node:assert/strict";
import { JSDOM } from "jsdom";

const dom = new JSDOM(`<!doctype html><body>
  <div class="row"><button class="b">one</button></div>
  <div class="row"><button class="b">two</button></div><i id="mark"></i></body>`, { pretendToBeVisual: true });
for (const k of ["window", "document", "Node", "Element", "HTMLElement", "MouseEvent"]) globalThis[k] = k === "window" ? dom.window : dom.window[k];
globalThis.chrome = { storage: { local: {}, sync: {} }, runtime: {} };

const ConsentEngine = (await import("../Extension/ConsentEngine.js")).default;
const Action = (await import("../Extension/Action.js")).default;
const Tools = (await import("../Extension/Tools.js")).default;
ConsentEngine.debugValues = {};
ConsentEngine.generalSettings = {};
ConsentEngine.singleton = { pipEnabled: false, registerClick() {} };

const target = (selector) => ({ target: { selector } });
let log = [];
document.body.addEventListener("click", (e) => log.push(e.target.textContent));
const click = (nth) => ({ type: "click", noTimeout: true, target: { selector: `.row:nth-of-type(${nth}) .b` } });

test("Tools.find: one result, many results, parents and misses", () => {
    assert.equal(Tools.find(target("#nope")).target, undefined);
    assert.equal(Tools.find(target("#mark")).parent, null);
    assert.equal(Tools.find(target(".b"), true).length, 2);
    const inRows = Tools.find({ parent: { selector: ".row" }, target: { selector: ".b" } }, true);
    assert.deepEqual(inRows.map((r) => [r.parent.className, r.target.textContent]), [["row", "one"], ["row", "two"]]);
    const one = Tools.find({ parent: { selector: "body" }, target: { selector: "#mark" } });
    assert.equal(one.parent, document.body);
    assert.equal(Tools.find({ parent: { selector: "#nope" }, target: { selector: ".b" } }).target, null);
    assert.deepEqual(Tools.find({ parent: { selector: ".nope" }, target: { selector: ".b" } }, true), []);
});

for (const [type, input, expected] of [
    ["ifcss", {}, "one"], ["ifallowall", { A: true, B: true }, "one"], ["ifallowall", { A: true, B: false }, "two"],
    ["ifallownone", { A: false, B: false }, "one"], ["ifallownone", { A: false, B: true }, "two"]
]) {
    test(`${type} with ${JSON.stringify(input)} runs the ${expected === "one" ? "true" : "false"} branch`, async () => {
        log = [];
        const action = Action.createAction({ type, ...(type === "ifcss" ? target("#mark") : {}), trueAction: click(1), falseAction: click(2) }, {});
        await action.execute(input);
        assert.deepEqual(log, [expected]);
        assert.equal(action.getNumSteps(), 1);
    });
}

test("waitcss returns once the element appears, or after its retries", async () => {
    const started = Date.now();
    await Action.createAction({ type: "waitcss", ...target("#mark"), retries: 50, waitTime: 20 }, {}).execute();
    assert.ok(Date.now() - started < 500);
    const t = Date.now();
    await Action.createAction({ type: "waitcss", ...target("#never"), retries: 3, waitTime: 20 }, {}).execute();
    assert.ok(Date.now() - t >= 55);
    setTimeout(() => document.body.insertAdjacentHTML("beforeend", '<b id="late"></b>'), 40);
    await Action.createAction({ type: "waitcss", ...target("#late"), retries: 50, waitTime: 20 }, {}).execute();
    assert.ok(document.querySelector("#late"));
    await Action.createAction({ type: "waitcss", ...target("#never"), negated: true, retries: 50, waitTime: 20 }, {}).execute();
});
