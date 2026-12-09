// The plain-JavaScript Ed25519 check must agree with Web Crypto on good and bad signatures.
import test from "node:test";
import assert from "node:assert/strict";
import { verifyEd25519 } from "../ed25519.js";

async function keyPair() {
  const pair = await crypto.subtle.generateKey({ name: "Ed25519" }, true, ["sign", "verify"]);
  const raw = new Uint8Array(await crypto.subtle.exportKey("raw", pair.publicKey));
  return { pair, raw };
}

async function sign(pair, message) {
  return new Uint8Array(await crypto.subtle.sign({ name: "Ed25519" }, pair.privateKey, message));
}

test("good signatures pass, as Web Crypto says", async () => {
  for (let i = 0; i < 12; i += 1) {
    const { pair, raw } = await keyPair();
    const message = crypto.getRandomValues(new Uint8Array(i * 37));
    const sig = await sign(pair, message);
    assert.equal(await verifyEd25519(raw, sig, message), true, `case ${i}`);
  }
});

test("a changed message, signature or key fails", async () => {
  const { pair, raw } = await keyPair();
  const message = new TextEncoder().encode('{"v":"3tched-perspective/1","seq":4}');
  const sig = await sign(pair, message);
  for (let i = 0; i < message.length; i += 7) {
    const changed = Uint8Array.from(message);
    changed[i] ^= 1;
    assert.equal(await verifyEd25519(raw, sig, changed), false, `message byte ${i}`);
  }
  for (let i = 0; i < 64; i += 5) {
    const changed = Uint8Array.from(sig);
    changed[i] ^= 4;
    assert.equal(await verifyEd25519(raw, changed, message), false, `signature byte ${i}`);
  }
  const other = await keyPair();
  assert.equal(await verifyEd25519(other.raw, sig, message), false, "other key");
});

test("RFC 8032 test vector 2 passes", async () => {
  const hex = (h) => Uint8Array.from(h.match(/../g).map((b) => parseInt(b, 16)));
  const key = hex("3d4017c3e843895a92b70aa74d1b7ebc9c982ccf2ec4968cc0cd55f12af4660c");
  const sig = hex("92a009a9f0d4cab8720e820b5f642540a2b27b5416503f8fb3762223ebdb69da085ac1e43e15996e458f3613d0f11d8c387b2eaeb4302aeeb00d291612bb0c00");
  assert.equal(await verifyEd25519(key, sig, hex("72")), true);
});

test("a scalar at or above the group order is refused", async () => {
  const { pair, raw } = await keyPair();
  const message = new Uint8Array([1, 2, 3]);
  const sig = await sign(pair, message);
  const high = Uint8Array.from(sig);
  high.fill(0xff, 32, 64);
  high[63] = 0x1f;
  assert.equal(await verifyEd25519(raw, high, message), false);
});
