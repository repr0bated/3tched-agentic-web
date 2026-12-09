// Agent Desktop page: wires desktop-core.js to the six panels. Shows only what verified
// in this browser; every refusal is shown with its reason.
import { AttackBench, ChainWatch, SpecChecks, identityCard, loadIdentities } from "./desktop-core.js";
import { WitnessStore } from "./lib/identity.js";
import { makeTranscript, verifyTranscript } from "./lib/transcript.js";

/** The desktop page. */
class Desktop {
  constructor(config) {
    this.config = config;
    this.witness = new WitnessStore(localStorage);
    this.identities = [];
    this.lastSigned = null;
    this.answers = [];
    this.engine = null;
    this.site = new URL(config.conversation.site, document.baseURI);
    this.byok = null;
    this.checks = new SpecChecks({ visitorKey: () => Boolean(this.byok && this.byok.loadTabByokSetup().key) });
    this.checks.onChange = () => this.renderChecks();
  }

  /** Draw the spec section 6 checks: each passes only on what this page saw. */
  renderChecks() {
    const list = document.getElementById("spec-checks");
    list.replaceChildren();
    for (const row of this.checks.rows()) {
      const item = document.createElement("li");
      item.className = { pass: "ok", fail: "bad", waiting: "waiting" }[row.state];
      const title = document.createElement("strong");
      title.textContent = `${{ pass: "✓", fail: "✗", waiting: "…" }[row.state]} ${row.title}`;
      const evidence = document.createElement("p");
      evidence.textContent = row.evidence;
      item.append(title, evidence);
      list.append(item);
    }
  }

  /** Record the conversation site's published manifest and network for the checks. */
  async readPublished() {
    const manifest = await (await fetch(new URL("agent-manifest.json", this.site))).json();
    const network = await (await fetch(new URL(manifest.networks[0].hocon, this.site))).json();
    this.checks.published(this.site.href, manifest, network);
  }

  /** After the runtime fetched a partner's network, note the router its manifest names. */
  async readPeerManifest(event) {
    try {
      const url = new URL("/agent-manifest.json", event.url);
      const manifest = await (await fetch(url)).json();
      this.checks.peerManifest(event.peerOrigin, manifest);
    } catch {
      this.checks.peerManifest(event.peerOrigin, null);
    }
  }

  /** Add one line to a log panel. */
  static log(listId, text, kind = "") {
    const item = document.createElement("li");
    if (kind) {
      item.className = kind;
    }
    item.textContent = `${new Date().toLocaleTimeString()}  ${text}`;
    const list = document.getElementById(listId);
    list.append(item);
    list.scrollTop = list.scrollHeight;
  }

  /** Verify every identity and draw its card; follow each verified chain. */
  async loadIdentities() {
    const entries = this.config.identities.map((entry) => ({ ...entry, base: new URL(entry.base, document.baseURI).href }));
    this.identities = await loadIdentities(entries, { witness: this.witness });
    const cards = document.getElementById("identity-cards");
    cards.replaceChildren();
    for (const entry of this.identities) {
      const card = identityCard(entry);
      const box = document.createElement("article");
      box.className = `card ${card.ok ? "verified" : "refused"}`;
      const list = document.createElement("dl");
      for (const [label, value] of card.rows) {
        const term = document.createElement("dt");
        term.textContent = label;
        const detail = document.createElement("dd");
        detail.textContent = value;
        list.append(term, detail);
      }
      box.append(list);
      if (!card.ok) {
        const reason = document.createElement("p");
        reason.className = "reason";
        reason.textContent = card.reason;
        box.append(reason);
      } else {
        this.follow(entry);
      }
      cards.append(box);
    }
  }

  /** Follow one identity's chain in the chain panel. */
  follow(entry) {
    Desktop.log("chain-log", `${entry.label}: verified from genesis to event ${entry.loaded.head.seq}`, "ok");
    new ChainWatch(entry.client, (row) => {
      if (row.ok) {
        Desktop.log("chain-log", `${entry.label}: event ${row.seq} ${row.op}, link checked`, "ok");
      } else {
        Desktop.log("chain-log", `${entry.label}: ${row.reason}`, "bad");
      }
    }).start();
  }

  /** The identity this page may speak through: on this page's own origin. */
  speaker() {
    return this.identities.find((entry) => entry.speaks_here && entry.loaded.ok) || null;
  }

  /** Boot the runtime for the conversation, with signed-only answers. */
  async loadConversation() {
    const status = document.getElementById("assistant-status");
    try {
      const runtime = await import(new URL("runtime/index.js", this.site).href);
      const booted = await runtime.boot("#agent-app", {
        originUrl: this.site.href,
        sandboxWorkerUrl: new URL("runtime/sandbox-worker.js", this.site).href,
      });
      this.engine = booted.engine;
      this.engine.speakAnswer = (text) => this.speak(text);
      await this.wireStatements();
      this.byok = await import(new URL("runtime/byok.js", this.site).href);
      booted.trace.addEventListener("event", (event) => {
        this.discovery(event.detail);
        this.checks.trace(event.detail);
        if (event.detail.kind === "remote_fetch" && event.detail.phase === "end" && event.detail.status === "ok") {
          this.readPeerManifest(event.detail);
        }
      });
      await this.readPublished();
      status.textContent = "Assistant ready. Answers show only once the identity signs them.";
    } catch (error) {
      status.textContent = `The assistant could not load: ${error.message}`;
    }
  }

  /**
   * Hand the conversation's signed statements to the caller site's page object, the same
   * one its accept_quote action uses, so quotes are checked against the pinned keys,
   * shown as verified or refused, and attached when the lab books.
   */
  async wireStatements() {
    const { App } = await import(new URL("script.js", this.site).href);
    const page = App.page;
    this.engine.statementHooks = {
      seen: (seen) => page.ledgerFor()?.seen(seen),
      attach: (args, target) => page.ledgerFor()?.attach(args, target) ?? args,
    };
    this.engine.verifyStatement = (seen) => page.verifyStatement(seen);
  }

