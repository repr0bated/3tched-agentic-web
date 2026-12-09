// The desktop's spec section 6 panel: each check passes only on evidence the page saw.
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { SPEC_CHECKS, SpecChecks } from "../desktop-core.js";

const SITE = new URL("../../sites/caller/", import.meta.url);
const manifest = JSON.parse(await readFile(new URL("agent-manifest.json", SITE), "utf8"));
const network = JSON.parse(await readFile(new URL("caller_desk.network.json", SITE), "utf8"));
const state = (checks, id) => checks.rows().find((r) => r.id === id);

test("every section 6 check starts waiting, with what would show it", () => {
  const rows = new SpecChecks().rows();
  assert.equal(rows.length, SPEC_CHECKS.length);
  for (const row of rows) {
    assert.equal(row.state, "waiting");
    assert.ok(row.evidence.length > 0);
  }
});

test("the caller's network has two agents, and only HTTPS passes publishing", () => {
  const checks = new SpecChecks();
  checks.published("http://localhost:8080/", manifest, network);
  assert.equal(state(checks, "publish").state, "waiting");
  checks.published("https://caller.agents.3tched.com/", manifest, network);
  assert.equal(state(checks, "publish").state, "pass");
  assert.match(state(checks, "publish").evidence, /caller_desk: 2 agents/);
  const single = new SpecChecks();
  single.published("https://x.example/", manifest, { ...network, tools: network.tools.slice(0, 1) });
  assert.equal(state(single, "publish").state, "fail");
});

test("the run check needs a turn on the site's router and one on a visitor key", () => {
  let key = false;
  const checks = new SpecChecks({ visitorKey: () => key });
  checks.published("https://caller.agents.3tched.com/", manifest, network);
  checks.trace({ phase: "end", status: "ok", kind: "run" });
  assert.equal(state(checks, "run").state, "waiting");
  key = true;
  checks.trace({ phase: "end", status: "ok", kind: "run" });
  assert.equal(state(checks, "run").state, "pass");
  checks.trace({ phase: "end", status: "error", kind: "run" });
  assert.equal(state(checks, "run").state, "pass");
});

test("a partner call shows the peer, private-context and key checks from the trace", () => {
  let key = false;
  const checks = new SpecChecks({ visitorKey: () => key });
  checks.peerManifest("lab.agents.3tched.com", { llm_router: { base_url: "https://api.otari.ai/api/v1" } });
  const call = {
    phase: "end", status: "ok", kind: "remote_call", peerOrigin: "lab.agents.3tched.com", network: "lab_desk",
    fetchedUrls: ["https://lab.agents.3tched.com/agent-manifest.json", "https://lab.agents.3tched.com/lab_desk.network.json"],
    requestPayload: { sly_data: {} },
  };
  checks.trace(call);
  assert.equal(state(checks, "peer").state, "pass");
  assert.equal(state(checks, "private").state, "pass");
  assert.match(state(checks, "private").evidence, /No private fields/);
  assert.equal(state(checks, "key").state, "waiting");
  key = true;
  checks.trace({ ...call, requestPayload: { sly_data: { order_ref: "<redacted>" } } });
  assert.equal(state(checks, "key").state, "pass");
  assert.match(state(checks, "key").evidence, /not the api\.otari\.ai/);
  assert.match(state(checks, "private").evidence, /Only the allowed fields reached lab\.agents\.3tched\.com: order_ref/);
});

test("the stops check passes only when all four bench cases refused", () => {
  const checks = new SpecChecks();
  checks.bench({ case: "invalid network", refused: true, reason: "a" });
  checks.bench({ case: "stale clone", refused: true, reason: "not a section 6 case" });
  assert.equal(state(checks, "stops").state, "waiting");
  checks.bench({ case: "composition cycle", refused: true, reason: "b" });
  checks.bench({ case: "over budget", refused: true, reason: "c" });
  checks.bench({ case: "unlisted origin", refused: true, reason: "d" });
  assert.equal(state(checks, "stops").state, "pass");
  const broken = new SpecChecks();
  broken.bench({ case: "over budget", refused: false, reason: "A third call was allowed." });
  assert.equal(state(broken, "stops").state, "fail");
});
