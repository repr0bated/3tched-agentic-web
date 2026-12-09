// Step 2 check, run in a real browser on the container's own UI door (same origin):
// the door and 3tchedFS path answer, the container signs a line, and this page verifies
// the signature (Web Crypto Ed25519), the binding to the WireGuard key, the Keccak-256
// chain links (keccak.js) and that a changed byte is refused.
import { GENESIS_HASH, keccakHex, verifyBinding, verifyBound, verifyChain, verifyRecorded } from "./verify.js";
import { EVENT_VECTORS, KECCAK_VECTORS } from "./keccak-vectors.js";

const checks = [];
function record(name, ok, detail) {
  checks.push({ name, ok, detail });
  const item = document.createElement("li");
  item.className = ok ? "pass" : "fail";
  item.textContent = detail ? `${name}: ${detail}` : name;
  document.getElementById("checks").append(item);
}

async function json(path, init) {
  const response = await fetch(path, init);
  const body = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(`${path} answered ${response.status}: ${body.error || "no detail"}`);
  return body;
}

async function run() {
  record("Keccak-256 in this browser matches Rust on every test string",
    KECCAK_VECTORS.every(({ input, keccak256 }) => keccakHex(input) === keccak256));
  record("Keccak-256 in this browser matches Rust on every test chain event",
    EVENT_VECTORS.every(({ canonical, event_hash }) => keccakHex(canonical) === event_hash));
  record("Ed25519 is available in Web Crypto",
    await crypto.subtle.importKey("raw", new Uint8Array(32), { name: "Ed25519" }, false, ["verify"])
      .then(() => true, () => false));

  const schema = await json("/api/schema").then((value) => ({ ok: true, value }), (error) => ({ ok: false, error }));
  record("The door reaches the container's 3tchedFS mount (/api/schema)", schema.ok,
    schema.ok ? "" : String(schema.error.message));

  const before = await json("/api/perspective");
  const binding = await verifyBinding(before.binding);
  record("The perspective key's binding to the WireGuard key verifies", binding.ok, binding.reason);
  const chainBefore = verifyChain(before.events, GENESIS_HASH);
  record("The container's chain verifies from genesis", chainBefore.ok, chainBefore.reason);

  const text = `Perspective check from this browser at ${new Date().toISOString()}.`;
  const spoken = await json("/api/perspective/speak", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ text }),
  });
  const bound = await verifyBound(spoken.envelope, before.binding, text);
  record("The container signed the line with its bound perspective key", bound.ok, bound.reason);
  const linked = verifyChain([spoken.event], chainBefore.head?.hash);
  record("The line's chain event links to the head this page saw", linked.ok, linked.reason);
  const recorded = linked.ok ? verifyRecorded(spoken.envelope, linked.parsed[0]) : { ok: false, reason: "no event" };
  record("The chain event records this line and this speaker", recorded.ok, recorded.reason);

  const changed = text.replace("browser", "Browser");
  const tampered = await verifyBound(spoken.envelope, before.binding, changed);
  record("A changed byte in the line is refused", !tampered.ok, tampered.reason);
  const foreign = await verifyBound({ ...spoken.envelope, perspective_key: before.binding.perspective_key.replace(/^./, (c) => (c === "A" ? "B" : "A")) }, before.binding, text);
  record("A line signed by any other key is refused", !foreign.ok, foreign.reason);

  return { text, envelope: spoken.envelope, event: spoken.event, head_before: chainBefore.head };
}

const result = document.getElementById("result");
run().then(
  (detail) => {
    const passed = checks.every((check) => check.ok);
    result.dataset.status = passed ? "pass" : "fail";
    result.textContent = passed ? "Passed: every check holds." : "Failed: see the marked checks.";
    document.getElementById("report").textContent = JSON.stringify({ passed, checks, ...detail }, null, 2);
  },
  (error) => {
    result.dataset.status = "fail";
    result.textContent = `Failed: ${error.message}`;
    document.getElementById("report").textContent = JSON.stringify({ passed: false, checks, error: error.message }, null, 2);
  },
);
