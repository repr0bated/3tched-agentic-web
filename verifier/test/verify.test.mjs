// Proves the verifier against the Rust test vectors, and that tampering is refused.
// Node 22 has Ed25519 in its Web Crypto, with the same API browsers have.
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { GENESIS_HASH, ed25519Path, keccakHex, verifyBinding, verifyBound, verifyChain, verifyEnvelope, verifyRecorded } from "../verify.js";

const vectors = JSON.parse(await readFile(new URL("../../vectors.json", import.meta.url), "utf8"));
const clone = (x) => JSON.parse(JSON.stringify(x));

test("keccak.js matches Rust on strings and every event", () => {
  assert.equal(GENESIS_HASH, vectors.genesis_hash);
  for (const v of vectors.keccak_strings) {
    assert.equal(keccakHex(v.input), v.keccak256);
  }
  for (const e of vectors.events) {
    assert.equal(keccakHex(e.canonical), e.event_hash);
  }
});

test("every answer Rust signed verifies, with its text", async () => {
  for (const s of vectors.speeches) {
    assert.deepEqual(await verifyEnvelope(s.envelope, s.text), { ok: true });
  }
});

test("the binding verifies and names the same key as the answers", async () => {
  assert.deepEqual(await verifyBinding(vectors.binding), { ok: true });
  for (const s of vectors.speeches) {
    assert.equal(s.envelope.perspective_key, vectors.binding.perspective_key);
  }
});

test("the chain verifies from genesis and each answer is the one its event recorded", () => {
  const chain = verifyChain(vectors.events, GENESIS_HASH);
  assert.equal(chain.ok, true, chain.reason);
  assert.equal(chain.head.seq, vectors.events.length);
  for (const s of vectors.speeches) {
    const event = chain.parsed.find((e) => e.event_id === s.envelope.seq);
    assert.deepEqual(verifyRecorded(s.envelope, event), { ok: true });
  }
});

test("one changed character in the answer is refused", async () => {
  const s = vectors.speeches[1];
  const changed = s.text.replace("3", "2");
  const result = await verifyEnvelope(s.envelope, changed);
  assert.equal(result.ok, false);
  assert.match(result.reason, /differs/);
});

test("a changed envelope field or signature byte is refused", async () => {
  for (const mutate of [
    (e) => { e.seq += 1; },
    (e) => { e.text_hash = keccakHex("forged"); },
    (e) => { e.at = "2027-01-01T00:00:00Z"; },
    (e) => { e.sig = (e.sig[0] === "A" ? "B" : "A") + e.sig.slice(1); },
  ]) {
    const env = clone(vectors.speeches[0].envelope);
    mutate(env);
    assert.equal((await verifyEnvelope(env)).ok, false);
  }
});

test("another key cannot speak for the identity", async () => {
  const pair = await crypto.subtle.generateKey({ name: "Ed25519" }, true, ["sign", "verify"]);
  const raw = new Uint8Array(await crypto.subtle.exportKey("raw", pair.publicKey));
  const env = clone(vectors.speeches[0].envelope);
  env.perspective_key = btoa(String.fromCharCode(...raw)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
  const view = {};
  for (const f of ["v", "principal", "perspective_key", "network", "seq", "prev", "text_hash", "at"]) view[f] = env[f];
  const sig = new Uint8Array(await crypto.subtle.sign({ name: "Ed25519" }, pair.privateKey, new TextEncoder().encode(JSON.stringify(view))));
  env.sig = btoa(String.fromCharCode(...sig)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
  // It is a valid signature, but by a key the binding does not name.
  assert.deepEqual(await verifyEnvelope(env), { ok: true });
  assert.notEqual(env.perspective_key, vectors.binding.perspective_key);
  const bound = await verifyBound(env, vectors.binding);
  assert.equal(bound.ok, false);
  assert.match(bound.reason, /Not spoken by this identity/);
  assert.deepEqual(await verifyBound(vectors.speeches[0].envelope, vectors.binding, vectors.speeches[0].text), { ok: true });
});

test("a changed event, a dropped event or a wrong start is refused", () => {
  const edited = clone(vectors.events);
  edited[2].canonical = edited[2].canonical.replace('"lab"', '"lob"');
  assert.equal(verifyChain(edited, GENESIS_HASH).ok, false);
  const dropped = clone(vectors.events);
  dropped.splice(2, 1);
  assert.match(verifyChain(dropped, GENESIS_HASH).reason, /link/);
  assert.equal(verifyChain(vectors.events.slice(1), GENESIS_HASH).ok, false);
});

test("an answer signed for another event does not match it", () => {
  const chain = verifyChain(vectors.events, GENESIS_HASH);
  const s = vectors.speeches[0];
  const other = chain.parsed.find((e) => e.event_id === s.envelope.seq + 1);
  assert.equal(verifyRecorded(s.envelope, other).ok, false);
});

test("without Web Crypto Ed25519, the plain check gives the same answers on Rust's signatures", async () => {
  ed25519Path.forceJavaScript = true;
  try {
    for (const s of vectors.speeches) {
      assert.deepEqual(await verifyEnvelope(s.envelope, s.text), { ok: true });
      assert.equal(ed25519Path.used, "javascript");
    }
    assert.deepEqual(await verifyBinding(vectors.binding), { ok: true });
    const env = clone(vectors.speeches[0].envelope);
    env.sig = (env.sig[0] === "A" ? "B" : "A") + env.sig.slice(1);
    assert.equal((await verifyEnvelope(env)).ok, false);
  } finally {
    ed25519Path.forceJavaScript = false;
  }
});

test("a Web Crypto error other than missing Ed25519 refuses the signature instead of falling back", async () => {
  const subtle = globalThis.crypto.subtle;
  const original = subtle.importKey;
  const s = vectors.speeches[0];
  try {
    subtle.importKey = async () => {
      throw new DOMException("bad key", "DataError");
    };
    const result = await verifyEnvelope(s.envelope, s.text);
    assert.equal(result.ok, false);
    assert.equal(ed25519Path.used, "webcrypto");
    subtle.importKey = async () => {
      throw new DOMException("no Ed25519", "NotSupportedError");
    };
    assert.deepEqual(await verifyEnvelope(s.envelope, s.text), { ok: true });
    assert.equal(ed25519Path.used, "javascript");
  } finally {
    subtle.importKey = original;
  }
});
