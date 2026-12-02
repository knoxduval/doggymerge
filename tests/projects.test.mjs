import assert from "node:assert/strict";
import { test } from "node:test";
import { createLocalStore, newProjectId, openProjectStore, storeErrorMessage } from "../js/pixel/projects.js";

function fakeStorage({ full = false } = {}) {
  const m = new Map();
  return {
    getItem: (k) => (m.has(k) ? m.get(k) : null),
    setItem: (k, v) => { if (full) throw new Error("QuotaExceededError"); m.set(k, String(v)); },
  };
}

test("local store saves, lists newest first, and removes", async () => {
  const store = createLocalStore(fakeStorage());
  assert.deepEqual(await store.list(), []);
  await store.save({ id: "a", name: "Cat", updatedAt: 1, data: "{}" });
  await store.save({ id: "b", name: "Dog", updatedAt: 2, data: "{}" });
  await store.save({ id: "a", name: "Cat 2", updatedAt: 3, data: "{}" });
  assert.deepEqual((await store.list()).map((p) => p.name), ["Cat 2", "Dog"]);
  await store.remove("a");
  assert.deepEqual((await store.list()).map((p) => p.id), ["b"]);
});

test("local store reports a full browser as quota_exceeded", async () => {
  const store = createLocalStore(fakeStorage({ full: true }));
  await assert.rejects(store.save({ id: "a", name: "x", updatedAt: 1, data: "{}" }), { code: "quota_exceeded" });
  assert.match(storeErrorMessage({ code: "quota_exceeded" }), /full/);
});

test("project ids are unique and path-safe", () => {
  const ids = new Set(Array.from({ length: 50 }, newProjectId));
  assert.equal(ids.size, 50);
  for (const id of ids) assert.match(id, /^[a-z0-9-]+$/);
});

test("without claude.ai it falls back to browser storage", async () => {
  globalThis.localStorage = fakeStorage();
  const store = await openProjectStore();
  assert.equal(store.kind, "local");
});

test("a viewer who can't write to the database saves in the browser", async () => {
  globalThis.localStorage = fakeStorage();
  const db = { collection: () => ({ doc: () => ({ set: async () => { throw { code: "invalid_argument" }; } }), get: async () => ({ docs: [] }) }) };
  globalThis.window = { claude: { use: async (n) => (n === "db" ? db : { id: async () => "u1", can: async () => null }) } };
  const store = await openProjectStore();
  assert.equal(store.kind, "cloud");
  await store.save({ id: "p1", name: "Mine", updatedAt: 1, data: "{}" });
  assert.equal(store.kind, "local");
  assert.deepEqual((await store.list()).map((p) => p.name), ["Mine"]);

  globalThis.window = { claude: { use: async (n) => (n === "db" ? db : { id: async () => "u1", can: async () => false }) } };
  assert.equal((await openProjectStore()).kind, "local");
  delete globalThis.window;
});
