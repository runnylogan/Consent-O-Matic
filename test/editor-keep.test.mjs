import test from "node:test";
import assert from "node:assert/strict";
import { keepReuseDetails } from "../Extension/reuseDetails.js";

// The editor rebuilds a rule from its form, which has no fields for the product or the button wording.
test("saving a loaded rule keeps what reuse on other sites needs", () => {
    const click = (selector, extra = {}) => ({ type: "click", parent: { selector: "#b" }, target: { selector }, ...extra });
    const before = { product: "OneTrust", detectors: [], methods: [{ name: "SAVE_CONSENT", action: { type: "list", actions: [click("#yes", { label: "Accept all" }), click("#no", { label: "Reject all" })] } }] };
    const after = { detectors: [], methods: [{ name: "SAVE_CONSENT", action: { type: "list", actions: [click("#no"), click("#other")] } }] };
    const kept = keepReuseDetails(before, after);
    assert.equal(kept.product, "OneTrust");
    assert.deepEqual(kept.methods[0].action.actions.map((a) => a.label), ["Reject all", undefined]);
});

test("a rule with nothing to keep is left as it is", () => {
    const rule = { detectors: [], methods: [] };
    assert.deepEqual(keepReuseDetails(undefined, rule), rule);
    assert.deepEqual(keepReuseDetails(rule, structuredClone(rule)), rule);
});
