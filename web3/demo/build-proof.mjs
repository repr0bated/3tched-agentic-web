#!/usr/bin/env node
// Builds the demo dual-chain receipt: starts a local anvil, deploys EtchedAnchor, HireContract
// and EtchedRecord, anchors the lab test chain's head, runs one hire to Completed, publishes a
// record, and writes the raw read results and logs to dual-chain/proof.json for offline checks.
// Uses only anvil's public default dev accounts. Sends nothing to any public chain.
//
//   node web3/demo/build-proof.mjs [out.json]
import { spawn, execFileSync } from "node:child_process";
import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { keccak256 } from "../../verifier/keccak.js";
import { buildRecord } from "../../verifier/dual-chain.js";
import { canonicalJson } from "../../verifier/statements.js";

const here = dirname(fileURLToPath(import.meta.url));
const web3 = resolve(here, "..");
const repo = resolve(web3, "..");
const out = resolve(process.argv[2] || join(repo, "dual-chain", "proof.json"));
const foundry = join(process.env.HOME, ".foundry", "bin");
const env = { ...process.env, PATH: `${foundry}:${process.env.PATH}` };
const port = Number(process.env.PROOF_PORT || 8557);
const rpc = `http://127.0.0.1:${port}`;
// anvil default accounts 0 (deployer), 1 (client), 2 (provider): public test keys.
const deployer = "0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80";
const clientKey = "0x59c6995e998f97a5a0044966f0945389dc9e86dae88c7a8412f4603b6b78690d";
const providerKey = "0x5de4111afa1a4b94908f83103eb1f1706367c2e68ca870fc3fb9a804cdab365a";
const clientAddr = "0x70997970C51812dc3A010C7d01b50e0d17dc79C8";
const providerAddr = "0x3C44CdDdB6a900fa2b585dd299e03d12FA4293BC";

const cast = (...args) => execFileSync("cast", args, { env, encoding: "utf8" }).trim();
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function jsonRpc(method, params) {
  const r = await fetch(rpc, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }) });
  const b = await r.json();
  if (b.error) throw new Error(b.error.message);
  return b.result;
}

const vectors = JSON.parse(readFileSync(join(repo, "vectors.json"), "utf8"));
const head = vectors.events[vectors.events.length - 1].event_hash;
const headSeq = vectors.events[vectors.events.length - 1].event_id;

// The salted terms of the demo hire: what was agreed, as hashes and plain terms, no personal data.
const terms = {
  version: "subsidiary.terms/1",
  task: "Calibrate 3 torque wrenches and deliver the calibration records.",
  client: "caller",
  provider: "lab",
  quote: "Quote: torque wrench calibration, 3 working days, 85.00 USD.",
  warranty_seconds: 604800,
  salt: "336174636865642d6167656e7469632d7765622d64656d6f2d686972652d3031",
};

// Demo salts are fixed so the receipt is reproducible. A real record draws random salts.
const salt = (label) => keccak256(`3tched-agentic-web demo salt: ${label}`);
const recordFields = [
  { path: "business", class: "public", value: "Solar photovoltaic module inspection", salt: salt("business") },
  { path: "cms.definition_sha256", class: "public", value: null, salt: salt("definition") },
  { path: "delivery.chain_head", class: "public", value: head, salt: salt("head") },
  { path: "client.contact", class: "private", value: "kept by the client, shown only as a salted hash", salt: salt("contact") },
  { path: "provider.method_inputs", class: "secret", value: "intellectual property, never published", salt: salt("ip") },
];

