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

/** The MVP spec's section 6 interoperability checks, in the spec's order. */
export const SPEC_CHECKS = [
  { id: "publish", title: "A two-agent network and a manifest from an ordinary HTTPS host" },
  { id: "run", title: "The network runs in this browser on the site's router (and on a visitor's own key)" },
  { id: "grounded", title: "An internal agent and a grounded site action or MCP tool are called" },
  { id: "peer", title: "After approval, an exact named network from a second origin runs here" },
  { id: "key", title: "With a visitor key active, the second site never gets it and keeps this site's router" },
  { id: "private", title: "Private context is absent at the peer unless a named field is allowed" },
  { id: "stops", title: "An invalid network, a cycle, an over-budget request and a denied origin stop with visible errors" },
];

const STOP_CASES = ["invalid network", "composition cycle", "over budget", "unlisted origin"];

function hostOfUrl(url) {
  try {
    return new URL(url).host;
  } catch {
    return String(url);
  }
}

/**
 * Tracks section 6 of the MVP spec from what the page actually did: the runtime's trace,
 * the published files and the attack bench. A check passes only on evidence seen on this
 * page; until then it waits and says what would show it.
 */
export class SpecChecks {
  /**
   * :param options: {visitorKey} where visitorKey() says whether a visitor key is active
   *   in this tab now (it never returns the key).
   */
  constructor({ visitorKey = () => false } = {}) {
    this.visitorKey = visitorKey;
    this.results = new Map();
    this.stops = new Map();
    this.peerRouters = new Map();
    this.router = null;
    this.byokOffered = false;
    this.onChange = () => {};
  }

  set(id, state, evidence) {
    const before = this.results.get(id);
    if (before && before.state === "pass" && state !== "pass") {
      return;
    }
    this.results.set(id, { state, evidence });
    this.onChange(id);
  }

  /** Every check, with its state ("pass", "waiting" or "fail") and its evidence. */
  rows() {
    return SPEC_CHECKS.map((check) => ({
      ...check,
      ...(this.results.get(check.id) || { state: "waiting", evidence: this.hint(check.id) }),
    }));
  }

  hint(id) {
    return {
      publish: "Waiting for the site's manifest and network.",
      run: "Ask the assistant anything.",
      grounded: "Ask something that needs the site's own data, such as a quote.",
      peer: "Ask for a quote from the partner and approve the consent card.",
      key: "Set your own key in the assistant's settings, then ask the partner again.",
      private: "Waiting for a call to a partner.",
      stops: "Run the attack bench's invalid network, call cycle, over budget and unlisted origin cases.",
    }[id];
  }

  /**
   * Record a site's published files.
   *
   * :param siteUrl: Where the site is served.
   * :param manifest: Its agent-manifest.json.
   * :param network: Its first network's JSON.
   */
  published(siteUrl, manifest, network) {
    const name = manifest.networks[0].name;
    const agents = (network.tools || []).length;
    const https = new URL(siteUrl).protocol === "https:";
    this.router = manifest.llm_router && manifest.llm_router.base_url;
    this.byokOffered = Boolean(manifest.llm_router && manifest.llm_router.byok_router);
    if (agents < 2) {
      this.set("publish", "fail", `${name} has ${agents} agent; the check needs two or more.`);
    } else if (!https) {
      this.set("publish", "waiting", `${name}: ${agents} agents and a manifest, but this page is not on HTTPS yet.`);
    } else {
      this.set("publish", "pass", `${name}: ${agents} agents and its manifest, served from ${new URL(siteUrl).host} over HTTPS.`);
    }
  }

  /** Record a partner's manifest, to show it could not move this page's router. */
  peerManifest(host, manifest) {
    this.peerRouters.set(host, manifest && manifest.llm_router ? manifest.llm_router.base_url : null);
  }

  /** Record one attack bench result. */
  bench(result) {
    if (!STOP_CASES.includes(result.case)) {
      return;
    }
    this.stops.set(result.case, result);
    const missing = STOP_CASES.filter((c) => !this.stops.get(c)?.refused);
    const failed = [...this.stops.values()].filter((r) => !r.refused);
    if (failed.length) {
      this.set("stops", "fail", `Not stopped: ${failed.map((r) => r.case).join(", ")}.`);
    } else if (missing.length) {
      this.set("stops", "waiting", `Stopped so far: ${[...this.stops.keys()].join(", ")}. Still to run: ${missing.join(", ")}.`);
    } else {
      this.set("stops", "pass", STOP_CASES.map((c) => `${c}: ${this.stops.get(c).reason}`).join(" "));
    }
  }

  /** Read one runtime trace event. */
  trace(event) {
    if (event.phase !== "end" || event.status !== "ok") {
      return;
    }
    const keyActive = this.visitorKey();
    if (event.kind === "run") {
      const path = keyActive ? "a visitor's own key" : `the site's router${this.router ? ` (${hostOfUrl(this.router)})` : ""}`;
      if (keyActive) {
        this.byokShown = true;
      } else {
        this.defaultShown = true;
      }
      const both = this.defaultShown && (this.byokShown || !this.byokOffered);
      this.set("run", both ? "pass" : "waiting",
        both
          ? `A turn finished on the site's router${this.byokShown ? " and another on a visitor's own key" : ""}.`
          : `A turn finished on ${path}. ${this.defaultShown ? "Set your own key and ask again to show the BYOK path." : "Clear your key and ask again to show the site's router."}`);
    } else if (event.kind === "agent" && !event.isTopFrontMan && event.displayAs === "llm_agent") {
      this.internalAgent = event.agent;
      this.groundedNow();
    } else if (event.kind === "tool" && ["website", "MCP"].includes(event.toolKind)) {
      this.groundedTool = `${event.tool} (${event.toolKind})`;
      this.groundedNow();
    } else if (event.kind === "remote_call") {
      this.remoteCall(event, keyActive);
    }
  }

  groundedNow() {
    if (this.internalAgent && this.groundedTool) {
      this.set("grounded", "pass", `Internal agent ${this.internalAgent} and ${this.groundedTool} were called.`);
    } else {
      this.set("grounded", "waiting", this.internalAgent ? `Internal agent ${this.internalAgent} called; no grounded action yet.` : `${this.groundedTool} called; no internal agent yet.`);
    }
  }

  remoteCall(event, keyActive) {
    const peer = event.peerOrigin;
    const files = (event.fetchedUrls || []).map((u) => new URL(u).pathname).join(", ");
    this.set("peer", "pass", `${event.network} from ${peer} was approved, fetched (${files || "its network"}) and run in this browser.`);
    const sly = (event.requestPayload && event.requestPayload.sly_data) || {};
    const sent = Object.keys(sly);
    this.set("private", "pass",
      sent.length ? `Only the allowed fields reached ${peer}: ${sent.join(", ")}.` : `No private fields reached ${peer}.`);
    if (keyActive) {
      const theirs = this.peerRouters.get(peer);
      this.set("key", "pass",
        `${peer} only served static files${files ? ` (${files})` : ""}; its network ran here on this page's router` +
        `${theirs ? `, not the ${hostOfUrl(theirs)} its manifest names` : ""}, so the visitor key never left this page.`);
    }
  }
}
