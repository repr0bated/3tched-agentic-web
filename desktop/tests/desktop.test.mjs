// The desktop's logic against the real perspective routes (door-check's spike door) and
// the real runtime. Every attack bench case must refuse. Skipped when the spike door has
// not been built; set SPIKE_DOOR to its path.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { readFile } from "node:fs/promises";
import http from "node:http";
import test from "node:test";
import { AttackBench, ChainWatch, identityCard, loadIdentities } from "../desktop-core.js";
import { WitnessStore } from "../lib/identity.js";

const SPIKE = process.env.SPIKE_DOOR || new URL("../../door-check/target/debug/spike_door", import.meta.url).pathname;
const BASE = "http://127.0.0.1:8098/";
const SITE = new URL("../../sites/caller/", import.meta.url);

/** A small EventSource for Node: reads the SSE stream with fetch. */
class NodeEventSource {
  constructor(url) {
    this.listeners = new Map();
    this.controller = new AbortController();
    this.read(url).catch(() => {});
  }

  addEventListener(name, fn) {
    this.listeners.set(name, [...(this.listeners.get(name) || []), fn]);
  }

  close() {
    this.controller.abort();
  }

  async read(url) {
    const response = await fetch(url, { signal: this.controller.signal });
    const decoder = new TextDecoder();
    let buffer = "";
    for await (const chunk of response.body) {
      buffer += decoder.decode(chunk, { stream: true });
      let end;
      while ((end = buffer.indexOf("\n\n")) >= 0) {
        const block = buffer.slice(0, end);
        buffer = buffer.slice(end + 2);
        let name = "message";
        const data = [];
        for (const line of block.split("\n")) {
          if (line.startsWith("event:")) name = line.slice(6).trim();
          if (line.startsWith("data:")) data.push(line.slice(5).trimStart());
        }
        for (const fn of this.listeners.get(name) || []) fn({ data: data.join("\n") });
      }
    }
  }
}

/** Serves the identity's first `upto` events only: a real older copy of its chain. */
async function olderCopy(upto) {
  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url, BASE);
    const described = await (await fetch(new URL("api/perspective", BASE))).json();
    const events = described.events.filter((e) => e.event_id <= upto);
    const last = events[events.length - 1];
    if (!last) {
      res.writeHead(500).end(JSON.stringify({ error: `no events up to ${upto}` }));
      return;
    }
    let body;
    if (url.pathname === "/api/perspective") {
      body = { ...described, events };
    } else if (url.pathname === "/api/perspective/events") {
      const after = Number(url.searchParams.get("after"));
      body = {
        head: { principal: described.principal, perspective_key: described.binding.perspective_key, seq: last.event_id, hash: last.event_hash },
        events: events.filter((e) => e.event_id > after),
      };
    } else {
      res.writeHead(404).end();
      return;
    }
    res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify(body));
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  return { server, base: `http://127.0.0.1:${server.address().port}/` };
}

async function waitFor(check, what) {
  for (let i = 0; i < 100; i += 1) {
    if (check()) return;
    await new Promise((r) => setTimeout(r, 50));
  }
  throw new Error(`timed out waiting for ${what}`);
}

test("the desktop verifies, follows the chain and every attack is refused", { skip: !existsSync(SPIKE) }, async (t) => {
  const child = spawn(SPIKE, [], { stdio: "ignore" });
  t.after(() => child.kill());
  for (let i = 0; i < 50; i += 1) {
    try {
      await fetch(new URL("api/perspective/head", BASE));
      break;
    } catch {
      await new Promise((r) => setTimeout(r, 100));
    }
  }
  const witness = new WitnessStore();
  const [lab] = await loadIdentities([{ id: "lab", label: "Northgate Calibration Lab", base: BASE, principal: "lab" }], { witness });
  const card = identityCard(lab);
  assert.equal(card.ok, true, card.reason);
  assert.equal(card.rows[1][1], "lab");

  // Two spoken lines arrive on the stream, each link checked.
  const rows = [];
  const watch = new ChainWatch(lab.client, (row) => rows.push(row), { EventSource: NodeEventSource }).start();
  t.after(() => watch.stop());
  await new Promise((r) => setTimeout(r, 200));
  const first = await lab.client.speak("First line for the chain panel.");
  const second = await lab.client.speak("Second line for the chain panel.");
  assert.equal(first.ok && second.ok, true);
  await waitFor(() => rows.filter((r) => r.ok).length >= 2, "two chain rows");
  assert.deepEqual(rows.slice(-2).map((r) => [r.seq, r.op, r.ok]), [[first.seq, "speak", true], [second.seq, "speak", true]]);

  const runtime = await import(new URL("runtime/index.js", SITE));
  const runner = await import(new URL("runtime/runner.js", SITE));
  const bench = new AttackBench({ witness, runtime, runner });

  const clone = await olderCopy(first.seq - 1);
  t.after(() => clone.server.close());
  const stale = await bench.staleClone({ base: clone.base, principal: "lab" });
  assert.equal(stale.refused, true, stale.reason);
  assert.match(stale.reason, /Stale copy/);

  const tampered = await bench.tamperedByte(lab.client, second);
  assert.equal(tampered.refused, true, tampered.reason);

  const manifest = JSON.parse(await readFile(new URL("agent-manifest.json", SITE), "utf8"));
  const unlisted = await bench.unlistedOrigin(manifest, "https://lab.example");
  assert.equal(unlisted.refused, true, unlisted.reason);

  const cycle = await bench.compositionCycle(manifest, "https://caller.example", "https://lab.agents.3tched.com/lab_desk");
  assert.equal(cycle.refused, true, cycle.reason);
  assert.match(cycle.reason, /cycle/);

  const budget = bench.overBudget();
  assert.equal(budget.refused, true, budget.reason);

  const config = JSON.parse(await readFile(new URL("caller_desk.network.json", SITE), "utf8"));
  const invalid = bench.invalidNetwork(config, "caller_desk");
  assert.equal(invalid.refused, true, invalid.reason);
});

test("the desktop's verifier copies match the repository's", async () => {
  for (const name of ["identity.js", "verify.js", "ed25519.js", "keccak.js", "transcript.js"]) {
    const here = await readFile(new URL(`../lib/${name}`, import.meta.url), "utf8");
    const root = await readFile(new URL(`../../verifier/${name}`, import.meta.url), "utf8");
    assert.equal(here, root, `${name} differs from verifier/${name}`);
  }
});
