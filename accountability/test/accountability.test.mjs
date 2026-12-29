// Dual-chain proof and compliant CMS generator.
import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { spawn } from "node:child_process";
import { verifyDualChain, verifyDualChainLive, buildRecord, verifyBundle, selector } from "../../verifier/dual-chain.js";
import { generateCms, listTemplates } from "../../cms/generator.js";

const proof = JSON.parse(await readFile(new URL("../../dual-chain/proof.json", import.meta.url), "utf8"));
const catalog = JSON.parse(await readFile(new URL("../../cms/templates.json", import.meta.url), "utf8"));
const clone = (v) => structuredClone(v);

test("selectors match the contracts", () => {
  assert.equal(selector("getRecord(uint256)"), "03e9e609");
  assert.equal(selector("recordIdOf(bytes32)"), "929fee6a");
  assert.equal(selector("getHire(uint256)"), "c87cacbc");
  assert.equal(selector("isAnchored(bytes32)"), "4f0b5801");
});

test("the demo receipt verifies offline, every check", async () => {
  const r = await verifyDualChain(proof);
  const failed = r.checks.filter((c) => !c.ok);
  assert.deepEqual(failed, []);
  assert.equal(r.ok, true);
  assert.ok(r.checks.length >= 17);
});

test("a changed private chain event is refused", async () => {
  const p = clone(proof);
  p.private.chains[0].events[3].canonical = p.private.chains[0].events[3].canonical.replace("lab", "lax");
  const r = await verifyDualChain(p);
  assert.equal(r.ok, false);
});

test("a public anchor that differs from the private head is refused", async () => {
  const p = clone(proof);
  p.public.anchor.head = `0x${"11".repeat(32)}`;
  const r = await verifyDualChain(p);
  assert.equal(r.ok, false);
  assert.ok(r.checks.some((c) => c.name === "Private head equals public anchor" && !c.ok));
});

test("changed hire terms are refused", async () => {
  const p = clone(proof);
  p.public.hire.terms.task = "Something else";
  const r = await verifyDualChain(p);
  assert.ok(r.checks.some((c) => c.name === "HireContract terms" && !c.ok));
});

test("a changed public record field is refused", async () => {
  const p = clone(proof);
  p.public.record.bundle.fields.find((f) => f.class === "public").value = "Another business";
  const r = await verifyDualChain(p);
  assert.equal(r.ok, false);
});

test("a signed statement from another key or event is refused", async () => {
  const p = clone(proof);
  p.private.statements[1].text += " ";
  const r = await verifyDualChain(p);
  assert.ok(r.checks.some((c) => c.name.startsWith("signed quote") && !c.ok));
});

test("record tree hides private values and counts secrets", () => {
  const salt = (n) => `0x${n.repeat(64).slice(0, 64)}`;
  const b = buildRecord([
    { path: "a", class: "public", value: "shown", salt: salt("1") },
    { path: "b", class: "private", value: "hidden", salt: salt("2") },
    { path: "c", class: "secret", value: "ip", salt: salt("3") },
    { path: "d", class: "public", value: 4, salt: salt("4") },
  ]);
  assert.deepEqual(verifyBundle(b), []);
  assert.equal(b.withheld, 1);
  assert.ok(!JSON.stringify(b).includes("hidden"));
  assert.ok(!b.fields.some((f) => f.path === "c"));
});

test("eight Drive templates generate deterministic CMS definitions", async () => {
  const list = listTemplates(catalog);
  assert.equal(list.length, 8);
  for (const t of list) {
    const a = await generateCms(catalog, t.id);
    const b = await generateCms(catalog, t.id);
    assert.equal(a.ok, true, t.id);
    assert.equal(a.definition_sha256, b.definition_sha256);
    assert.match(a.definition_sha256, /^[0-9a-f]{64}$/);
    assert.equal(a.definition.source_sha256, catalog.templates.find((x) => x.id === t.id).source.archive_sha256);
    assert.ok(a.definition.content_types[0].fields.length >= 10, t.id);
    assert.ok(a.definition.control_references.length > 0, t.id);
    assert.ok(a.cozo.schema.some((l) => l.includes("cms_field")));
    assert.equal(a.ui.views.length, 4);
  }
  const missing = await generateCms(catalog, "nope");
  assert.equal(missing.ok, false);
});

