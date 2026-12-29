// 3tched perspective verifier: checks, in the browser, that an answer was spoken by a
// container identity. It verifies the container's Ed25519 signature with Web Crypto,
// recomputes Keccak-256 chain links over the bytes the container hashed, and ties an
// answer to the chain event that recorded it. No server and no dependency. A browser
// whose Web Crypto has no Ed25519 gets the plain-JavaScript check in ed25519.js.
//
// Envelope v "3tched-perspective/1", binding v "3tched-perspective-binding/1"; see
// odbus-verified crates/op-identity/src/perspective.rs, which signs them.
import { keccak256 } from "./keccak.js";
import { verifyEd25519 } from "./ed25519.js";

export const ENVELOPE_VERSION = "3tched-perspective/1";
export const BINDING_VERSION = "3tched-perspective-binding/1";
/** prev_hash of a chain's first event: Keccak-256 of the bytes "genesis". */
export const GENESIS_HASH = keccak256("genesis").slice(2);

const ENVELOPE_FIELDS = ["v", "principal", "perspective_key", "network", "seq", "prev", "text_hash", "at"];
const BINDING_FIELDS = ["v", "principal", "wg_public_key", "perspective_key"];
const STRING_FIELDS = new Set(["v", "principal", "perspective_key", "network", "prev", "text_hash", "at", "wg_public_key"]);

/** Keccak-256 of a string's UTF-8 bytes, lowercase hex without 0x, as the chain stores it. */
export function keccakHex(input) {
  return keccak256(input).slice(2);
}

function fail(reason) {
  return { ok: false, reason };
}

function base64ToBytes(text, urlSafe) {
  let b64 = urlSafe ? text.replace(/-/g, "+").replace(/_/g, "/") : text;
  if (!/^[A-Za-z0-9+/]*={0,2}$/.test(b64)) {
    return null;
  }
  while (b64.length % 4) {
    b64 += "=";
  }
  try {
    const raw = atob(b64);
    return Uint8Array.from(raw, (c) => c.charCodeAt(0));
  } catch {
    return null;
  }
}

/**
 * The exact bytes a signature covers: the named fields, in order, as compact JSON. This is
 * what serde_json writes for the Rust signing view, because every string field is
 * printable ASCII (checked here and in Rust).
 */
function signingBytes(record, fields) {
  const view = {};
  for (const field of fields) {
    const value = record[field];
    if (STRING_FIELDS.has(field)) {
      if (typeof value !== "string" || !/^[\x20-\x7e]*$/.test(value)) {
        return null;
      }
    } else if (!Number.isSafeInteger(value) || value < 0) {
      return null;
    }
    view[field] = value;
  }
  return new TextEncoder().encode(JSON.stringify(view));
}

/** Which Ed25519 check this page uses: "webcrypto", "javascript", or null before the first check. */
export const ed25519Path = { used: null, forceJavaScript: false };

async function checkEd25519(key, sig, bytes) {
  if (!ed25519Path.forceJavaScript) {
    try {
      const publicKey = await crypto.subtle.importKey("raw", key, { name: "Ed25519" }, false, ["verify"]);
      const good = await crypto.subtle.verify({ name: "Ed25519" }, publicKey, sig, bytes);
      ed25519Path.used = "webcrypto";
      return good;
    } catch (error) {
      // Only a browser without Ed25519 in Web Crypto falls back to the plain check.
      // Any other Web Crypto error refuses the signature.
      if (!error || error.name !== "NotSupportedError") {
        ed25519Path.used = "webcrypto";
        return false;
      }
    }
  }
  try {
    const good = await verifyEd25519(key, sig, bytes);
    ed25519Path.used = "javascript";
    return good;
  } catch {
    return null;
  }
}

async function verifySignature(keyB64url, bytes, sigB64url) {
  const key = base64ToBytes(keyB64url, true);
  const sig = base64ToBytes(sigB64url || "", true);
  if (!key || key.length !== 32) {
    return fail("The perspective key is not a 32-byte Ed25519 key.");
  }
  if (!sig || sig.length !== 64) {
    return fail("The signature is not 64 bytes.");
  }
  const good = await checkEd25519(key, sig, bytes);
  if (good === null) {
    return fail("This browser cannot check Ed25519 signatures.");
  }
  return good ? { ok: true } : fail("The signature does not match: this was not signed by the identity, or it was changed.");
}

/**
 * Check a signed answer. With text, also check that it is the answer the envelope signs.
 *
 * :param envelope: The envelope the container returned.
 * :param text: The answer text shown to the visitor, or undefined to skip that check.
 * :return: {ok: true} or {ok: false, reason}.
 */
