/** In-memory chrome.storage area that calls back at once. */
export function area() {
    const data = {};
    return {
        get(defaults, cb) { cb(Object.fromEntries(Object.keys(defaults).map(k => [k, k in data ? data[k] : defaults[k]]))); },
        set(obj, cb) { Object.assign(data, JSON.parse(JSON.stringify(obj))); cb && cb(); },
        remove(keys, cb) { [].concat(keys).forEach(k => delete data[k]); cb && cb(); }
    };
}

/** Wait for something a click or a page load does without saying when it is done. */
export async function waitFor(done, ms = 5000) {
    const end = Date.now() + ms;
    while (!done() && Date.now() < end) await new Promise((r) => setTimeout(r, 5));
}
