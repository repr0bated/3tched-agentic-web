// Step 11 on the lab's side: the lab signs quotes on its page and through its bridge, the
// runtime hands signed statements to the page, and the booking window checks a buyer's
// acceptance on both chains before it books.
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

const BASE = "http://localhost:8080";
const SPIKE = process.env.SPIKE_DOOR || new URL("../../../door-check/target/debug/spike_door", import.meta.url).pathname;
globalThis.document = StubDocument.fromHtml(await readFile(new URL("../index.html", import.meta.url), "utf8"), `${BASE}/`);
const card = JSON.parse(await readFile(new URL("../identity/card.json", import.meta.url), "utf8"));
const { App } = await import("../script.js");
const { registerActions } = await import("../site-actions.js");
const { IdentityClient, WitnessStore } = await import("../identity/identity.js");
const { acceptQuote } = await import("../identity/hire.js");
const bridge = await import("../bridge/bridge-actions.js");
const { BookWindow } = await import("../bridge/book-window.js");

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

async function context(registry, model, hooks) {
  const config = JSON.parse(await readFile(new URL("../lab_desk.network.json", import.meta.url), "utf8"));
  const manifest = JSON.parse(await readFile(new URL("../agent-manifest.json", import.meta.url), "utf8"));
  const network = new AgentNetwork(config, "lab_desk");
  return {
    network, manifest, actions: registry, baseOrigin: BASE, displayOrigin: "localhost:8080",
    trace: new TraceBus(), isTop: true, frontMan: network.findFrontMan(), history: [], llm: model,
    confirmWebsiteActions: async () => true, statementHooks: hooks,
  };
}

test("the runtime hands a signed quote to the page and swaps refs the page holds", { skip: !existsSync(SPIKE) }, async (t) => {
  const labBase = await door(t, "lab", 8141);
  const page = new App({ client: new IdentityClient(labBase, { principal: "lab", witness: new WitnessStore() }) });
  page.useCard(card);
  await page.connect();
  App.page = page;
  const registry = new ActionRegistry();
  await registerActions({ register: registry.register.bind(registry, { base: BASE, network: "lab_desk" }) });
  const seen = [];
  const attached = [];
  const hooks = {
    seen: (s) => seen.push(s),
    attach: (args, target) => {
      attached.push(target);
      return args;
    },
  };
  const model = new ScriptedModel([
    { tool: "website_quote_job", arguments: { service: "torque_wrench", quantity: 3 } },
    { text: "Quote: 3 torque wrenches, 255.00 USD." },
  ]);
  const ctx = await context(registry, model, hooks);
  const notes = [];
  ctx.trace.addEventListener("event", (e) => e.detail.kind === "signed_statement" && notes.push(e.detail));
  await runAgent(ctx, ctx.frontMan, "What does it cost to calibrate 3 torque wrenches?", null, []);
  const receipt = model.toolResults(1)[0];
  assert.equal(receipt.status, "succeeded");
  assert.match(receipt.result.ref, /^signed:lab:\d+$/);
  assert.equal(receipt.result.quote.total, "255.00");
  assert.equal(seen.length, 1);
  assert.equal(notes.length, 1);
  assert.equal(seen[0].base, BASE);
  assert.equal(attached[0].base, BASE);
  // The page shows it only after checking it on the lab's chain.
  // The test page's identity is served from the spike door's base.
  const own = await page.verifyStatement({ base: labBase, statement: seen[0].statement });
  assert.equal(own.ok, true, own.reason);
  assert.equal(own.label, "Northgate Calibration Lab");
  assert.match(own.summary, /3 × torque wrench calibration, 255.00 USD/);
  const stranger = await page.verifyStatement({ base: "https://elsewhere.example/", statement: seen[0].statement });
  assert.match(stranger.reason, /no identity pinned/);
});

test("the booking window takes only known buyers' verified acceptances of this lab's quotes", { skip: !existsSync(SPIKE) }, async (t) => {
  const labBase = await door(t, "lab", 8143);
  const callerBase = await door(t, "caller", 8144);
  const lab = () => new IdentityClient(labBase, { principal: "lab", witness: new WitnessStore() });
  const quote = await bridge.quote({ service: "pressure_gauge", quantity: 2 }, lab());
  assert.equal(quote.ok, true, quote.reason);
  const labClient = lab();
  await labClient.load();
  const caller = new IdentityClient(callerBase, { principal: "caller", witness: new WitnessStore() });
  const accepted = await acceptQuote(caller, { pin: { principal: "lab", perspective_key: labClient.binding.perspective_key }, base: labBase }, quote.statement, { witness: new WitnessStore() });
  assert.equal(accepted.ok, true, accepted.reason);
  const buyers = [{ origin: "http://127.0.0.1:8080", principal: "caller", base: callerBase, label: "Caller" }];
  const options = { buyers, ownClient: async () => lab(), witness: new WitnessStore() };
  const signed = JSON.stringify(accepted.statement);

  assert.match((await BookWindow.prepare({ acceptance: signed }, { callerOrigin: "https://elsewhere.example" }, options)).reason, /only from the buyer sites/);
  assert.match((await BookWindow.prepare({ acceptance: accepted.ref }, { callerOrigin: "http://127.0.0.1:8080" }, options)).reason, /holds no statement/);
  const state = await BookWindow.prepare({ acceptance: signed }, { callerOrigin: "http://127.0.0.1:8080" }, options);
  assert.equal(state.ok, true, state.reason);
  assert.match(state.lines[0], /2 × pressure gauge calibration, 240.00 USD/);
  const booked = await BookWindow.confirm(state);
  assert.equal(booked.ok, true, booked.reason);
  assert.match(booked.booking, /^NG-\d+$/);
  assert.match(booked.ref, /^signed:lab:\d+$/);
  assert.equal(JSON.parse(booked.statement.text).acceptance.seq, accepted.statement.envelope.seq);
});