test("the record commits to the generated solar CMS definition", async () => {
  const g = await generateCms(catalog, "solar-photovoltaic-module-inspection");
  const f = proof.public.record.bundle.fields.find((x) => x.path === "cms.definition_sha256");
  assert.equal(f.value, g.definition_sha256);
});

test("live read-only RPC check against a local anvil holding the same state", { timeout: 120000 }, async (t) => {
  const bin = `${process.env.HOME}/.foundry/bin`;
  const port = 8561;
  const anvil = spawn(`${bin}/anvil`, ["--host", "127.0.0.1", "--port", String(port), "--chain-id", "31337", "--timestamp", "1798500000"], { stdio: "ignore" });
  try {
    const rpc = `http://127.0.0.1:${port}`;
    for (let i = 0; i < 60; i++) {
      try { await fetch(rpc, { method: "POST", body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "eth_chainId", params: [] }) }); break; } catch { await new Promise((r) => setTimeout(r, 250)); }
    }
    // Rebuild the same deployment deterministically: same deployer nonce order, same timestamp.
    const { execFileSync } = await import("node:child_process");
    const web3 = new URL("../../web3/", import.meta.url).pathname;
    const env = { ...process.env, PATH: `${bin}:${process.env.PATH}` };
    const key = "0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80";
    const dep = (name, args = []) => execFileSync(`${bin}/forge`, ["create", `src/${name}.sol:${name}`, "--rpc-url", rpc, "--private-key", key, "--broadcast", ...(args.length ? ["--constructor-args", ...args] : [])], { cwd: web3, env, encoding: "utf8" }).match(/Deployed to: (0x[0-9a-fA-F]{40})/)[1];
    const anchor = dep("EtchedAnchor");
    const hire = dep("HireContract", [anchor]);
    const record = dep("EtchedRecord");
    assert.equal(anchor.toLowerCase(), proof.public.contracts.anchor.toLowerCase());
    const send = (k, to, sig, ...args) => execFileSync(`${bin}/cast`, ["send", to, sig, ...args, "--rpc-url", rpc, "--private-key", k, "--json"], { env, encoding: "utf8" });
    const provider = "0x5de4111afa1a4b94908f83103eb1f1706367c2e68ca870fc3fb9a804cdab365a";
    const client = "0x59c6995e998f97a5a0044966f0945389dc9e86dae88c7a8412f4603b6b78690d";
    const providerAddr = "0x3C44CdDdB6a900fa2b585dd299e03d12FA4293BC";
    send(provider, anchor, "anchor(bytes32)", proof.public.anchor.head);
    send(client, hire, "createHire(address,bytes32,uint64)", providerAddr, proof.public.hire.terms_hash, "604800");
    send(provider, hire, "accept(uint256)", "1");
    send(provider, hire, "deliver(uint256,bytes32)", "1", proof.public.anchor.head);
    send(client, hire, "confirm(uint256)", "1");
    send(provider, hire, "confirm(uint256)", "1");
    const bundleHex = `0x${Buffer.from(proof.public.record.bundle_text, "utf8").toString("hex")}`;
    send(provider, record, "publish(bytes32,bytes)", proof.public.record.bundle.root, bundleHex);
    const live = await verifyDualChainLive(proof, rpc);
    assert.equal(live.live_error, undefined);
    assert.deepEqual(live.checks.filter((c) => !c.ok), []);
    assert.match(live.source, /live RPC/);
  } finally {
    anvil.kill();
  }
});

test("an unreachable live RPC falls back to the offline receipt", async () => {
  const r = await verifyDualChainLive(proof, "http://127.0.0.1:1");
  assert.equal(r.ok, true);
  assert.ok(r.live_error);
});
