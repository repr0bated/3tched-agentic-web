// The hire flow against two real perspective doors: the lab quotes, the caller accepts,
// the lab books, and every forged or misdirected step is refused.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import test from "node:test";
import { IdentityClient, WitnessStore } from "../identity.js";
import { acceptQuote, book, checkAcceptance, issueQuote } from "../hire.js";
import { addWorkingDays, canonicalJson, parseRef, readStatement, verifyStatement } from "../statements.js";

const SPIKE = process.env.SPIKE_DOOR || new URL("../../door-check/target/debug/spike_door", import.meta.url).pathname;

const SERVICES = [
  { id: "torque_wrench", name: "torque wrench calibration", unit_cents: 8500, currency: "USD", turnaround_working_days: 3 },
];

async function door(t, principal, port) {
  const child = spawn(SPIKE, [], {
    stdio: "ignore",
    env: { ...process.env, SPIKE_ADDR: `127.0.0.1:${port}`, SPIKE_PRINCIPAL: principal, SPIKE_NETWORK: `http://127.0.0.1:${port}/${principal}_desk` },
  });
  t.after(() => child.kill());
  const base = `http://127.0.0.1:${port}/`;
  for (let i = 0; i < 100; i += 1) {
    try {
      if ((await fetch(new URL("api/perspective/head", base))).ok) {
        return base;
      }
    } catch {}
    await new Promise((r) => setTimeout(r, 100));
  }
  throw new Error(`${principal} door did not start`);
}

test("statements are canonical and refs parse", () => {
  assert.equal(canonicalJson({ b: 1, a: { d: [2, "x"], c: null } }), '{"a":{"c":null,"d":[2,"x"]},"b":1}');
  assert.deepEqual(parseRef("signed:lab:17"), { ok: true, principal: "lab", seq: 17 });
  assert.equal(parseRef("signed:lab:0").ok, false);
  assert.equal(parseRef("lab 17").ok, false);
  assert.equal(readStatement('{"v":"3tched-quote/1"}').ok, false);
  assert.equal(addWorkingDays(new Date("2026-12-11T15:00:00Z"), 3), "2026-12-16");
});

test("hire flow across two real doors", { skip: !existsSync(SPIKE) }, async (t) => {
  const labBase = await door(t, "lab", 8121);
  const callerBase = await door(t, "caller", 8122);
  // Each party in its own browser storage.
  const labOwn = new IdentityClient(labBase, { principal: "lab", witness: new WitnessStore() });
  const callerOwn = new IdentityClient(callerBase, { principal: "caller", witness: new WitnessStore() });

  assert.equal((await issueQuote(labOwn, SERVICES, "pressure_gauge", 1)).ok, false);
  assert.equal((await issueQuote(labOwn, SERVICES, "torque_wrench", 0)).ok, false);
  const quote = await issueQuote(labOwn, SERVICES, "torque_wrench", 3);
  assert.equal(quote.ok, true, quote.reason);
  assert.equal(quote.quote.total, "255.00");
  assert.match(quote.ref, /^signed:lab:\d+$/);

  // The caller pinned the lab's key from its manifest.
  const labKey = labOwn.binding.perspective_key;
  const provider = { pin: { principal: "lab", perspective_key: labKey }, base: labBase };
  const wrongPin = { pin: { principal: "lab", perspective_key: callerOwn.binding?.perspective_key || "x".repeat(43) }, base: labBase };
  assert.match((await acceptQuote(callerOwn, wrongPin, quote.statement, { witness: new WitnessStore() })).reason, /pinned/);
  const altered = { ...quote.statement, text: quote.statement.text.replace("255.00", "155.00") };
  assert.equal((await acceptQuote(callerOwn, provider, altered, { witness: new WitnessStore() })).ok, false);

  const callerWitness = new WitnessStore();
  const accepted = await acceptQuote(callerOwn, provider, quote.statement, { witness: callerWitness });
  assert.equal(accepted.ok, true, accepted.reason);
  assert.match(accepted.ref, /^signed:caller:\d+$/);
  const acceptance = JSON.parse(accepted.statement.text);
  assert.equal(acceptance.quote.seq, parseRef(quote.ref).seq);
  assert.equal(acceptance.quote.terms.total, "255.00");

  // The lab knows the caller's origin and principal; its key is read from the caller's door.
  const buyer = { pin: { principal: "caller" }, base: callerBase };
  const checked = await checkAcceptance(labOwn, buyer, accepted.statement, { witness: new WitnessStore() });
  assert.equal(checked.ok, true, checked.reason);

  // A quote the lab never signed: same shape, but terms its chain does not record.
  const forged = await callerOwn.speak(canonicalJson({ ...acceptance, quote: { ...acceptance.quote, terms: { ...acceptance.quote.terms, total: "1.00" } } }));
  assert.equal(forged.ok, true);
  const refused = await checkAcceptance(labOwn, buyer, { envelope: forged.envelope, text: forged.text }, { witness: new WitnessStore() });
  assert.match(refused.reason, /no quote at event/);
  // An acceptance signed by someone other than the buyer the origin maps to.
  const impostor = await checkAcceptance(labOwn, { pin: { principal: "lab" }, base: labBase }, accepted.statement, { witness: new WitnessStore() });
  assert.equal(impostor.ok, false);

  const booked = await book(labOwn, checked, new Date("2026-12-11T15:00:00Z"));
  assert.equal(booked.ok, true, booked.reason);
  assert.equal(booked.ready_by, "2026-12-16");
  assert.equal(booked.booking, `NG-${acceptance.quote.seq}`);
  const verified = await verifyStatement({ principal: "lab", perspective_key: labKey }, labBase, booked.statement, { witness: callerWitness });
  assert.equal(verified.ok, true, verified.reason);
  assert.equal(verified.statement.acceptance.seq, parseRef(accepted.ref).seq);
});
