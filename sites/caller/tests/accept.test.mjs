// Step 11 on the buyer's side: Harbor Fabrication's page holds the lab's signed quote,
// checks it against the lab's pinned perspective key, signs the acceptance through its
// own runtime, and hands the signed acceptance to the lab's booking window, which books.
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import test from "node:test";
import { ActionRegistry } from "../runtime/actions.js";
import { AgentNetwork } from "../runtime/kernel.js";
import { runAgent } from "../runtime/runner.js";
import { TraceBus } from "../runtime/trace.js";
import { StubDocument } from "./stub_document.mjs";
import { ScriptedModel } from "./scripted_model.mjs";

const BASE = "http://127.0.0.1:8080";
const SPIKE = process.env.SPIKE_DOOR || new URL("../../../door-check/target/debug/spike_door", import.meta.url).pathname;
globalThis.document = StubDocument.fromHtml(await readFile(new URL("../index.html", import.meta.url), "utf8"), `${BASE}/`);
const card = JSON.parse(await readFile(new URL("../identity/card.json", import.meta.url), "utf8"));
const { App } = await import("../script.js");
const { registerActions } = await import("../site-actions.js");
const { AssistantMount } = await import("../site.js");
const { IdentityClient, WitnessStore } = await import("../identity/identity.js");
const labBridge = await import("../../lab/bridge/bridge-actions.js");
const { BookWindow } = await import("../../lab/bridge/book-window.js");

async function door(t, principal, port) {
  const child = spawn(SPIKE, [], { stdio: "ignore", env: { ...process.env, SPIKE_ADDR: `127.0.0.1:${port}`, SPIKE_PRINCIPAL: principal } });
  t.after(() => child.kill());
  const base = `http://127.0.0.1:${port}/`;
  for (let i = 0; i < 100; i += 1) {
    try {
      if ((await fetch(new URL("api/perspective/head", base))).ok) return base;
    } catch {}
    await new Promise((r) => setTimeout(r, 100));
  }
  throw new Error("door did not start");
}

/** A caller page on its own door, with the lab pinned at labBase (or unpinned). */
async function callerPage(callerBase, labBase, perspectiveKey) {
  const page = new App({ client: new IdentityClient(callerBase, { principal: "caller", witness: new WitnessStore() }) });
  page.useCard(card);
  await page.connect();
  page.peers = [{ base: labBase, principal: "lab", perspective_key: perspectiveKey, label: "Northgate Calibration Lab" }];
  App.page = page;
  return page;
}

async function labQuote(labBase) {
  const client = new IdentityClient(labBase, { principal: "lab", witness: new WitnessStore() });
  const quote = await labBridge.quote({ service: "torque_wrench", quantity: 3 }, client);
  assert.equal(quote.ok, true, quote.reason);
  await client.load();
  return { quote, key: client.binding.perspective_key };
}

