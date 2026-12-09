// A 3tched identity site (the same script serves the lab and the caller).
// The page asks its own container, through the door's perspective routes, who it is, and
// shows only what it verified in this browser: the binding, the chain from genesis and the
// head this browser has witnessed. When no container answers (a static copy of the site),
// it falls back to ./identity/card.json and says plainly that nothing is connected. It
// never shows a key, seal or head it has not verified.
import { IdentityClient, WitnessStore } from "./identity/identity.js";
import { StatementLedger } from "./identity/ledger.js";
import { acceptHeldQuote, issueQuote } from "./identity/hire.js";
import { parseRef, readStatement, summarize } from "./identity/statements.js";

/** The page object shared by the page script, site.js and site-actions.js. */
export class App {
  static page = null;

  /**
   * :param options: {client} to use an IdentityClient made elsewhere, such as in a test.
   */
  constructor({ client = null } = {}) {
    this.card = null;
    this.loadError = null;
    this.identity = null;
    this.refusal = null;
    this.client = client;
    this.peers = [];
    this.services = null;
    this.ledger = null;
  }

  /**
   * The identities this site's network pinned for the partner sites it calls, from the
   * network's link_identities and link_labels.
   *
   * :param config: The network file's config.
   * :return: [{base, principal, perspective_key, label}].
   */
  static peersFrom(config) {
    const pins = config?.link_identities || {};
    return Object.entries(pins).map(([ref, pin]) => ({
      base: new URL("./", ref).href,
      principal: pin.principal,
      perspective_key: pin.perspective_key,
      label: config.link_labels?.[ref] || pin.principal,
    }));
  }

  /** Read one of this site's JSON files, in a browser or in the site's Node tests. */
  static async readSiteJson(path) {
    const url = new URL(path, import.meta.url);
    if (url.protocol === "file:") {
      const { readFile } = await import("node:fs/promises");
      return JSON.parse(await readFile(url, "utf8"));
    }
    const response = await fetch(url);
    if (!response.ok) {
      throw new Error(`${path} returned HTTP ${response.status}`);
    }
    return response.json();
  }

  /** Read the pinned partner identities from this site's own network file. */
  async loadPeers() {
    try {
      const manifest = await App.readSiteJson("./agent-manifest.json");
      const network = await App.readSiteJson(manifest.networks[0].hocon);
      this.peers = App.peersFrom(network.config || network);
    } catch {
      this.peers = [];
    }
  }

  /** The record of signed statements this page's agents saw, once the client exists. */
  ledgerFor() {
    if (!this.ledger && this.client) {
      this.ledger = new StatementLedger({
        own: { base: this.client.base, principal: this.client.expectedPrincipal, label: this.card?.display_name || this.client.expectedPrincipal },
        peers: this.peers,
        witness: this.client.witness,
      });
    }
    return this.ledger;
  }

  /**
   * The identity client for this page's own container. The container's door serves this
   * site, so its routes are on the page's own origin.
   *
   * :param principal: The principal this site speaks for.
   * :return: The client.
   */
  static clientFor(principal) {
    const storage = typeof localStorage !== "undefined" ? localStorage : undefined;
    const base = typeof document !== "undefined" ? new URL("/", document.URL).href : "http://localhost/";
    return new IdentityClient(base, { principal, witness: new WitnessStore(storage) });
  }

  /** Load the published card, then verify the live identity behind it. */
  async load() {
    try {
      const response = await fetch(new URL("./identity/card.json", import.meta.url));
      if (!response.ok) {
        throw new Error(`card returned HTTP ${response.status}`);
      }
      this.card = await response.json();
    } catch (error) {
      this.loadError = String(error.message || error);
    }
    await this.loadPeers();
    await this.connect();
  }

  /**
   * Use a card that was read some other way, such as from a test fixture.
   *
   * :param card: The identity card as published.
   */
  useCard(card) {
    this.card = structuredClone(card);
    this.loadError = null;
    this.render();
  }