export async function verifyEnvelope(envelope, text) {
  if (!envelope || envelope.v !== ENVELOPE_VERSION) {
    return fail(`Unknown envelope version ${JSON.stringify(envelope && envelope.v)}.`);
  }
  const bytes = signingBytes(envelope, ENVELOPE_FIELDS);
  if (!bytes) {
    return fail("The envelope has a missing or malformed field.");
  }
  const signed = await verifySignature(envelope.perspective_key, bytes, envelope.sig);
  if (!signed.ok) {
    return signed;
  }
  if (text !== undefined && keccakHex(text) !== envelope.text_hash) {
    return fail("The answer text differs from the text the identity signed.");
  }
  return { ok: true };
}

/**
 * Check a binding: the perspective key's signed statement that it speaks for the identity
 * holding a WireGuard key.
 *
 * :param binding: The binding as published.
 * :return: {ok: true} or {ok: false, reason}.
 */
export async function verifyBinding(binding) {
  if (!binding || binding.v !== BINDING_VERSION) {
    return fail(`Unknown binding version ${JSON.stringify(binding && binding.v)}.`);
  }
  const wg = base64ToBytes(binding.wg_public_key || "", false);
  if (!wg || wg.length !== 32) {
    return fail("The WireGuard key is not 32 bytes of base64.");
  }
  const bytes = signingBytes(binding, BINDING_FIELDS);
  if (!bytes) {
    return fail("The binding has a missing or malformed field.");
  }
  return verifySignature(binding.perspective_key, bytes, binding.sig);
}

/**
 * Check a run of chain events. Each event carries the exact bytes it was hashed over
 * ("canonical"); the hash is recomputed here, and event_id and prev_hash are read back out
 * of those bytes, so the link is checked on what was hashed, not on side fields.
 *
 * :param events: Events in order, each {event_hash, canonical}.
 * :param after: The event_hash the first event must link to (GENESIS_HASH for a chain's
 *   start), or undefined to accept any.
 * :return: {ok: true, head: {seq, hash}, parsed} or {ok: false, reason, at}.
 */
export function verifyChain(events, after) {
  const parsed = [];
  let prevHash = after;
  let prevId;
  for (const event of events) {
    if (typeof event.canonical !== "string" || keccakHex(event.canonical) !== event.event_hash) {
      return { ...fail(`Event ${event.event_id}: its bytes do not hash to its event_hash.`), at: event.event_id };
    }
    let body;
    try {
      body = JSON.parse(event.canonical);
    } catch {
      return { ...fail(`Event ${event.event_id}: its bytes are not JSON.`), at: event.event_id };
    }
    if (prevHash !== undefined && body.prev_hash !== prevHash) {
      return { ...fail(`Event ${body.event_id}: it does not link to the event before it.`), at: body.event_id };
    }
    if (prevId !== undefined && body.event_id !== prevId + 1) {
      return { ...fail(`Event ${body.event_id}: the sequence skips after ${prevId}.`), at: body.event_id };
    }
    parsed.push({ ...body, event_hash: event.event_hash });
    prevHash = event.event_hash;
    prevId = body.event_id;
  }
  const last = parsed[parsed.length - 1];
  return { ok: true, head: last ? { seq: last.event_id, hash: last.event_hash } : null, parsed };
}

/**
 * Check that a signed answer is the one its chain event recorded.
 *
 * :param envelope: A verified envelope.
 * :param event: The parsed chain event whose event_id is envelope.seq.
 * :return: {ok: true} or {ok: false, reason}.
 */
export function verifyRecorded(envelope, event) {
  if (!event || event.event_id !== envelope.seq) {
    return fail(`No chain event ${envelope.seq} to match the answer.`);
  }
  const payload = event.input_payload || {};
  if (event.prev_hash !== envelope.prev
      || payload.text_hash !== envelope.text_hash
      || payload.perspective_key !== envelope.perspective_key
      || payload.network !== envelope.network
      || event.actor_id !== envelope.principal) {
    return fail(`Chain event ${envelope.seq} records a different answer or speaker.`);
  }
  return { ok: true };
}

/**
 * Check a signed answer against the identity's published binding: the binding verifies,
 * the envelope is signed by the key the binding names, for the same principal.
 *
 * :param envelope: The envelope the container returned.
 * :param binding: The binding from the identity's manifest.
 * :param text: The answer text, or undefined.
 * :return: {ok: true} or {ok: false, reason}.
 */
export async function verifyBound(envelope, binding, text) {
  const bound = await verifyBinding(binding);
  if (!bound.ok) {
    return fail(`The identity's binding does not verify: ${bound.reason}`);
  }
  if (!envelope || envelope.perspective_key !== binding.perspective_key || envelope.principal !== binding.principal) {
    return fail("Not spoken by this identity: the answer is signed by a key its binding does not name.");
  }
  return verifyEnvelope(envelope, text);
}
