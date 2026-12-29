// Dual-chain proof: compares 3tched's private receipt chain with the public commitments in
// EtchedAnchor, HireContract and EtchedRecord (web3/src). Read-only and dependency-free.
//
// Private side: the container's Keccak-256 chain, re-verified here link by link from genesis,
// with each signed hire statement (quote, acceptance, booking) tied to the event that recorded it.
// Public side: bytes32 commitments only. The proof carries the raw return data of the public
// read calls (eth_call) and the raw logs, so the same checks run offline from the receipt, and
// again against a live JSON-RPC endpoint when one is configured. Nothing here signs, sends a
// transaction, asks for a wallet or spends gas.
//
// Encodings match the contracts and kiroween ui/src/lib/web3:
//   termsHash = keccak256(canonical JSON of the salted terms document)
//   leaf = keccak256(0x00 || keccak256(path) || salt || keccak256(canonical JSON value))
//   node = keccak256(0x01 || min(a, b) || max(a, b))
import { keccak256 } from "./keccak.js";
import { verifyChain, verifyRecorded, verifyEnvelope, GENESIS_HASH, keccakHex } from "./verify.js";
import { canonicalJson } from "./statements.js";

export const PROOF_VERSION = "3tched-dual-chain/1";
export const BUNDLE_VERSION = "subsidiary.record/1";

export const SELECTORS = {
  "isAnchored(bytes32)": "4f0b5801",
  "anchorOf(bytes32)": "cf4ff901",
  "anchor()": "d3fb73b4",
  "getHire(uint256)": "c87cacbc",
  "getRecord(uint256)": null,
  "recordIdOf(bytes32)": null,
};

export const HIRE_STATUS = ["None", "Created", "Accepted", "Cancelled", "Delivered", "Completed"];

const HEX32 = /^0x[0-9a-f]{64}$/;
const utf8 = new TextEncoder();

function hexToBytes(hex) {
  const h = hex.startsWith("0x") ? hex.slice(2) : hex;
  if (!/^([0-9a-fA-F]{2})*$/.test(h)) throw new Error(`not hex bytes: ${hex}`);
  const out = new Uint8Array(h.length / 2);
  for (let i = 0; i < out.length; i++) out[i] = parseInt(h.slice(2 * i, 2 * i + 2), 16);
  return out;
}

function bytesToHex(bytes) {
  let s = "0x";
  for (const b of bytes) s += b.toString(16).padStart(2, "0");
  return s;
}

function concat(...parts) {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let off = 0;
  for (const p of parts) {
    out.set(p, off);
    off += p.length;
  }
  return out;
}

/** A 32-byte hash as lowercase 0x bytes32. */
export function toBytes32(hash) {
  const h = String(hash).toLowerCase().replace(/^0x/, "");
  if (!/^[0-9a-f]{1,64}$/.test(h)) throw new Error(`not a hash: ${hash}`);
  return `0x${h.padStart(64, "0")}`;
}

/** The 4-byte selector of a function signature. */
export function selector(signature) {
  return keccak256(signature).slice(2, 10);
}

function uintWord(n) {
  return BigInt(n).toString(16).padStart(64, "0");
}

/** Call data for a read with bytes32 or uint256 arguments. */
export function callData(signature, args = []) {
  return `0x${selector(signature)}${args.map((a) => (typeof a === "string" ? toBytes32(a).slice(2) : uintWord(a))).join("")}`;
}

function words(result, n) {
  if (typeof result !== "string" || !/^0x[0-9a-fA-F]*$/.test(result) || result.length < 2 + 64 * n) {
    throw new Error("short or invalid call result");
  }
  return Array.from({ length: n }, (_, i) => result.slice(2 + 64 * i, 2 + 64 * (i + 1)).toLowerCase());
}

const word32 = (w) => `0x${w}`;
const wordAddress = (w) => `0x${w.slice(24)}`;
const wordUint = (w) => BigInt(`0x${w}`);

// ---- EtchedRecord tree -------------------------------------------------------------------

export function leafHash(path, salt, valueHash) {
  return keccak256(concat(new Uint8Array([0x00]), hexToBytes(keccak256(path)), hexToBytes(salt), hexToBytes(valueHash)));
}

export function nodeHash(a, b) {
  const [lo, hi] = a < b ? [a, b] : [b, a];
  return keccak256(concat(new Uint8Array([0x01]), hexToBytes(lo), hexToBytes(hi)));
}

export function foldProof(leaf, proof) {
  return proof.reduce((h, sibling) => nodeHash(h, sibling), leaf);
}

/**
 * Check a published bundle on its own: every public or redacted field proves into its root.
 * Secret fields are counted in `withheld` and appear nowhere else.
 */