  /** Verify the live identity. A refusal is kept and shown; nothing unverified is. */
  async connect() {
    if (!this.client && this.card) {
      this.client = App.clientFor(this.card.principal);
    }
    if (this.client) {
      const loaded = await this.client.load();
      this.identity = loaded.ok ? loaded : null;
      this.refusal = loaded.ok ? null : loaded;
    }
    this.render();
  }

  /**
   * Return what this page verified about its identity.
   *
   * :return: {ok: true, verified: true, identity} once the container's identity verified,
   *   {ok: true, verified: false, card, reason} when only the published card is known
   *   because no container answered, or {ok: false, reason} when the container answered
   *   and was refused, or nothing has loaded.
   */
  getIdentity() {
    if (this.identity) {
      return { ok: true, verified: true, identity: App.summary(this.identity, this.card) };
    }
    if (this.refusal && this.refusal.kind !== "unreachable") {
      return { ok: false, reason: this.refusal.reason };
    }
    if (this.card) {
      return {
        ok: true,
        verified: false,
        card: structuredClone(this.card),
        reason: this.refusal ? this.refusal.reason : "The container has not been checked yet.",
      };
    }
    return { ok: false, reason: this.loadError || "The identity card has not loaded yet." };
  }

  /** Forget the verified identity after a refusal, and show why. */
  refuse(refusal) {
    if (refusal.kind !== "unreachable") {
      this.identity = null;
      this.refusal = refusal;
    }
    this.render();
    return { ok: false, reason: refusal.reason };
  }

  /**
   * Check the identity's chain head again, against what this browser witnessed.
   *
   * :return: {ok: true, head} or {ok: false, reason}.
   */
  async chainHead() {
    if (!this.identity) {
      return { ok: false, reason: this.getIdentity().reason || "The identity is not verified." };
    }
    const checked = await this.client.checkHead();
    if (!checked.ok) {
      return this.refuse(checked);
    }
    this.identity.head = checked.head;
    this.render();
    return { ok: true, head: { ...checked.head } };
  }

  /**
   * Have the identity speak a final answer, and return it only if it verified: signed by
   * the bound perspective key over this exact text and recorded on the chain. The chat
   * shows this in place of the model's raw text.
   *
   * :param text: The answer the agents wrote.
   * :return: {ok: true, text, seq, principal} or {ok: false, reason}.
   */
  async speak(text) {
    if (!this.identity) {
      return { ok: false, reason: this.getIdentity().reason || "The identity is not verified." };
    }
    const spoken = await this.client.speak(text);
    if (!spoken.ok) {
      return this.refuse(spoken);
    }
    const head = this.client.witness.get(this.identity.binding.principal, this.identity.binding.perspective_key);
    if (head) {
      this.identity.head = { ...head };
    }
    this.render();
    return { ok: true, text: spoken.text, seq: spoken.seq, principal: spoken.envelope.principal };
  }

  /** Note the head after this identity spoke, and show it. */
  afterSpeaking() {
    const binding = this.client.binding;
    if (this.identity && binding) {
      this.identity.head = { ...this.client.witness.get(binding.principal, binding.perspective_key) };
    }
    this.render();
  }

  /**
   * Price a job from this site's own list and sign the quote.
   *
   * :param service: A service id from identity/services.json.
   * :param quantity: How many items.
   * :return: {ok, ref, summary, quote, statement} or {ok: false, reason}.
   */
  async quote(service, quantity) {
    if (!this.identity) {
      return { ok: false, reason: this.getIdentity().reason || "The identity is not verified." };
    }
    if (!this.services) {
      this.services = (await App.readSiteJson("./identity/services.json")).services;
    }
    const quoted = await issueQuote(this.client, this.services, service, quantity);
    this.afterSpeaking();
    return quoted;
  }