const anvil = spawn("anvil", ["--host", "127.0.0.1", "--port", String(port), "--chain-id", "31337", "--timestamp", "1798500000"], { env, stdio: "ignore" });
try {
  for (let i = 0; i < 60; i++) {
    try { await jsonRpc("eth_chainId", []); break; } catch { await sleep(250); }
  }
  execFileSync("forge", ["build"], { cwd: web3, env, stdio: "ignore" });
  const deploy = (name, args = []) => {
    const o = execFileSync("forge", ["create", `src/${name}.sol:${name}`, "--rpc-url", rpc, "--private-key", deployer, "--broadcast", ...(args.length ? ["--constructor-args", ...args] : [])], { cwd: web3, env, encoding: "utf8" });
    return o.match(/Deployed to: (0x[0-9a-fA-F]{40})/)[1];
  };
  const anchor = deploy("EtchedAnchor");
  const hire = deploy("HireContract", [anchor]);
  const record = deploy("EtchedRecord");

  cast("send", anchor, "anchor(bytes32)", `0x${head}`, "--rpc-url", rpc, "--private-key", providerKey);
  const termsHash = keccak256(canonicalJson(terms));
  cast("send", hire, "createHire(address,bytes32,uint64)", providerAddr, termsHash, "604800", "--rpc-url", rpc, "--private-key", clientKey);
  cast("send", hire, "accept(uint256)", "1", "--rpc-url", rpc, "--private-key", providerKey);
  cast("send", hire, "deliver(uint256,bytes32)", "1", `0x${head}`, "--rpc-url", rpc, "--private-key", providerKey);
  cast("send", hire, "confirm(uint256)", "1", "--rpc-url", rpc, "--private-key", clientKey);
  cast("send", hire, "confirm(uint256)", "1", "--rpc-url", rpc, "--private-key", providerKey);

  // The CMS definition hash comes from the generated catalog when it exists.
  const { generateCms } = await import("../../cms/generator.js");
  const catalog = JSON.parse(readFileSync(join(repo, "cms", "templates.json"), "utf8"));
  const generated = await generateCms(catalog, "solar-photovoltaic-module-inspection");
  const definitionSha = generated.definition_sha256;
  recordFields[1].value = definitionSha;
  const bundle = buildRecord(recordFields);
  const bundleText = canonicalJson(bundle);
  const bundleHex = `0x${Buffer.from(bundleText, "utf8").toString("hex")}`;
  const publishTx = JSON.parse(cast("send", record, "publish(bytes32,bytes)", bundle.root, bundleHex, "--rpc-url", rpc, "--private-key", providerKey, "--json"));

  const call = (to, sig, args = []) => {
    const data = execFileSync("cast", ["calldata", sig, ...args], { env, encoding: "utf8" }).trim();
    return jsonRpc("eth_call", [{ to, data }, "latest"]);
  };
  const reads = {
    isAnchored: await call(anchor, "isAnchored(bytes32)", [`0x${head}`]),
    anchorOf: await call(anchor, "anchorOf(bytes32)", [`0x${head}`]),
    getHire: await call(hire, "getHire(uint256)", ["1"]),
    hireAnchor: await call(hire, "anchor()"),
    getRecord: await call(record, "getRecord(uint256)", ["1"]),
    recordIdOf: await call(record, "recordIdOf(bytes32)", [bundle.root]),
  };
  const receipt = await jsonRpc("eth_getTransactionReceipt", [publishTx.transactionHash]);
  const published = receipt.logs.find((l) => l.address.toLowerCase() === record.toLowerCase());
  const block = await jsonRpc("eth_getBlockByNumber", [receipt.blockNumber, false]);

  const speeches = vectors.speeches;
  const proof = {
    v: "3tched-dual-chain/1",
    note: "Demo receipt. Private side: the lab test chain from vectors.json (fixed test seed, never a real identity). Public side: EtchedAnchor, HireContract and EtchedRecord deployed on a local anvil (chain 31337) with anvil's public dev accounts. The raw read results let any browser check both sides offline.",
    private: {
      chains: [{ principal: "lab", binding: vectors.binding, events: vectors.events.map((e) => ({ event_id: e.event_id, event_hash: e.event_hash, canonical: e.canonical })) }],
      statements: speeches.filter((s) => s.envelope.seq === 2 || s.envelope.seq === 3).map((s) => ({ kind: s.envelope.seq === 3 ? "quote" : "answer", principal: "lab", text: s.text, envelope: s.envelope })),
    },
    link: { principal: "lab", head_seq: headSeq, work_seq: 3 },
    public: {
      chain_id: 31337,
      network: "local anvil (demo)",
      contracts: { anchor, hire, record },
      anchor: { head: `0x${head}` },
      hire: { id: 1, terms, terms_hash: termsHash, client: clientAddr, provider: providerAddr },
      record: { id: 1, bundle, bundle_text: bundleText, publish_tx: publishTx.transactionHash, block_number: Number(BigInt(receipt.blockNumber)), block_hash: block.hash },
      reads,
      logs: { published },
    },
  };
  mkdirSync(dirname(out), { recursive: true });
  writeFileSync(out, `${JSON.stringify(proof, null, 2)}\n`);
  console.log(`wrote ${out}`);
  console.log(JSON.stringify({ anchor, hire, record, head, termsHash, root: bundle.root }, null, 2));
} finally {
  anvil.kill();
}
