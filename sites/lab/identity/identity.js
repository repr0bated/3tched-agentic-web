// Talks to one container identity over its perspective routes and refuses anything it
// cannot verify: the binding, every chain link, each signed answer and the event that
// recorded it. A witness store keeps the highest head this browser has verified for the
// identity, so an older copy (a stale clone) or a second history at the same sequence (a
// fork) is refused even when its own signatures are valid.
//
// See spec/x-3tched-identity.md sections 7, 9 and 10.
import {
  GENESIS_HASH,
  keccakHex,
  verifyBinding,
  verifyBound,
  verifyChain,
  verifyRecorded,
} from "./verify.js";

const PAGE_LIMIT = 256;
const MAX_PAGES = 64;

function fail(reason, kind = "refused") {
  return { ok: false, kind, reason };
}

function base64ToBytes(text) {
  try {
    return Uint8Array.from(atob(text), (c) => c.charCodeAt(0));
  } catch {
    return null;
  }
}

/**
 * The fingerprint the manifest block publishes for a WireGuard key: Keccak-256 hex of its
 * 32 raw bytes.
 *
 * :param wgPublicKey: The WireGuard public key in standard base64.
 * :return: The hex fingerprint, or null when the key is not 32 bytes.
 */
export function wireguardFingerprint(wgPublicKey) {
  const bytes = base64ToBytes(wgPublicKey || "");
  if (!bytes || bytes.length !== 32) {
    return null;
  }
  return keccakHex(bytes);
}

/** The highest verified head per identity, kept in origin-scoped storage. */
export class WitnessStore {
  /**
   * :param storage: A Storage-like object (getItem, setItem), such as localStorage, or
   *   undefined for an in-memory store.
   */
  constructor(storage) {
    this.storage = storage;
    this.memory = new Map();
  }

  static key(principal, perspectiveKey) {
    return `3tched-witness:${principal}:${perspectiveKey}`;
  }

  /**
   * :return: {seq, hash} or null when this browser has witnessed nothing for the identity.
   */
  get(principal, perspectiveKey) {
    const key = WitnessStore.key(principal, perspectiveKey);
    const raw = this.storage ? this.storage.getItem(key) : this.memory.get(key);
    if (!raw) {
      return null;
    }
    try {
      const head = JSON.parse(raw);
      return Number.isSafeInteger(head.seq) && typeof head.hash === "string" ? head : null;
    } catch {
      return null;
    }
  }

  /** Record a verified head. Never moves the witnessed head backwards. */
  set(principal, perspectiveKey, head) {
    const current = this.get(principal, perspectiveKey);
    if (current && current.seq >= head.seq) {
      return;
    }
    const key = WitnessStore.key(principal, perspectiveKey);
    const raw = JSON.stringify({ seq: head.seq, hash: head.hash });
    if (this.storage) {
      this.storage.setItem(key, raw);
    } else {
      this.memory.set(key, raw);
    }
  }
}

/**
 * Judge a head against the one this browser witnessed. Only the two refusals are decided
 * here; a later head still has to link back to the witnessed one (IdentityClient.sync).
 *
 * :return: {ok: true} or {ok: false, kind: "stale" | "fork", reason}.
 */
export function judgeHead(witnessed, head) {
  if (!witnessed) {
    return { ok: true };
  }
  if (head.seq < witnessed.seq) {
    return fail(
      `Stale copy: this identity's chain is at event ${head.seq}, but this browser has already seen event ${witnessed.seq}.`,
      "stale",
    );
  }
  if (head.seq === witnessed.seq && head.hash !== witnessed.hash) {
    return fail(
      `Fork: event ${head.seq} of this identity differs from the one this browser already saw.`,
      "fork",
    );
  }
  return { ok: true };
}

/** One container identity, reached at its own origin. */
export class IdentityClient {
  /**
   * :param base: The identity site's base URL; routes are resolved against it.
   * :param options: {fetch, witness, principal} where principal, if given, is the name the
   *   page expects (from its manifest) and anything else is refused.
   */
  constructor(base, { fetch: fetchImpl, witness, principal } = {}) {
    this.base = base;
    this.fetch = fetchImpl || globalThis.fetch.bind(globalThis);
    this.witness = witness || new WitnessStore();
    this.expectedPrincipal = principal;
    this.binding = null;
    this.issued = null;
    this.network = null;
  }

