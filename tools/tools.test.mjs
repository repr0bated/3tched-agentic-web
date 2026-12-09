// Step 7 helpers: pin a partner's perspective key, publish a site's own identity.
// Run: SPIKE_DOOR=... node --test tools/tools.test.mjs
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import test from "node:test";
import { rewrite } from "./pin-peer.mjs";
import { block } from "./publish-identity.mjs";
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