  /**
   * Sign a final answer through this page's identity (runtime/ui.js calls this).
   *
   * :return: {ok: true, text, seq, principal} or {ok: false, reason}.
   */
  async speak(text) {
    const speaker = this.speaker();
    if (!speaker) {
      return { ok: false, reason: "No identity on this page's origin verified, so nothing can be signed here." };
    }
    const spoken = await speaker.client.speak(text);
    if (!spoken.ok) {
      return { ok: false, reason: spoken.reason };
    }
    this.lastSigned = { envelope: spoken.envelope, text: spoken.text };
    this.answers.push(this.lastSigned);
    return { ok: true, text: spoken.text, seq: spoken.seq, principal: spoken.envelope.principal };
  }

  /** Show the runtime's discovery events: manifests fetched, consent, refusals. */
  discovery(event) {
    const peer = event.peerOrigin || "";
    if (event.kind === "remote_fetch" && event.phase === "start") {
      Desktop.log("discovery-log", `Fetching ${peer}'s manifest and network`);
    } else if (event.kind === "remote_fetch" && event.phase === "end") {
      Desktop.log("discovery-log", event.status === "error" ? `${peer}: ${event.error}` : `Loaded ${event.brand || peer} (${event.network || "network"})`, event.status === "error" ? "bad" : "ok");
    } else if (event.kind === "consent") {
      Desktop.log("discovery-log", `Consent for ${peer}: ${event.decision || "asked"}`);
    } else if (event.kind === "identity_refused") {
      Desktop.log("discovery-log", `${peer}: ${event.reason}`, "bad");
    } else if (event.kind === "composition_skip" || event.kind === "composition_limit") {
      Desktop.log("discovery-log", `Skipped ${event.target}: ${event.reason}`, "bad");
    }
  }

  /** Run one attack bench case and log whether it was refused. */
  async attack(name) {
    const runtime = await import(new URL("runtime/index.js", this.site).href);
    const runner = await import(new URL("runtime/runner.js", this.site).href);
    const bench = new AttackBench({ witness: this.witness, runtime, runner });
    const manifest = await (await fetch(new URL("agent-manifest.json", this.site))).json();
    let result;
    if (name === "staleClone") {
      const clone = this.config.clone;
      result = await bench.staleClone({ base: new URL(clone.base, document.baseURI).href, principal: clone.principal });
    } else if (name === "tamperedByte") {
      const speaker = this.speaker();
      result = speaker
        ? await bench.tamperedByte(speaker.client, this.lastSigned)
        : { case: "tampered byte", refused: false, reason: "No identity on this origin verified to sign a line." };
    } else if (name === "unlistedOrigin") {
      result = await bench.unlistedOrigin(manifest, this.site.origin);
    } else if (name === "compositionCycle") {
      const config = await (await fetch(new URL(manifest.networks[0].hocon, this.site))).json();
      const ref = Object.keys(config.link_labels || {})[0];
      const folder = this.site.href.replace(/\/$/, "");
      result = ref
        ? await bench.compositionCycle(manifest, folder, ref)
        : { case: "composition cycle", refused: false, reason: "This site's network lists no partner to call back." };
    } else if (name === "overBudget") {
      result = bench.overBudget();
    } else {
      const config = await (await fetch(new URL(manifest.networks[0].hocon, this.site))).json();
      result = bench.invalidNetwork(config, manifest.networks[0].name);
    }
    Desktop.log("bench-log", `${result.case}: ${result.reason}`, result.refused ? "held" : "bad");
    this.checks.bench(result);
  }

  /**
   * Save every answer signed on this page as a transcript that verifies with no server.
   * The transcript is checked here before it is offered.
   */
  async saveTranscript() {
    const speaker = this.speaker();
    if (!speaker || !this.answers.length) {
      Desktop.log("chain-log", "Nothing signed on this page yet, so there is no transcript to save.", "bad");
      return;
    }
    const described = await (await fetch(new URL("api/perspective", speaker.client.base), { cache: "no-store" })).json();
    const transcript = makeTranscript(speaker.client.binding, described.events, this.answers);
    const checked = await verifyTranscript(transcript);
    if (!checked.ok) {
      Desktop.log("chain-log", `Transcript not saved: ${checked.reason}`, "bad");
      return;
    }
    const blob = new Blob([JSON.stringify(transcript, null, 2)], { type: "application/json" });
    const link = document.createElement("a");
    link.href = URL.createObjectURL(blob);
    link.download = `${speaker.client.binding.principal}-transcript-${checked.head.seq}.json`;
    link.click();
    URL.revokeObjectURL(link.href);
    Desktop.log("chain-log", `Saved a transcript of ${checked.answers.length} signed answers, verified to event ${checked.head.seq}`, "ok");
  }

  /** Wire the attack bench buttons. */
  wireBench() {
    for (const button of document.querySelectorAll("#bench button[data-case]")) {
      button.addEventListener("click", async () => {
        button.disabled = true;
        try {
          await this.attack(button.dataset.case);
        } catch (error) {
          Desktop.log("bench-log", `${button.textContent}: could not run (${error.message})`, "bad");
        } finally {
          button.disabled = false;
        }
      });
    }
  }
}

const config = await (await fetch(new URL("desktop.json", import.meta.url))).json();
const desktop = new Desktop(config);
desktop.renderChecks();
desktop.wireBench();
document.getElementById("save-transcript").addEventListener("click", () => desktop.saveTranscript());
await desktop.loadIdentities();
await desktop.loadConversation();