export function verifyBundle(bundle) {
  const problems = [];
  if (bundle?.version !== BUNDLE_VERSION) return [`unknown bundle version ${String(bundle?.version)}`];
  if (!HEX32.test(bundle.root)) problems.push("root is not 32 bytes of lowercase hex");
  if (!Number.isSafeInteger(bundle.withheld) || bundle.withheld < 0) problems.push("withheld is not a count");
  const seen = new Set();
  for (const f of bundle.fields ?? []) {
    if (seen.has(f.path)) problems.push(`field ${f.path} appears twice`);
    seen.add(f.path);
    try {
      let leaf = null;
      if (f.class === "public") leaf = leafHash(f.path, f.salt, keccak256(canonicalJson(f.value)));
      else if (f.class === "redacted") leaf = f.leaf;
      if (leaf === null) problems.push(`field ${f.path} has unknown class`);
      else if (foldProof(leaf, f.proof) !== bundle.root) problems.push(`field ${f.path} does not prove into the root`);
    } catch (e) {
      problems.push(`field ${f.path}: ${e.message}`);
    }
  }
  return problems;
}

/**
 * Build a salted Merkle tree the way the record builder does, for tests and demo receipts.
 * fields: [{path, class: 'public'|'private'|'secret', value, salt}]. Leaves are ordered by path.
 */
export function buildRecord(fields) {
  const sorted = [...fields].sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
  const leaves = sorted.map((f) => leafHash(f.path, f.salt, keccak256(canonicalJson(f.value))));
  const levels = [leaves];
  while (levels[levels.length - 1].length > 1) {
    const prev = levels[levels.length - 1];
    const next = [];
    for (let i = 0; i < prev.length; i += 2) {
      next.push(i + 1 < prev.length ? nodeHash(prev[i], prev[i + 1]) : prev[i]);
    }
    levels.push(next);
  }
  const proofFor = (index) => {
    const proof = [];
    let i = index;
    for (let l = 0; l < levels.length - 1; l++) {
      const level = levels[l];
      const sibling = i % 2 === 0 ? i + 1 : i - 1;
      if (sibling < level.length) proof.push(level[sibling]);
      i = Math.floor(i / 2);
    }
    return proof;
  };
  const bundleFields = [];
  let withheld = 0;
  sorted.forEach((f, i) => {
    if (f.class === "public") bundleFields.push({ path: f.path, class: "public", value: f.value, salt: f.salt, proof: proofFor(i) });
    else if (f.class === "private") bundleFields.push({ path: f.path, class: "redacted", leaf: leaves[i], proof: proofFor(i) });
    else withheld += 1;
  });
  return { version: BUNDLE_VERSION, root: levels[levels.length - 1][0], fields: bundleFields, withheld };
}

// ---- the proof ---------------------------------------------------------------------------

function check(name, ok, detail) {
  return { name, ok: Boolean(ok), detail };
}

async function privateSide(proof) {
  const checks = [];
  const chains = {};
  for (const chain of proof.private?.chains ?? []) {
    const verified = verifyChain(chain.events, GENESIS_HASH);
    checks.push(check(`private chain ${chain.principal}`, verified.ok,
      verified.ok ? `${verified.parsed.length} events link from genesis; head event ${verified.head.seq} ${verified.head.hash}` : verified.reason));
    if (verified.ok) chains[chain.principal] = { ...chain, verified };
    if (verified.ok && chain.binding) {
      const bound = verified.parsed[0];
      const same = bound?.input_payload?.perspective_key === chain.binding.perspective_key && bound?.actor_id === chain.principal;
      checks.push(check(`binding ${chain.principal}`, same, same ? `event 1 binds perspective key ${chain.binding.perspective_key}` : "event 1 binds another key"));
    }
  }
  const statements = [];
  for (const s of proof.private?.statements ?? []) {
    const chain = chains[s.principal];
    const env = await verifyEnvelope(s.envelope, s.text);
    const event = chain?.verified.parsed.find((e) => e.event_id === s.envelope.seq);
    const recorded = env.ok && chain ? verifyRecorded(s.envelope, event) : { ok: false, reason: env.ok ? "no verified chain for this speaker" : env.reason };
    const keyOk = chain?.binding ? s.envelope.perspective_key === chain.binding.perspective_key : true;
    const ok = env.ok && recorded.ok && keyOk;
    checks.push(check(`signed ${s.kind} by ${s.principal}`, ok,
      ok ? `event ${s.envelope.seq}, text hash ${s.envelope.text_hash}, Ed25519 signature verified` : (recorded.reason || "signed by another key")));
    statements.push({ kind: s.kind, principal: s.principal, seq: s.envelope.seq, text: s.text, ok });
  }
  return { checks, chains, statements };
}