  /**
   * Accept a partner's quote that this page's agents saw, by its reference, and sign the
   * acceptance.
   *
   * :param ref: signed:<provider>:<seq>.
   * :return: {ok, ref, summary, statement} or {ok: false, reason}.
   */
  async accept(ref) {
    if (!this.identity) {
      return { ok: false, reason: this.getIdentity().reason || "The identity is not verified." };
    }
    const accepted = await acceptHeldQuote(this.ledgerFor(), this.client, ref);
    this.afterSpeaking();
    return accepted;
  }

  /**
   * Describe a statement this page's agents saw, by its reference, for a confirmation
   * dialog. It does not verify; the action that uses the statement does.
   *
   * :param ref: signed:<principal>:<seq>.
   * :return: {ok: true, from, summary} or {ok: false, reason}.
   */
  heldStatement(ref) {
    const parsed = parseRef(ref);
    if (!parsed.ok) {
      return parsed;
    }
    const held = this.ledger?.held.get(ref);
    if (!held) {
      return { ok: false, reason: `This page holds no statement ${ref} from this conversation.` };
    }
    const read = readStatement(held.statement.text);
    if (!read.ok) {
      return read;
    }
    const peer = this.peers.find((p) => new URL(p.base).href === new URL(held.base).href);
    return { ok: true, from: peer ? peer.label : held.base, summary: summarize(read.statement) };
  }

  /**
   * The partner sites this identity's network calls, as pinned in its network file.
   *
   * :return: {partners: [{name, link, principal, perspective_key_pinned}]}.
   */
  partners() {
    return {
      partners: this.peers.map((peer) => ({
        name: peer.label,
        link: peer.base,
        principal: peer.principal,
        perspective_key_pinned: Boolean(peer.perspective_key),
      })),
    };
  }

  /**
   * Check a signed statement that a website action returned, for the chat.
   *
   * :param seen: {base, statement} from the runtime.
   * :return: The ledger's verify() result.
   */
  async verifyStatement(seen) {
    const ledger = this.ledgerFor();
    return ledger ? ledger.verify(seen) : { ok: false, reason: "This page's identity has not loaded." };
  }

  /**
   * The facts a visitor or the agent can rely on, from a verified load.
   *
   * :param identity: IdentityClient.load()'s result.
   * :param card: The published card, for the display name.
   * :return: Plain data.
   */
  static summary(identity, card) {
    return {
      display_name: card ? card.display_name : identity.binding.principal,
      principal: identity.binding.principal,
      network: identity.network,
      perspective_key: identity.binding.perspective_key,
      wireguard_key_fingerprint: identity.wgFingerprint,
      chain_head: { ...identity.head },
      issued_identity: identity.issued ? "present" : "none",
    };
  }

  /** Show the identity in the page. */
  render() {
    const target = typeof document !== "undefined" ? document.querySelector("#identity-card") : null;
    if (!target) {
      return;
    }
    const known = this.getIdentity();
    let rows;
    if (known.ok && known.verified) {
      const id = known.identity;
      rows = [
        ["Identity", id.display_name],
        ["Principal", id.principal],
        ["Status", "verified in this browser"],
        ["Perspective key", id.perspective_key],
        ["WireGuard key fingerprint", id.wireguard_key_fingerprint],
        ["Chain head", `event ${id.chain_head.seq}, ${id.chain_head.hash}`],
      ];
    } else if (known.ok) {
      rows = [
        ["Identity", known.card.display_name],
        ["Principal", known.card.principal],
        ["Status", "not connected"],
        ["Note", known.reason],
      ];
    } else {
      rows = [["Identity", "refused"], ["Reason", known.reason]];
    }
    // One text block: shown as text, never parsed as HTML.
    target.textContent = rows.map(([label, value]) => `${label}: ${value}`).join("\n");
  }
}

App.page = new App();
if (typeof window !== "undefined") {
  App.page.load();
}
