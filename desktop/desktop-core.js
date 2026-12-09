// Agent Desktop logic, kept free of the DOM so Node tests run it against real routes.
//
// - IdentityPanel data: each identity verified from genesis with one shared witness.
// - ChainWatch: follows an identity's event stream and checks every link as it arrives.
// - AttackBench: each case runs a real refusal through the verifier or the runtime.
import { IdentityClient, WitnessStore } from "./lib/identity.js";
import { verifyChain } from "./lib/verify.js";

/**
 * Verify every identity named in the desktop config, with one witness for all of them.
 *
 * :param identities: [{id, label, base, principal}] from desktop.json.
 * :param options: {witness, fetch}.
 * :return: [{id, label, base, client, loaded}] where loaded is IdentityClient.load()'s result.
 */
export async function loadIdentities(identities, { witness, fetch } = {}) {
  return Promise.all(identities.map(async (entry) => {
    const client = new IdentityClient(entry.base, { principal: entry.principal, witness, fetch });
    return { ...entry, client, loaded: await client.load() };
  }));
}

/**
 * The card a panel shows for one identity: only verified facts, or the refusal.
 *
 * :param entry: One result of loadIdentities.
 * :return: {ok, rows: [[label, value]], reason?}.
 */
export function identityCard(entry) {
  const loaded = entry.loaded;
  if (!loaded.ok) {
    return { ok: false, kind: loaded.kind, reason: loaded.reason, rows: [["Identity", entry.label], ["Status", "refused"]] };
  }
  return {
    ok: true,
    rows: [
      ["Identity", entry.label],
      ["Principal", loaded.binding.principal],
      ["WireGuard key fingerprint", loaded.wgFingerprint],
      ["Perspective key", loaded.binding.perspective_key],
      ["Issued identity", loaded.issued ? "checked by the container at bring-up" : "none installed"],
      ["Chain head", `event ${loaded.head.seq}, ${loaded.head.hash.slice(0, 16)}…`],
    ],
  };
}

/** Follows one identity's chain as it grows, checking each link against the last. */
export class ChainWatch {
  /**
   * :param client: A loaded IdentityClient.
   * :param onRow: Called with {seq, op, ok, reason?} for each event or problem.
   * :param options: {EventSource} to use another implementation, as Node tests do.
   */
  constructor(client, onRow, { EventSource: Source = globalThis.EventSource } = {}) {
    this.client = client;
    this.onRow = onRow;
    this.Source = Source;
    this.source = null;
    const { principal, perspective_key: key } = client.binding;
    const head = client.witness.get(principal, key);
    if (!head) {
      throw new Error("ChainWatch needs a client whose load() witnessed a head.");
    }
    this.head = { ...head };
  }

  /** Open the stream after the witnessed head. */
  start() {
    const url = new URL(`api/perspective/stream?after=${this.head.seq}`, this.client.base);
    this.source = new this.Source(url.href);
    this.source.addEventListener("chain", (message) => this.receive(message.data));
    this.source.addEventListener("lagged", () => this.catchUp());
    return this;
  }

  /** Stop following. */
  stop() {
    this.source?.close();
    this.source = null;
  }

  /**
   * Check one streamed event against the last head and record it.
   *
   * :param data: The event JSON as the stream sent it.
   */
  receive(data) {
    let event;
    try {
      event = JSON.parse(data);
    } catch {
      this.onRow({ seq: null, op: "?", ok: false, reason: "The stream sent something that is not JSON." });
      return;
    }
    if (event.event_id <= this.head.seq) {
      return;
    }
    const checked = verifyChain([event], this.head.hash);
    if (!checked.ok) {
      this.onRow({ seq: event.event_id, op: "?", ok: false, reason: checked.reason });
      this.stop();
      return;
    }
    const parsed = checked.parsed[0];
    this.head = checked.head;
    const { principal, perspective_key: key } = this.client.binding;
    this.client.witness.set(principal, key, this.head);
    this.onRow({ seq: parsed.event_id, op: parsed.op?.custom || "?", ok: true, hash: parsed.event_hash });
  }

  /** After the stream skipped events, fetch them and check they extend the head. */
  async catchUp() {
    const synced = await this.client.sync();
    if (!synced.ok) {
      this.onRow({ seq: null, op: "sync", ok: false, reason: synced.reason });
      this.stop();
      return;
    }
    for (const event of synced.parsed) {
      this.onRow({ seq: event.event_id, op: event.op?.custom || "?", ok: true, hash: event.event_hash });
    }
    this.head = synced.head;
  }
}

/** Flip one character of a string, keeping it printable. */
function flipOne(text) {
  if (!text) {
    return "x";
  }
  const at = Math.floor(text.length / 2);
  const swapped = text[at] === "a" ? "b" : "a";
  return text.slice(0, at) + swapped + text.slice(at + 1);
}

/**
 * The attack bench. Every case runs the real check and reports whether it refused.
 * A case "passes" when the thing it attempts is refused.
 */