function decodeHire(result) {
  const w = words(result, 12);
  return {
    client: wordAddress(w[0]), provider: wordAddress(w[1]), termsHash: word32(w[2]), workHead: word32(w[3]),
    warrantyPeriod: wordUint(w[4]), createdAt: wordUint(w[5]), acceptedAt: wordUint(w[6]), deliveredAt: wordUint(w[7]),
    completedAt: wordUint(w[8]), status: HIRE_STATUS[Number(wordUint(w[9]))] ?? String(wordUint(w[9])),
    clientConfirmed: wordUint(w[10]) === 1n, providerConfirmed: wordUint(w[11]) === 1n,
  };
}

function decodeRecord(result) {
  const w = words(result, 5);
  return { root: word32(w[0]), bundleHash: word32(w[1]), publisher: wordAddress(w[2]), timestamp: wordUint(w[3]), blockNumber: wordUint(w[4]) };
}

/** Decode the Published event data: (uint256 timestamp, bytes bundle). */
function publishedBundle(data) {
  const bytes = hexToBytes(data);
  const offset = Number(BigInt(bytesToHex(bytes.slice(32, 64))));
  const length = Number(BigInt(bytesToHex(bytes.slice(offset, offset + 32))));
  return new TextDecoder().decode(bytes.slice(offset + 32, offset + 32 + length));
}

function publicSide(proof, reads, logs) {
  const checks = [];
  const pub = proof.public ?? {};
  const out = {};
  // Anchor
  try {
    const anchored = wordUint(words(reads.isAnchored, 1)[0]) === 1n;
    const [ts, by] = words(reads.anchorOf, 2);
    out.anchor = { head: toBytes32(pub.anchor.head), anchored, timestamp: Number(wordUint(ts)), anchoredBy: wordAddress(by) };
    checks.push(check("EtchedAnchor holds the head", anchored,
      anchored ? `${out.anchor.head} anchored at ${new Date(out.anchor.timestamp * 1000).toISOString()} by ${out.anchor.anchoredBy}` : `${out.anchor.head} is not anchored`));
  } catch (e) {
    checks.push(check("EtchedAnchor holds the head", false, e.message));
  }
  // Hire
  try {
    const hire = decodeHire(reads.getHire);
    const anchorAddr = wordAddress(words(reads.hireAnchor, 1)[0]);
    out.hire = { id: pub.hire.id, ...hire, anchor: anchorAddr };
    const terms = keccak256(canonicalJson(pub.hire.terms));
    checks.push(check("HireContract terms", terms === hire.termsHash, terms === hire.termsHash
      ? `terms hash ${terms} equals the hire's termsHash` : `local ${terms}, on chain ${hire.termsHash}`));
    checks.push(check("HireContract status", hire.status === "Completed",
      `hire ${pub.hire.id} is ${hire.status}; client confirmed ${hire.clientConfirmed}, provider confirmed ${hire.providerConfirmed}`));
    checks.push(check("HireContract work head", hire.workHead === toBytes32(pub.anchor.head),
      `work head ${hire.workHead}`));
    checks.push(check("HireContract anchor", anchorAddr === String(pub.contracts.anchor).toLowerCase(),
      `the hire reads heads from EtchedAnchor ${anchorAddr}`));
    const salted = typeof pub.hire.terms?.salt === "string" && pub.hire.terms.salt.length >= 32;
    checks.push(check("Terms are salted", salted, salted ? "the terms document carries a salt, so its hash cannot be guessed" : "no salt"));
  } catch (e) {
    checks.push(check("HireContract terms", false, e.message));
  }
  // Record
  try {
    const rec = decodeRecord(reads.getRecord);
    const idOf = wordUint(words(reads.recordIdOf, 1)[0]);
    out.record = { id: pub.record.id, ...rec };
    const bundle = pub.record.bundle;
    const text = canonicalJson(bundle);
    checks.push(check("EtchedRecord bundle", keccak256(text) === rec.bundleHash && bundle.root === rec.root,
      `record ${pub.record.id}: root ${rec.root}, bundle hash ${rec.bundleHash}`));
    checks.push(check("EtchedRecord id", idOf === BigInt(pub.record.id), `recordIdOf(root) = ${idOf}`));
    const problems = verifyBundle(bundle);
    const shown = (bundle.fields ?? []).filter((f) => f.class === "public").map((f) => f.path);
    const redacted = (bundle.fields ?? []).filter((f) => f.class === "redacted").map((f) => f.path);
    checks.push(check("Record field proofs", problems.length === 0, problems.length === 0
      ? `public: ${shown.join(", ") || "none"}; private (salted hash only): ${redacted.join(", ") || "none"}; secret or IP withheld: ${bundle.withheld}`
      : problems.join("; ")));
    if (logs?.published) {
      const emitted = publishedBundle(logs.published.data);
      checks.push(check("Published event", emitted === text && logs.published.topics?.[2]?.toLowerCase() === rec.root,
        emitted === text ? "the Published log carries exactly this bundle" : "the Published log carries another bundle"));
    }
  } catch (e) {
    checks.push(check("EtchedRecord bundle", false, e.message));
  }
  return { checks, out };
}

