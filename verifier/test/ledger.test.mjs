// The page's statement ledger against two real doors: it holds what actions returned,
// verifies with pinned keys, attaches statements only for other sites' actions, and the
// buyer accepts a held quote by reference.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import test from "node:test";
import { IdentityClient, WitnessStore } from "../identity.js";
import { acceptHeldQuote, checkAcceptance, issueQuote } from "../hire.js";
import { attachedStatement, StatementLedger } from "../ledger.js";

const SPIKE = process.env.SPIKE_DOOR || new URL("../../door-check/target/debug/spike_door", import.meta.url).pathname;
const SERVICES = [{ id: "multimeter", name: "multimeter calibration", unit_cents: 6000, currency: "USD", turnaround_working_days: 2 }];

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

test("attachedStatement refuses bare references and junk", () => {
  assert.match(attachedStatement("signed:lab:4").reason, /holds no statement/);
  assert.equal(attachedStatement("{}").ok, false);
  assert.equal(attachedStatement(JSON.stringify({ envelope: {}, text: "x" })).ok, true);
});

test("ledger holds, verifies, attaches and accepts by reference", { skip: !existsSync(SPIKE) }, async (t) => {
  const labBase = await door(t, "lab", 8131);
  const callerBase = await door(t, "caller", 8132);
  const lab = new IdentityClient(labBase, { principal: "lab", witness: new WitnessStore() });
  const quote = await issueQuote(lab, SERVICES, "multimeter", 2);
  assert.equal(quote.ok, true, quote.reason);

  const witness = new WitnessStore();
  const own = { base: callerBase, principal: "caller", label: "Caller" };
  const unpinned = new StatementLedger({ own, peers: [{ base: labBase, principal: "lab", label: "Lab" }], witness });
  unpinned.seen({ base: labBase, statement: quote.statement });
  assert.match((await unpinned.resolve(quote.ref)).reason, /not pinned a perspective key/);

  const ledger = new StatementLedger({
    own,
    peers: [{ base: labBase, principal: "lab", perspective_key: lab.binding.perspective_key, label: "Lab" }],
    witness,
  });
  assert.match((await ledger.resolve(quote.ref)).reason, /no statement/);
  ledger.seen({ base: labBase, statement: quote.statement });
  const shown = await ledger.verify({ base: labBase, statement: quote.statement });
  assert.equal(shown.ok, true, shown.reason);
  assert.equal(shown.label, "Lab");
  assert.match(shown.summary, /2 × multimeter calibration, 120.00 USD/);
  const tampered = { ...quote.statement, text: quote.statement.text.replace("120.00", "12.00") };
  assert.equal((await ledger.verify({ base: labBase, statement: tampered })).ok, false);
  assert.equal((await ledger.verify({ base: "http://127.0.0.1:9/", statement: quote.statement })).ok, false);

  const caller = new IdentityClient(callerBase, { principal: "caller", witness });
  const accepted = await acceptHeldQuote(ledger, caller, quote.ref);
  assert.equal(accepted.ok, true, accepted.reason);
  ledger.seen({ base: callerBase, statement: accepted.statement });
  assert.equal((await ledger.verify({ base: callerBase, statement: accepted.statement })).ok, true);

  // Only another site's action gets the statement attached; this page's own reads the ref.
  assert.deepEqual(ledger.attach({ acceptance: accepted.ref }, { base: callerBase }), { acceptance: accepted.ref });
  const sent = ledger.attach({ acceptance: accepted.ref, note: "signed:lab:999" }, { base: labBase });
  assert.equal(sent.note, "signed:lab:999");
  const attached = attachedStatement(sent.acceptance);
  assert.equal(attached.ok, true);
  const checked = await checkAcceptance(lab, { pin: { principal: "caller" }, base: callerBase }, attached.signed, { witness: new WitnessStore() });
  assert.equal(checked.ok, true, checked.reason);
  assert.equal((await acceptHeldQuote(ledger, caller, accepted.ref)).ok, false);
});
