// Promise forms of chrome.storage, written with callbacks so they work in every browser.
const get = (area, key, fallback) => new Promise((r) => chrome.storage[area].get({ [key]: fallback }, (v) => r(v[key])));
const set = (area, key, value) => new Promise((r) => chrome.storage[area].set({ [key]: value }, () => r()));

export const localGet = (key, fallback) => get("local", key, fallback);
export const localSet = (key, value) => set("local", key, value);
export const localSetAll = (values) => new Promise((r) => chrome.storage.local.set(values, () => r()));
export const localRemove = (keys) => new Promise((r) => chrome.storage.local.remove(keys, () => r()));
export const syncGet = (key, fallback) => get("sync", key, fallback);
export const syncSet = (key, value) => set("sync", key, value);