  async getJson(path, init) {
    const response = await this.fetch(new URL(path, this.base), {
      credentials: "omit",
      cache: "no-store",
      ...init,
    });
    let body;
    try {
      body = await response.json();
    } catch {
      body = null;
    }
    if (!response.ok) {
      throw new Error((body && body.error) || `HTTP ${response.status} from ${path}`);
    }
    return body;
  }

  /**
   * Read the identity from genesis: the binding verifies, event 1 records that binding,
   * every link holds, and the head is not behind or beside what this browser witnessed.
   *
   * :return: {ok: true, binding, issued, network, head, wgFingerprint} or a refusal.
   */
  async load() {
    let described;
    try {
      described = await this.getJson("api/perspective");
    } catch (error) {
      return fail(`The identity could not be reached: ${error.message}`, "unreachable");
    }
    const binding = described.binding;
    const bound = await verifyBinding(binding);
    if (!bound.ok) {
      return fail(`The identity's binding does not verify: ${bound.reason}`);
    }
    if (binding.principal !== described.principal) {
      return fail("The identity names a different principal than its binding.");
    }
    if (this.expectedPrincipal && binding.principal !== this.expectedPrincipal) {
      return fail(`This site speaks for ${this.expectedPrincipal}, but the container is ${binding.principal}.`);
    }
    const chain = verifyChain(described.events || [], GENESIS_HASH);
    if (!chain.ok) {
      return fail(`The identity's chain does not verify: ${chain.reason}`);
    }
    const first = chain.parsed[0];
    const recorded = first && first.input_payload;
    if (
      !first
      || first.op?.custom !== "bind"
      || first.actor_id !== binding.principal
      || !recorded
      || recorded.perspective_key !== binding.perspective_key
      || recorded.wg_public_key !== binding.wg_public_key
      || recorded.sig !== binding.sig
    ) {
      return fail("The chain's first event does not record this binding.");
    }
    const last = chain.parsed[chain.parsed.length - 1];
    if (last.op?.custom === "export") {
      return fail(`This identity was handed off to ${last.input_payload?.to || "another host"} and no longer speaks here.`, "moved");
    }
    const judged = judgeHead(this.witness.get(binding.principal, binding.perspective_key), chain.head);
    if (!judged.ok) {
      return judged;
    }
    const witnessed = this.witness.get(binding.principal, binding.perspective_key);
    if (witnessed && !chain.parsed.some((e) => e.event_id === witnessed.seq && e.event_hash === witnessed.hash)) {
      return fail(`Fork: event ${witnessed.seq} of this identity differs from the one this browser already saw.`, "fork");
    }
    this.binding = binding;
    this.issued = described.issued || null;
    this.network = described.network;
    this.witness.set(binding.principal, binding.perspective_key, chain.head);
    return {
      ok: true,
      binding,
      issued: this.issued,
      network: this.network,
      head: chain.head,
      wgFingerprint: wireguardFingerprint(binding.wg_public_key),
      events: chain.parsed,
    };
  }

  /**
   * Fetch the events after the witnessed head and check that they extend it.
   *
   * :return: {ok: true, head, parsed} or a refusal.
   */
  async sync() {
    const { principal, perspective_key: key } = this.binding;
    const witnessed = this.witness.get(principal, key);
    let after = witnessed ? witnessed.seq - 1 : 0;
    const events = [];
    let head = null;
    for (let page = 0; page < MAX_PAGES; page += 1) {
      const body = await this.getJson(`api/perspective/events?after=${after}`);
      if (!body || !body.head || !Array.isArray(body.events)) {
        return fail("The identity's event list came back without a head or events.");
      }
      head = body.head;
      if (head.principal !== principal || head.perspective_key !== key) {
        return fail("The identity now answers with a different principal or key.");
      }
      events.push(...body.events);
      if (body.events.length < PAGE_LIMIT) {
        break;
      }
      after = body.events[body.events.length - 1].event_id;
    }
    const judged = judgeHead(witnessed, head);
    if (!judged.ok) {
      return judged;
    }
    let chain;
    if (witnessed) {
      const [anchor, ...rest] = events;
      if (!anchor || anchor.event_id !== witnessed.seq || anchor.event_hash !== witnessed.hash) {
        return fail(`Fork: event ${witnessed.seq} of this identity differs from the one this browser already saw.`, "fork");
      }
      chain = verifyChain(rest, witnessed.hash);
      if (chain.ok && !rest.length) {
        chain.head = { seq: witnessed.seq, hash: witnessed.hash };
      }
    } else {
      chain = verifyChain(events, GENESIS_HASH);
    }
    if (!chain.ok) {
      return fail(`The identity's chain does not verify: ${chain.reason}`);
    }
    if (chain.head.seq !== head.seq || chain.head.hash !== head.hash) {
      return fail("The identity's head does not match its own events.");
    }
    const last = chain.parsed[chain.parsed.length - 1];
    if (last && last.op?.custom === "export") {
      return fail(`This identity was handed off to ${last.input_payload?.to || "another host"} and no longer speaks here.`, "moved");
    }
    this.witness.set(principal, key, chain.head);
    return { ok: true, head: chain.head, parsed: chain.parsed };
  }

