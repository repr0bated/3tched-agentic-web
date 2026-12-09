// The page's record of the signed statements its agents saw this session. The runtime hands
// it every statement a website action returned; the agents pass only references such as
// signed:lab:17, and the page attaches the statement it holds when an action needs it, so
// no model ever copies a signature.
import { IdentityClient, WitnessStore } from "./identity.js";
import { parseRef, summarize, verifyStatement, REF_PATTERN } from "./statements.js";

export class StatementLedger {
  /**
   * :param options:
   *   own: {base, principal, label} for this page's own identity.
   *   peers: [{base, principal, perspective_key, label}] pinned by this site's network.
   *   witness: the WitnessStore this page uses.
   *   fetch: optional fetch for tests.
   */
  constructor({ own, peers = [], witness, fetch } = {}) {
    this.own = own;
    this.peers = peers;
    this.witness = witness || new WitnessStore();
    this.fetch = fetch;
    this.held = new Map();
    this.clients = new Map();
  }

  /** The identity a base speaks for, with its pin and label, or null. */
  identityFor(base) {
    const wanted = new URL(base).href;
    if (this.own && new URL(this.own.base).href === wanted) {
      return { pin: { principal: this.own.principal }, base: wanted, label: this.own.label, own: true };
    }
    const peer = this.peers.find((p) => new URL(p.base).href === wanted);
    if (!peer) {
      return null;
    }
    return { pin: { principal: peer.principal, perspective_key: peer.perspective_key }, base: wanted, label: peer.label };
  }

  /** One IdentityClient per base, so every check shares what this page has witnessed. */
  clientFor(identity) {
    if (!this.clients.has(identity.base)) {
      this.clients.set(identity.base, new IdentityClient(identity.base, {
        principal: identity.pin.principal,
        witness: this.witness,
        fetch: this.fetch,
      }));
    }
    return this.clients.get(identity.base);
  }

  /**
   * Record a statement a website action returned. It is checked when it is shown or used.
   *
   * :param seen: {base, statement: {envelope, text}} from the runtime.
   */
  seen({ base, statement }) {
    const principal = statement?.envelope?.principal;
    const seq = statement?.envelope?.seq;
    if (typeof principal !== "string" || !Number.isSafeInteger(seq)) {
      return;
    }
    this.held.set(`signed:${principal}:${seq}`, { base, statement });
  }

  /**
   * Verify a statement against its speaker's chain and pin.
   *
   * :param seen: {base, statement}.
   * :return: {ok, label, seq, summary, statement, eventHash, textHash, binding} or
   *   {ok: false, label, reason}.
   */
  async verify({ base, statement }) {
    let identity;
    try {
      identity = this.identityFor(base);
    } catch {
      identity = null;
    }
    if (!identity) {
      return { ok: false, reason: "It came from a site this page has no identity pinned for." };
    }
    if (!identity.own && !identity.pin.perspective_key) {
      return { ok: false, label: identity.label, reason: "This site has not pinned a perspective key for it yet." };
    }
    const checked = await verifyStatement(identity.pin, identity.base, statement, {
      client: this.clientFor(identity),
    });
    if (!checked.ok) {
      return { ok: false, label: identity.label, reason: checked.reason };
    }
    return { ...checked, label: identity.label, summary: summarize(checked.statement) };
  }

  /**
   * Look up a reference and verify what it names.
   *
   * :param ref: signed:<principal>:<seq>.
   * :return: verify()'s result, with base and the signed statement, or a refusal.
   */
  async resolve(ref) {
    const parsed = parseRef(ref);
    if (!parsed.ok) {
      return parsed;
    }
    const held = this.held.get(ref);
    if (!held) {
      return { ok: false, reason: `There is no statement ${ref} in this conversation.` };
    }
    const checked = await this.verify(held);
    return checked.ok ? { ...checked, base: held.base, signed: held.statement } : checked;
  }

  /**
   * Swap every top-level argument that is a reference this page holds for the signed
   * statement, as JSON text {envelope, text}, for an action on another site. This page's
   * own actions look references up here themselves. Anything else is left as written.
   *
   * :param args: The model's arguments.
   * :param target: {base} of the action's site.
   * :return: The arguments to send.
   */
  attach(args, target = {}) {
    if (!args || typeof args !== "object") {
      return args;
    }
    try {
      if (this.own && target.base && new URL(target.base).href === new URL(this.own.base).href) {
        return args;
      }
    } catch {}
    const sent = { ...args };
    for (const [name, value] of Object.entries(sent)) {
      if (typeof value === "string" && REF_PATTERN.test(value) && this.held.has(value)) {
        const { statement } = this.held.get(value);
        sent[name] = JSON.stringify({ envelope: statement.envelope, text: statement.text });
      }
    }
    return sent;
  }
}

/**
 * Read an argument that should hold a signed statement the page attached.
 *
 * :param value: The argument.
 * :return: {ok: true, signed: {envelope, text}} or {ok: false, reason}.
 */
export function attachedStatement(value) {
  if (typeof value === "string" && REF_PATTERN.test(value)) {
    return { ok: false, reason: `This page holds no statement ${value} from this conversation, so it cannot be checked.` };
  }
  try {
    const signed = JSON.parse(value);
    if (signed && typeof signed.text === "string" && signed.envelope && typeof signed.envelope === "object") {
      return { ok: true, signed: { envelope: signed.envelope, text: signed.text } };
    }
  } catch {}
  return { ok: false, reason: "Pass the reference exactly as it came back, such as signed:lab:17." };
}
