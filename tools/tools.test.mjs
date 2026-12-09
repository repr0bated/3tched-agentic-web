// Step 7 and 12 helpers: pin a partner's perspective key, publish a site's own identity, write each page's CSP.
// Run: SPIKE_DOOR=... node --test tools/tools.test.mjs
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { rewrite } from "./pin-peer.mjs";
import { block } from "./publish-identity.mjs";
import { buildPolicy, inputsFor, withMeta } from "./csp.mjs";
import { checkClone, checkIdentity, checkSite } from "./uptime-check.mjs";
import { IdentityClient, WitnessStore } from "../verifier/identity.js";
import { peerIdentityRefusal } from "../sites/caller/runtime/runner.js";

const SPIKE = process.env.SPIKE_DOOR || new URL("../door-check/target/debug/spike_door", import.meta.url).pathname;
const URL_KEY = "https://lab.agents.3tched.com/lab_desk";

test("pin-peer rewrites only the partner's entry", () => {
  const text = `"link_identities": {\n  "${URL_KEY}": {"principal": "lab"},\n  "https://other.example/x": {"principal": "o"}\n}`;
  const out = rewrite(text, URL_KEY, { principal: "lab", perspective_key: "K" });
  assert.match(out, /"https:\/\/lab\.agents\.3tched\.com\/lab_desk": \{"principal":"lab","perspective_key":"K"\}/);
  assert.match(out, /"https:\/\/other\.example\/x": \{"principal": "o"\}/);
  assert.equal(rewrite(text, "https://missing.example/x", { principal: "m" }), null);
});

test("a pin and a published block from the same door agree", { skip: !existsSync(SPIKE) }, async (t) => {
  const child = spawn(SPIKE, [], { stdio: "ignore", env: { ...process.env, SPIKE_ADDR: "127.0.0.1:8171", SPIKE_PRINCIPAL: "lab" } });
  t.after(() => child.kill());
  const base = "http://127.0.0.1:8171/";
  let loaded;
  for (let i = 0; i < 100 && !loaded?.ok; i += 1) {
    try {
      loaded = await new IdentityClient(base, { principal: "lab", witness: new WitnessStore() }).load();
    } catch {}
    if (!loaded?.ok) await new Promise((r) => setTimeout(r, 100));
  }
  assert.equal(loaded.ok, true, loaded?.reason);
  const manifest = { networks: [{ name: "lab_desk", "x-3tched-identity": block(loaded) }] };
  const pin = { principal: "lab", perspective_key: loaded.binding.perspective_key };
  assert.equal(peerIdentityRefusal(pin, manifest, "lab_desk"), null);
  assert.match(peerIdentityRefusal({ ...pin, perspective_key: "OTHER" }, manifest, "lab_desk"), /does not speak as lab/);
});

test("each page's Content-Security-Policy is the one its config gives", async () => {
  for (const dir of ["sites/lab", "sites/caller", "desktop"]) {
    const policy = buildPolicy(await inputsFor(new URL(`../${dir}`, import.meta.url).pathname));
    const html = await readFile(new URL(`../${dir}/index.html`, import.meta.url), "utf8");
    assert.ok(html.includes(`content="${policy}"`), `${dir}/index.html is out of date: run node tools/csp.mjs ${dir} --write`);
    assert.equal(withMeta(html, policy), html, `${dir}: writing twice changes nothing`);
  }
});

test("a partner is allowed to be called and framed, and nothing runs inline", () => {
  const policy = buildPolicy({ routers: ["https://router.example/v1"], peers: ["https://partner.example/net"] });
  assert.match(policy, /connect-src 'self'[^;]* https:\/\/partner\.example/);
  assert.match(policy, /frame-src 'self' https:\/\/partner\.example;/);
  assert.match(policy, /connect-src[^;]* https:\/\/router\.example/);
  assert.match(policy, /script-src 'self';/);
  assert.doesNotMatch(policy, /unsafe-eval/);
  assert.match(policy, /trusted-types agentify-website/);
});

/** Serve a site folder from disk the way RUN-STEP-7 says the host must, or with headers missing. */
function siteFetcher(dir, { headers = true } = {}) {
  return async (url) => {
    const path = new URL(url).pathname.replace(/^\//, "");
    try {
      const body = await readFile(new URL(`../${dir}/${path}`, import.meta.url), "utf8");
      const h = new Headers();
      if (headers && /(agent-manifest|links|agent-mcp|\.network)\.json$/.test(path)) h.set("access-control-allow-origin", "*");
      if (headers && path === "runtime/sandbox-worker.js") h.set("content-security-policy", "default-src 'none'; script-src blob:; connect-src 'none'; worker-src 'none'");
      if (!headers && path.startsWith("bridge/")) h.set("x-frame-options", "DENY");
      return new Response(body, { status: 200, headers: h });
    } catch {
      return new Response("not found", { status: 404 });
    }
  };
}

test("the uptime check passes a site served with the right headers and names what is wrong otherwise", async () => {
  const good = await checkSite("https://lab.example/", siteFetcher("sites/lab"));
  assert.deepEqual(good.filter((r) => !r.ok), [], JSON.stringify(good));
  assert.ok(good.some((r) => r.what === "lab_desk network" && /2 agents/.test(r.detail)));
  const bad = await checkSite("https://lab.example/", siteFetcher("sites/lab", { headers: false }));
  const failed = bad.filter((r) => !r.ok).map((r) => r.what);
  assert.ok(failed.includes("agent-manifest.json"));
  assert.ok(failed.includes("coded-tool worker policy"));
  assert.ok(failed.includes("action bridge"));
});

test("the uptime check verifies an identity and refuses an older copy of it", { skip: !existsSync(SPIKE) }, async (t) => {
  const child = spawn(SPIKE, [], { stdio: "ignore", env: { ...process.env, SPIKE_ADDR: "127.0.0.1:8172", SPIKE_PRINCIPAL: "lab" } });
  t.after(() => child.kill());
  const door = "http://127.0.0.1:8172/";
  const witness = new WitnessStore();
  let first;
  for (let i = 0; i < 100 && !first?.ok; i += 1) {
    try {
      first = await checkIdentity({ base: door, principal: "lab" }, new WitnessStore());
    } catch {}
    if (!first?.ok) await new Promise((r) => setTimeout(r, 100));
  }
  assert.equal(first.ok, true, first.detail);
  const described = await (await fetch(new URL("api/perspective", door))).json();
  const upto = described.events[described.events.length - 1].event_id;
  await fetch(new URL("api/perspective/speak", door), { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ text: "uptime probe", network: "lab_desk" }) });
  const now = await checkIdentity({ base: door, principal: "lab" }, witness);
  assert.equal(now.ok, true, now.detail);
  // The clone serves the door's events only up to where they were before the probe.
  const cloneFetch = async (url, init) => {
    const target = new URL(new URL(url).pathname + new URL(url).search, door);
    const reply = await (await fetch(target, init)).json();
    const events = reply.events.filter((e) => e.event_id <= upto);
    const last = events[events.length - 1];
    const head = reply.head ? { ...reply.head, seq: last.event_id, hash: last.event_hash } : undefined;
    return new Response(JSON.stringify({ ...reply, events, ...(head ? { head } : {}) }), { status: 200 });
  };
  const clone = await checkClone({ base: "http://clone.test/", principal: "lab" }, witness, cloneFetch);
  assert.equal(clone.ok, true, clone.detail);
  assert.match(clone.detail, /refused/);
});
