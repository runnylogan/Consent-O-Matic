// What a saved rule carries for reuse on other sites: the cookie product, and the words on each button and switch.

const clickKey = (node) => JSON.stringify([node.parent?.selector ?? null, node.target?.selector ?? null]);

function eachClick(node, visit) {
    if (Array.isArray(node)) node.forEach((n) => eachClick(n, visit));
    else if (node && typeof node === "object") {
        if (node.type === "click") visit(node);
        else Object.values(node).forEach((v) => eachClick(v, visit));
    }
}

/** Copies them from the rule as loaded onto the rule rebuilt from the editor's form, which has no fields for them. */
export function keepReuseDetails(before, after) {
    if (!before) return after;
    const labels = new Map();
    eachClick(before.methods, (c) => { if (c.label) labels.set(clickKey(c), c.label); });
    eachClick(after.methods, (c) => { if (labels.has(clickKey(c))) c.label = labels.get(clickKey(c)); });
    if (before.product) after.product = before.product;
    return after;
}
