// The accountability page: generate a compliant CMS from a business template, and verify the
// dual-chain proof. Everything runs in this browser; DOM is built with createElement only.
import { generateCms, listTemplates } from "./generator.js";
import { verifyDualChain, verifyDualChainLive } from "./dual-chain.js";

const $ = (id) => document.getElementById(id);

function el(tag, text, className) {
  const node = document.createElement(tag);
  if (text !== undefined) node.textContent = text;
  if (className) node.className = className;
  return node;
}

function table(headers, rows) {
  const t = el("table");
  const thead = el("thead");
  const hr = el("tr");
  for (const h of headers) hr.append(el("th", h));
  thead.append(hr);
  const body = el("tbody");
  for (const row of rows) {
    const tr = el("tr");
    for (const cell of row) tr.append(cell instanceof Node ? cell : el("td", String(cell)));
    body.append(tr);
  }
  t.append(thead, body);
  return t;
}

let catalog = null;
let proof = null;

async function loadJson(path) {
  const r = await fetch(new URL(path, import.meta.url));
  if (!r.ok) throw new Error(`${path}: HTTP ${r.status}`);
  return r.json();
}

async function generate() {
  const id = $("template").value;
  const result = await generateCms(catalog, id);
  const out = $("cms-result");
  out.replaceChildren();
  if (!result.ok) {
    $("cms-status").textContent = result.reason;
    return result;
  }
  const ct = result.definition.content_types[0];
  $("cms-status").textContent = `Generated ${result.definition.title}: ${ct.fields.length} fields, ${result.definition.control_references.length} candidate controls, definition SHA-256 ${result.definition_sha256}.`;
  out.append(el("h3", "Blueprint candidate"));
  out.append(table(["Field", "Value"], [
    ["Template", `${result.template.title} (${result.template.industry})`],
    ["Source", result.candidate.source.reference],
    ["Archive SHA-256", result.candidate.source.sha256],
    ["Definition SHA-256", result.definition_sha256],
    ["Definition Keccak-256", result.definition_keccak256],
  ]));
  out.append(el("h3", `Content type: ${ct.label}`));
  out.append(table(["Field", "Kind", "Visibility", "Candidate controls"], ct.fields.map((f) => {
    const vis = el("td", f.visibility, f.visibility === "private" ? "private" : "");
    return [f.id, f.kind, vis, f.control_references.map((r) => r.control_id).join(", ") || "—"];
  })));
  out.append(el("h3", "Candidate controls (template industry policy, for human review)"));
  out.append(table(["Control", "Framework"], result.definition.control_references.map((r) => [r.control_id, r.framework])));
  out.append(el("h3", "Cozo backend: schema and blueprint rows"));
  out.append(el("pre", [...result.cozo.schema, "", ...result.cozo.data].join("\n")));
  out.append(el("h3", "Schema-rendered UI (default subsidiary view)"));
  const form = result.ui.views.find((v) => v.kind === "form");
  out.append(table(["Input", "Widget", "Visibility", "Controls"], form.inputs.map((i) => [i.label, i.widget, i.visibility, i.controls.join(", ") || "—"])));
  out.append(el("p", result.review));
  out.dataset.definitionSha256 = result.definition_sha256;
  return result;
}

function showProof(result) {
  const body = $("proof-checks").querySelector("tbody");
  body.replaceChildren();
  for (const c of result.checks) {
    const tr = el("tr");
    tr.append(el("td", c.name), el("td", c.ok ? "PASS" : "FAIL", c.ok ? "pass" : "fail"), el("td", c.detail, "detail"));
    body.append(tr);
  }
  const passed = result.checks.filter((c) => c.ok).length;
  $("proof-status").textContent = `${result.ok ? "Verified" : "Not verified"} (${result.source}): ${passed}/${result.checks.length} checks pass${result.live_error ? `. Live RPC unavailable: ${result.live_error}. Showing the offline receipt.` : ""}.`;
  $("proof-checks").dataset.ok = String(result.ok);
}

async function start() {
  try {
    [catalog, proof] = await Promise.all([loadJson("./templates.json"), loadJson("./proof.json")]);
  } catch (e) {
    $("cms-status").textContent = `Could not load the catalog or the proof: ${e.message}`;
    return;
  }
  const select = $("template");
  for (const t of listTemplates(catalog)) {
    const o = el("option", `${t.title} — ${t.industry} (${t.fields} fields, ${t.controls} controls)`);
    o.value = t.id;
    select.append(o);
  }
  $("proof-note").textContent = proof.note;
  $("generate").addEventListener("click", generate);
  $("verify-offline").addEventListener("click", async () => showProof(await verifyDualChain(proof)));
  $("verify-live").addEventListener("click", async () => {
    const url = $("rpc").value.trim();
    if (!url) {
      $("proof-status").textContent = "Enter a JSON-RPC URL, or verify offline from the receipt.";
      return;
    }
    showProof(await verifyDualChainLive(proof, url));
  });
  await generate();
  showProof(await verifyDualChain(proof));
  window.accountability = { generate, verify: () => verifyDualChain(proof), verifyLive: (url) => verifyDualChainLive(proof, url), catalog, proof };
}

start();