function crossSide(proof, priv, pubOut) {
  const checks = [];
  const link = proof.link ?? {};
  const chain = priv.chains[link.principal];
  const head = chain?.verified.head;
  const anchored = toBytes32(proof.public?.anchor?.head ?? "0x0");
  const same = head && toBytes32(head.hash) === anchored;
  checks.push(check("Private head equals public anchor", same, head
    ? `${link.principal} chain head event ${head.seq} ${head.hash}; anchored ${anchored}` : `no verified chain for ${link.principal}`));
  if (pubOut.hire && head) {
    checks.push(check("Hire work head equals private head", pubOut.hire.workHead === toBytes32(head.hash),
      `hire work head ${pubOut.hire.workHead}`));
  }
  if (link.work_seq && chain) {
    const ev = chain.verified.parsed.find((e) => e.event_id === link.work_seq);
    checks.push(check("Delivered work is on the private chain", Boolean(ev) && link.work_seq <= head.seq,
      ev ? `event ${link.work_seq} ${ev.event_hash} is inside the anchored head` : `no event ${link.work_seq}`));
  }
  return checks;
}

/**
 * Verify a dual-chain proof offline, from the receipt it carries.
 * :return: {ok, checks: [{name, ok, detail}], public, statements}
 */
export async function verifyDualChain(proof) {
  if (proof?.v !== PROOF_VERSION) return { ok: false, checks: [check("proof version", false, `unknown proof version ${proof?.v}`)] };
  const priv = await privateSide(proof);
  const pub = publicSide(proof, proof.public?.reads ?? {}, proof.public?.logs ?? {});
  const cross = crossSide(proof, priv, pub.out);
  const checks = [...priv.checks, ...pub.checks, ...cross];
  return { ok: checks.every((c) => c.ok), checks, public: pub.out, statements: priv.statements, source: "offline receipt" };
}

async function rpc(fetchImpl, url, method, params) {
  const response = await fetchImpl(url, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
  });
  if (!response.ok) throw new Error(`RPC HTTP ${response.status}`);
  const body = await response.json();
  if (body.error) throw new Error(`RPC error: ${body.error.message}`);
  return body.result;
}

/**
 * Verify a proof again against a live EVM JSON-RPC endpoint (anvil, a testnet), read-only.
 * The private side and the cross checks are the offline ones; the public reads come from the node.
 */
export async function verifyDualChainLive(proof, rpcUrl, fetchImpl = fetch) {
  const offline = await verifyDualChain(proof);
  const pub = proof.public;
  const c = pub.contracts;
  const call = (to, data) => rpc(fetchImpl, rpcUrl, "eth_call", [{ to, data }, "latest"]);
  try {
    const chainId = Number(BigInt(await rpc(fetchImpl, rpcUrl, "eth_chainId", [])));
    const reads = {
      isAnchored: await call(c.anchor, callData("isAnchored(bytes32)", [pub.anchor.head])),
      anchorOf: await call(c.anchor, callData("anchorOf(bytes32)", [pub.anchor.head])),
      getHire: await call(c.hire, callData("getHire(uint256)", [pub.hire.id])),
      hireAnchor: await call(c.hire, callData("anchor()", [])),
      getRecord: await call(c.record, callData("getRecord(uint256)", [pub.record.id])),
      recordIdOf: await call(c.record, callData("recordIdOf(bytes32)", [pub.record.bundle.root])),
    };
    const priv = await privateSide(proof);
    const live = publicSide(proof, reads, {});
    const checks = [
      check("Live chain id", chainId === pub.chain_id, `chain id ${chainId}`),
      ...priv.checks, ...live.checks, ...crossSide(proof, priv, live.out),
    ];
    return { ok: checks.every((x) => x.ok), checks, public: live.out, statements: priv.statements, source: `live RPC ${rpcUrl}` };
  } catch (e) {
    return { ...offline, live_error: e.message };
  }
}

export { keccakHex };
