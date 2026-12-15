// Unit tests for netlify/functions/gallery-state.mjs (seen history, 2026-12-15).
// Run: node --test netlify/tests/
// A fake in-memory store stands in for Netlify Blobs.
import { test } from "node:test";
import assert from "node:assert/strict";
import { handleRequest, applyOps, validateOps } from "../functions/gallery-state.mjs";

const KEY = "k";
function fakeStore(initial = null) {
  let v = initial;
  return { get: async () => v, setJSON: async (_k, x) => { v = x; }, peek: () => v };
}
const post = (ops) => new Request("https://x/gallery/api/state", {
  method: "POST", headers: { "X-Gallery-Key": KEY, "Content-Type": "application/json" }, body: JSON.stringify({ ops }),
});
const rec = (extra = {}) => ({ galleryId: "g", gallery: "Gallery", title: "Show", artist: "A", closes: "2026-12-19", lat: 40.7, lng: -74, at: "2026-12-15T22:00:00.000Z", ...extra });

test("old state without seenLog still loads and gains an empty log", () => {
  const next = applyOps({ saved: ["a"], seen: ["b"], hidden: [] }, []);
  assert.deepEqual(next.seen, ["b"]);
  assert.deepEqual(next.seenLog, []);
});

test("seen without a record behaves exactly as before", () => {
  const next = applyOps({ saved: [], seen: [], hidden: [], seenLog: [] }, [{ op: "seen", key: "g::show" }]);
  assert.deepEqual(next.seen, ["g::show"]);
  assert.deepEqual(next.seenLog, []);
});

test("seen with a record stores it, keyed, with only known fields", () => {
  const next = applyOps({ saved: [], seen: [], hidden: [] }, [{ op: "seen", key: "g::show", record: { ...rec(), junk: "x" } }]);
  assert.equal(next.seenLog.length, 1);
  const r = next.seenLog[0];
  assert.equal(r.key, "g::show");
  assert.equal(r.title, "Show");
  assert.equal(r.at, "2026-12-15T22:00:00.000Z");
  assert.equal(r.lat, 40.7);
  assert.equal(r.junk, undefined);
});

test("a back-fill (at null) keeps an existing mark time", () => {
  let st = applyOps({ saved: [], seen: [], hidden: [] }, [{ op: "seen", key: "g::show", record: rec() }]);
  st = applyOps(st, [{ op: "seen", key: "g::show", record: rec({ at: null, image: "i.jpg" }) }]);
  assert.equal(st.seenLog[0].at, "2026-12-15T22:00:00.000Z");
  assert.equal(st.seenLog[0].image, "i.jpg");
});

test("unseen removes the key and the record", () => {
  let st = applyOps({ saved: [], seen: [], hidden: [] }, [{ op: "seen", key: "g::show", record: rec() }]);
  st = applyOps(st, [{ op: "unseen", key: "g::show" }]);
  assert.deepEqual(st.seen, []);
  assert.deepEqual(st.seenLog, []);
});

test("re-applying the same seen op is idempotent", () => {
  const ops = [{ op: "seen", key: "g::show", record: rec() }];
  const a = applyOps({ saved: [], seen: [], hidden: [] }, ops);
  const b = applyOps(a, ops);
  assert.deepEqual(b.seen, ["g::show"]);
  assert.equal(b.seenLog.length, 1);
});

test("bad records are rejected before anything changes", () => {
  assert.match(validateOps([{ op: "seen", key: "k", record: "x" }]), /object/);
  assert.match(validateOps([{ op: "seen", key: "k", record: rec({ lat: "40" }) }]), /lat/);
  assert.match(validateOps([{ op: "seen", key: "k", record: rec({ title: "" }) }]), /title/);
  assert.match(validateOps([{ op: "seen", key: "k", record: rec({ url: "x".repeat(1001) }) }]), /url/);
  assert.equal(validateOps([{ op: "seen", key: "k", record: rec() }]), null);
});

test("POST end to end keeps saved/hidden untouched and returns seenLog", async () => {
  const store = fakeStore({ saved: ["s"], seen: [], hidden: [{ key: "h", gallery: "G", title: "T", at: "x" }], updatedAt: null });
  const res = await handleRequest(post([{ op: "seen", key: "g::show", record: rec() }]), { store, galleryKey: KEY });
  assert.equal(res.status, 200);
  const body = await res.json();
  assert.deepEqual(body.saved, ["s"]);
  assert.equal(body.hidden.length, 1);
  assert.equal(body.seenLog[0].key, "g::show");
  assert.deepEqual(store.peek().seen, ["g::show"]);
});

test("a bad record returns 400 and writes nothing", async () => {
  const store = fakeStore(null);
  const res = await handleRequest(post([{ op: "seen", key: "k", record: { title: 5 } }]), { store, galleryKey: KEY });
  assert.equal(res.status, 400);
  assert.equal(store.peek(), null);
});