test("the caller accepts the lab's signed quote and the lab books it", { skip: !existsSync(SPIKE) }, async (t) => {
  const labBase = await door(t, "lab", 8161);
  const callerBase = await door(t, "caller", 8162);
  const { quote, key } = await labQuote(labBase);
  const page = await callerPage(callerBase, labBase, key);
  // The page and its container share an origin, as on the real site.
  const site = new URL(callerBase).origin;
  // The lab's reply reached this page through a partner call; the runtime notes it.
  AssistantMount.statementHooks.seen({ base: labBase, statement: quote.statement });
  const shown = await page.verifyStatement({ base: labBase, statement: quote.statement });
  assert.equal(shown.ok, true, shown.reason);
  assert.equal(shown.label, "Northgate Calibration Lab");
  // The confirmation dialog names the provider and the quote's terms.
  const item = { action: "accept_quote", origin: new URL(callerBase).origin, effect: "irreversible", arguments: { quote: quote.ref } };
  const dialog = AssistantMount.dialogContent(item);
  assert.equal(dialog.title, "Accept this quote?");
  assert.equal(dialog.details.From, "Northgate Calibration Lab");
  assert.match(dialog.details.Quote, /3 × torque wrench calibration, 255.00 USD/);
  assert.match(AssistantMount.dialogContent({ ...item, arguments: { quote: "signed:lab:999" } }).refusal, /holds no statement/);

  const config = JSON.parse(await readFile(new URL("../caller_desk.network.json", import.meta.url), "utf8"));
  const manifest = JSON.parse(await readFile(new URL("../agent-manifest.json", import.meta.url), "utf8"));
  const network = new AgentNetwork(config, "caller_desk");
  const registry = new ActionRegistry();
  await registerActions({ register: registry.register.bind(registry, { base: site, network: "caller_desk" }) });
  const model = new ScriptedModel([
    { tool: "website_accept_quote", arguments: { quote: quote.ref } },
    { text: "Accepted." },
  ]);
  const confirmed = [];
  const ctx = {
    network, manifest, actions: registry, baseOrigin: site, displayOrigin: new URL(site).host,
    trace: new TraceBus(), isTop: true, frontMan: network.findFrontMan(), history: [], llm: model,
    confirmWebsiteActions: async (list) => {
      confirmed.push(list);
      return true;
    },
    statementHooks: AssistantMount.statementHooks,
  };
  await runAgent(ctx, ctx.frontMan, `Accept ${quote.ref}.`, null, []);
  assert.equal(confirmed.length, 1, "the visitor confirms the acceptance first");
  const receipt = model.toolResults(1)[0];
  assert.equal(receipt.status, "succeeded");
  assert.equal(receipt.result.ok, true, receipt.result.reason);
  assert.match(receipt.result.ref, /^signed:caller:\d+$/);

  // Asking the lab to book with the acceptance's ref sends the signed acceptance itself.
  const sent = AssistantMount.statementHooks.attach({ acceptance: receipt.result.ref }, { base: labBase, action: "book_job" });
  const signed = JSON.parse(sent.acceptance);
  assert.equal(signed.envelope.principal, "caller");
  // The caller's own actions get refs untouched.
  assert.deepEqual(AssistantMount.statementHooks.attach({ quote: quote.ref }, { base: site }), { quote: quote.ref });

  const buyers = [{ origin: site, principal: "caller", base: callerBase, label: "Harbor Fabrication" }];
  const lab = () => new IdentityClient(labBase, { principal: "lab", witness: new WitnessStore() });
  const state = await BookWindow.prepare(sent, { callerOrigin: site }, { buyers, ownClient: async () => lab(), witness: new WitnessStore() });
  assert.equal(state.ok, true, state.reason);
  const booked = await BookWindow.confirm(state);
  assert.equal(booked.ok, true, booked.reason);
  assert.match(booked.booking, /^NG-\d+$/);
  // The caller's page checks the lab's booking on the lab's chain.
  const bookingShown = await page.verifyStatement({ base: labBase, statement: booked.statement });
  assert.equal(bookingShown.ok, true, bookingShown.reason);
  assert.match(bookingShown.summary, /NG-\d+/);
});

test("without the lab's perspective key pinned, the caller refuses the quote", { skip: !existsSync(SPIKE) }, async (t) => {
  const labBase = await door(t, "lab", 8163);
  const callerBase = await door(t, "caller", 8164);
  const { quote } = await labQuote(labBase);
  const page = await callerPage(callerBase, labBase, undefined);
  AssistantMount.statementHooks.seen({ base: labBase, statement: quote.statement });
  const shown = await page.verifyStatement({ base: labBase, statement: quote.statement });
  assert.equal(shown.ok, false);
  assert.match(shown.reason, /not pinned a perspective key/);
  const before = (await page.chainHead()).head.seq;
  const accepted = await page.accept(quote.ref);
  assert.equal(accepted.ok, false);
  assert.ok(accepted.reason.length > 0);
  assert.equal((await page.chainHead()).head.seq, before, "nothing was signed");
});