export class AttackBench {
  /**
   * :param options: {witness, fetch, runtime} where runtime is the loaded runtime module
   *   ({Engine, TraceBus, AgentNetwork, validateNetwork}) and runner its runner module.
   */
  constructor({ witness, fetch, runtime, runner } = {}) {
    this.witness = witness || new WitnessStore();
    this.fetch = fetch;
    this.runtime = runtime;
    this.runner = runner;
  }

  /**
   * Load an older export of an identity from the clone host, with the shared witness.
   *
   * :param clone: {base, principal} of the clone host.
   * :return: {case, refused, reason}.
   */
  async staleClone(clone) {
    const client = new IdentityClient(clone.base, { principal: clone.principal, witness: this.witness, fetch: this.fetch });
    const loaded = await client.load();
    if (loaded.ok) {
      return { case: "stale clone", refused: false, reason: `The clone verified at event ${loaded.head.seq}: this browser has not yet seen a later head.` };
    }
    return { case: "stale clone", refused: loaded.kind === "stale" || loaded.kind === "fork", reason: loaded.reason };
  }

  /**
   * Change one byte of a signed answer, then of its signature, and check both refuse.
   *
   * :param client: A loaded IdentityClient for an identity this page may speak through.
   * :param signed: {envelope, text} of an answer it signed, or null to sign a probe line.
   * :return: {case, refused, reason}.
   */
  async tamperedByte(client, signed = null) {
    let answer = signed;
    if (!answer) {
      const spoken = await client.speak("Attack bench probe: this line is signed, then changed by one character.");
      if (!spoken.ok) {
        return { case: "tampered byte", refused: false, reason: `Could not sign a probe line: ${spoken.reason}` };
      }
      answer = spoken;
    }
    const text = await client.accept(answer.envelope, flipOne(answer.text));
    const sig = await client.accept({ ...answer.envelope, sig: flipOne(answer.envelope.sig) }, answer.text);
    const refused = !text.ok && !sig.ok;
    return { case: "tampered byte", refused, reason: refused ? `${text.reason} ${sig.reason}` : "A changed answer verified." };
  }

  /**
   * Ask the runtime to contact an origin the site's manifest does not allow.
   *
   * :param manifest: The calling site's agent-manifest.json.
   * :param origin: The site's own base URL.
   * :return: {case, refused, reason}.
   */
  async unlistedOrigin(manifest, origin) {
    const { Engine, TraceBus } = this.runtime;
    const engine = new Engine({ originUrl: origin, trace: new TraceBus() });
    try {
      await engine.resolveRemote("https://unlisted-peer.invalid/agents/any_network", [], null, manifest, origin);
      return { case: "unlisted origin", refused: false, reason: "The runtime contacted an unlisted origin." };
    } catch (error) {
      return { case: "unlisted origin", refused: /allowed_peers/.test(error.message), reason: error.message };
    }
  }

  /**
   * Ask the runtime to call a partner that is already on the call chain: the partner
   * called this site, which now tries to call the partner back.
   *
   * :param manifest: The calling site's agent-manifest.json (it lists the partner).
   * :param origin: The calling site's folder URL, with no "/" at the end.
   * :param ref: The partner network's address, as the calling network lists it.
   * :return: {case, refused, reason}.
   */
  async compositionCycle(manifest, origin, ref) {
    const { Engine, TraceBus } = this.runtime;
    const engine = new Engine({ originUrl: origin, trace: new TraceBus() });
    const Registry = engine.registry.constructor;
    const partner = Registry.peerOf(ref, origin).key;
    const self = Registry.keyOf(origin, manifest.networks[0].name);
    try {
      await engine.resolveRemote(ref, [partner, self], null, manifest, origin);
      return { case: "composition cycle", refused: false, reason: "The runtime called back a partner already on the call chain." };
    } catch (error) {
      return { case: "composition cycle", refused: error.code === "COMPOSITION_CYCLE", reason: error.message };
    }
  }

  /**
   * Spend the runtime's per-query limit on partner calls, then try one more.
   *
   * :return: {case, refused, reason}.
   */
  overBudget() {
    const composition = {
      deadline: Date.now() + 90_000,
      remoteCalls: 0,
      maxRemoteCalls: 2,
      maxCallsPerPeer: 1,
      peerCalls: new Map(),
      agentCalls: 0,
      maxAgentCalls: 32,
    };
    this.runner.consumeRemoteBudget(composition, "a");
    this.runner.consumeRemoteBudget(composition, "b");
    const reason = this.runner.consumeRemoteBudget(composition, "c");
    return { case: "over budget", refused: Boolean(reason), reason: reason || "A third call was allowed." };
  }

  /**
   * Validate a network whose front agent calls an agent that does not exist.
   *
   * :param config: A valid network config to break.
   * :param name: Its network name.
   * :return: {case, refused, reason}.
   */
  invalidNetwork(config, name) {
    const { AgentNetwork, validateNetwork } = this.runtime;
    const broken = structuredClone(config);
    const front = broken.tools[0];
    front.tools = [...(front.tools || []), "agent_that_does_not_exist"];
    const errors = validateNetwork(new AgentNetwork(broken, name)).errors;
    return { case: "invalid network", refused: errors.length > 0, reason: errors.join(" ") || "The broken network validated." };
  }
}
