// The identity client against a fake door built from the Rust test vectors, then, when the
// spike door binary has been built, against the real perspective routes.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { IdentityClient, judgeHead, WitnessStore, wireguardFingerprint } from "../identity.js";

const vectors = JSON.parse(await readFile(new URL("../../vectors.json", import.meta.url), "utf8"));
const clone = (x) => JSON.parse(JSON.stringify(x));
const BASE = "https://lab.example/";

/** A fake door: serves the first `upto` vector events, like the bridge's routes do. */
function fakeDoor(events, { binding = vectors.binding } = {}) {
  const state = { events: clone(events) };
  const head = () => {
    const last = state.events[state.events.length - 1];
    return { principal: binding.principal, perspective_key: binding.perspective_key, seq: last.event_id, hash: last.event_hash };
  };
  const fetch = async (url) => {
    const u = new URL(url);
    let body;
    if (u.pathname === "/api/perspective") {
      body = { principal: binding.principal, network: "https://lab.example/lab_desk", binding, issued: null, events: state.events };
    } else if (u.pathname === "/api/perspective/events") {
      const after = Number(u.searchParams.get("after"));
      body = { head: head(), events: state.events.filter((e) => e.event_id > after).slice(0, 256) };
    } else {
      return new Response(JSON.stringify({ error: "not found" }), { status: 404 });
    }
    return new Response(JSON.stringify(body), { status: 200 });
  };
  return { state, fetch };
}

test("a fresh browser loads the identity from genesis and witnesses its head", async () => {
  const door = fakeDoor(vectors.events);
  const witness = new WitnessStore();
  const client = new IdentityClient(BASE, { fetch: door.fetch, witness, principal: "lab" });
  const loaded = await client.load();
  assert.equal(loaded.ok, true, loaded.reason);
  assert.equal(loaded.head.seq, 6);
  assert.match(loaded.wgFingerprint, /^[0-9a-f]{64}$/);
  assert.deepEqual(witness.get("lab", vectors.binding.perspective_key), loaded.head);
});

test("the wrong principal is refused", async () => {
  const door = fakeDoor(vectors.events);
  const client = new IdentityClient(BASE, { fetch: door.fetch, principal: "trade" });
  const loaded = await client.load();
  assert.equal(loaded.ok, false);
  assert.match(loaded.reason, /speaks for trade/);
});

test("each signed answer is accepted only with its text and its chain event", async () => {
  const door = fakeDoor(vectors.events.slice(0, 1));
  const client = new IdentityClient(BASE, { fetch: door.fetch });
  assert.equal((await client.load()).ok, true);
  for (const speech of vectors.speeches) {
    door.state.events = clone(vectors.events.slice(0, speech.envelope.seq));
    const accepted = await client.accept(speech.envelope, speech.text);
    assert.equal(accepted.ok, true, accepted.reason);
  }
  const last = vectors.speeches[vectors.speeches.length - 1];
  const changed = await client.accept(last.envelope, `${last.text}!`);
  assert.equal(changed.ok, false);
  assert.match(changed.reason, /differs from the text/);
});

test("an older answer is matched inside the history this browser already holds", async () => {
  const door = fakeDoor(vectors.events);
  const client = new IdentityClient(BASE, { fetch: door.fetch });
  assert.equal((await client.load()).ok, true);
  for (const speech of vectors.speeches) {
    const accepted = await client.accept(speech.envelope, speech.text);
    assert.equal(accepted.ok, true, accepted.reason);
  }
  const forked = clone(vectors.events);
  forked[1].canonical = forked[1].canonical.replace("lab_desk", "lab_desc");
  door.state.events = forked;
  const refused = await client.accept(vectors.speeches[0].envelope, vectors.speeches[0].text);
  assert.equal(refused.ok, false);
});

test("an answer whose event is not on the chain yet is refused", async () => {
  const door = fakeDoor(vectors.events.slice(0, 1));
  const client = new IdentityClient(BASE, { fetch: door.fetch });
  assert.equal((await client.load()).ok, true);
  const speech = vectors.speeches[0];
  const result = await client.accept(speech.envelope, speech.text);
  assert.equal(result.ok, false);
  assert.match(result.reason, /No chain event/);
});

test("an older copy of the identity is refused as stale", async () => {
  const witness = new WitnessStore();
  const full = new IdentityClient(BASE, { fetch: fakeDoor(vectors.events).fetch, witness });
  assert.equal((await full.load()).ok, true);
  const older = new IdentityClient(BASE, { fetch: fakeDoor(vectors.events.slice(0, 4)).fetch, witness });
  const loaded = await older.load();
  assert.equal(loaded.ok, false);
  assert.equal(loaded.kind, "stale");
});

test("a second history at the same sequence is refused as a fork", async () => {
  const witness = new WitnessStore();
  witness.set("lab", vectors.binding.perspective_key, { seq: 6, hash: "ab".repeat(32) });
  const client = new IdentityClient(BASE, { fetch: fakeDoor(vectors.events).fetch, witness });
  const loaded = await client.load();
  assert.equal(loaded.ok, false);
  assert.equal(loaded.kind, "fork");
});