  /**
   * Have the identity speak a line, then accept it only if it verifies end to end: bound
   * signature over this exact text, recorded on the chain at the envelope's sequence, and
   * that chain extends what this browser witnessed.
   *
   * :param text: The answer to speak.
   * :return: {ok: true, envelope, text, seq} or a refusal.
   */
  async speak(text) {
    if (!this.binding) {
      const loaded = await this.load();
      if (!loaded.ok) {
        return loaded;
      }
    }
    let spoken;
    try {
      spoken = await this.getJson("api/perspective/speak", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ text }),
      });
    } catch (error) {
      return fail(`The identity did not speak: ${error.message}`, "unreachable");
    }
    return this.accept(spoken.envelope, text);
  }

  /**
   * Accept a signed answer from this identity, however it arrived.
   *
   * :return: {ok: true, envelope, text, seq, eventHash} or a refusal.
   */
  async accept(envelope, text) {
    if (!this.binding) {
      const loaded = await this.load();
      if (!loaded.ok) {
        return loaded;
      }
    }
    const signed = await verifyBound(envelope, this.binding, text);
    if (!signed.ok) {
      return fail(signed.reason);
    }
    const synced = await this.sync();
    if (!synced.ok) {
      return synced;
    }
    const witnessed = this.witness.get(this.binding.principal, this.binding.perspective_key);
    if (envelope.seq > witnessed.seq) {
      return fail(`No chain event ${envelope.seq} to match the answer.`);
    }
    let event = synced.parsed.find((e) => e.event_id === envelope.seq);
    if (!event) {
      const range = await this.range(envelope.seq, envelope.prev, witnessed);
      if (!range.ok) {
        return range;
      }
      event = range.parsed[0];
    }
    const recorded = verifyRecorded(envelope, event);
    if (!recorded.ok) {
      return fail(recorded.reason);
    }
    return { ok: true, envelope, text, seq: envelope.seq, eventHash: event.event_hash };
  }

  /**
   * Fetch the events from one sequence up to the witnessed head and check that they link
   * from the given hash to exactly that head, so an older event is matched inside the
   * history this browser already holds.
   *
   * :param from: The first event wanted.
   * :param prev: The hash that event must link to.
   * :param witnessed: The witnessed head {seq, hash}.
   * :return: {ok: true, parsed} or a refusal.
   */
  async range(from, prev, witnessed) {
    const events = [];
    let after = from - 1;
    for (let page = 0; page < MAX_PAGES && after < witnessed.seq; page += 1) {
      const body = await this.getJson(`api/perspective/events?after=${after}`);
      if (!body || !Array.isArray(body.events)) {
        return fail("The identity's event list came back without events.");
      }
      const wanted = body.events.filter((e) => e.event_id <= witnessed.seq);
      events.push(...wanted);
      if (!body.events.length || wanted.length < body.events.length || body.events.length < PAGE_LIMIT) {
        break;
      }
      after = body.events[body.events.length - 1].event_id;
    }
    const chain = verifyChain(events, prev);
    if (!chain.ok) {
      return fail(`The identity's chain does not verify: ${chain.reason}`);
    }
    if (!chain.head || chain.head.seq !== witnessed.seq || chain.head.hash !== witnessed.hash) {
      return fail(`Fork: event ${from} does not lead to the head this browser already saw.`, "fork");
    }
    if (chain.parsed[0].event_id !== from) {
      return fail(`No chain event ${from} to match the answer.`);
    }
    return { ok: true, parsed: chain.parsed };
  }

  /**
   * Check the identity's current head against what this browser witnessed.
   *
   * :return: {ok: true, head} or a refusal.
   */
  async checkHead() {
    if (!this.binding) {
      const loaded = await this.load();
      return loaded.ok ? { ok: true, head: loaded.head } : loaded;
    }
    const synced = await this.sync();
    return synced.ok ? { ok: true, head: synced.head } : synced;
  }
}