test("a history that rewrote an event this browser saw is refused as a fork", async () => {
  const witness = new WitnessStore();
  witness.set("lab", vectors.binding.perspective_key, { seq: 3, hash: "cd".repeat(32) });
  const client = new IdentityClient(BASE, { fetch: fakeDoor(vectors.events).fetch, witness });
  const loaded = await client.load();
  assert.equal(loaded.ok, false);
  assert.equal(loaded.kind, "fork");
});

test("a changed byte in a served event is refused", async () => {
  const events = clone(vectors.events);
  events[2].canonical = events[2].canonical.replace('"lab"', '"lap"');
  const client = new IdentityClient(BASE, { fetch: fakeDoor(events).fetch });
  const loaded = await client.load();
  assert.equal(loaded.ok, false);
  assert.match(loaded.reason, /do not hash/);
});

test("a chain whose first event records another binding is refused", async () => {
  const binding = clone(vectors.binding);
  binding.wg_public_key = Buffer.alloc(32, 7).toString("base64");
  const client = new IdentityClient(BASE, { fetch: fakeDoor(vectors.events, { binding }).fetch });
  const loaded = await client.load();
  assert.equal(loaded.ok, false);
});

test("an identity whose chain ends in a handoff is shown as moved", async () => {
  const events = clone(vectors.events);
  const last = events[events.length - 1];
  const body = JSON.parse(last.canonical);
  body.op = { custom: "export" };
  body.input_payload = { to: "vps-2" };
  const { keccakHex } = await import("../verify.js");
  last.canonical = JSON.stringify(body);
  last.event_hash = keccakHex(last.canonical);
  const client = new IdentityClient(BASE, { fetch: fakeDoor(events).fetch });
  const loaded = await client.load();
  assert.equal(loaded.ok, false);
  assert.equal(loaded.kind, "moved");
  assert.match(loaded.reason, /vps-2/);
});

test("the witness never moves backwards and survives in storage", () => {
  const map = new Map();
  const storage = { getItem: (k) => map.get(k) ?? null, setItem: (k, v) => map.set(k, v) };
  const store = new WitnessStore(storage);
  store.set("lab", "k", { seq: 5, hash: "a" });
  store.set("lab", "k", { seq: 3, hash: "b" });
  assert.deepEqual(new WitnessStore(storage).get("lab", "k"), { seq: 5, hash: "a" });
  assert.equal(judgeHead({ seq: 5, hash: "a" }, { seq: 6, hash: "c" }).ok, true);
  assert.equal(judgeHead({ seq: 5, hash: "a" }, { seq: 4, hash: "c" }).kind, "stale");
  assert.equal(judgeHead({ seq: 5, hash: "a" }, { seq: 5, hash: "c" }).kind, "fork");
});

test("the WireGuard fingerprint needs a 32-byte key", () => {
  assert.equal(wireguardFingerprint("not a key"), null);
  assert.match(wireguardFingerprint(vectors.binding.wg_public_key), /^[0-9a-f]{64}$/);
});

const SPIKE = new URL("../../door-check/target/debug/spike_door", import.meta.url).pathname;

test("against the real perspective routes: speak, verify, and refuse a forged answer", { skip: !existsSync(SPIKE) }, async (t) => {
  const child = spawn(SPIKE, [], { stdio: "ignore" });
  t.after(() => child.kill());
  const base = "http://127.0.0.1:8098/";
  for (let i = 0; i < 50; i += 1) {
    try {
      await fetch(`${base}api/perspective/head`);
      break;
    } catch {
      await new Promise((r) => setTimeout(r, 100));
    }
  }
  const witness = new WitnessStore();
  const client = new IdentityClient(base, { witness });
  const loaded = await client.load();
  assert.equal(loaded.ok, true, loaded.reason);
  const first = await client.speak("The lab desk is open.");
  assert.equal(first.ok, true, first.reason);
  const second = await client.speak("A second line.");
  assert.equal(second.ok, true, second.reason);
  assert.equal(second.seq, first.seq + 1);
  assert.equal((await client.accept(second.envelope, "A different line.")).ok, false);
  const head = await client.checkHead();
  assert.equal(head.ok, true, head.reason);
  assert.equal(head.head.seq, second.seq);
  const again = new IdentityClient(base, { witness });
  assert.equal((await again.load()).ok, true);
});

test("an events reply with no head or events is refused, not thrown", async () => {
  const door = fakeDoor(vectors.events);
  const client = new IdentityClient(BASE, { fetch: door.fetch, principal: "lab" });
  assert.equal((await client.load()).ok, true);
  for (const body of [{ head: null, events: [] }, { head: { principal: "lab" } }, null]) {
    client.fetch = async () => new Response(JSON.stringify(body), { status: 200 });
    const synced = await client.sync();
    assert.equal(synced.ok, false);
    assert.match(synced.reason, /without a head or events/);
  }
});
