#!/usr/bin/env node
// Builds cms/templates.json from business template archives downloaded from Jeremy's Google
// Drive folder "3tched-Agent-Schemas" (449 archives). Each archive is one business's evidence
// audit: a CSV record contract, fixed industry policy controls, and its provenance.
// Only the schema-level parts are kept (record header, controls, provenance, digests), never
// the binaries or container images.
//
//   node tools/extract-cms-templates.mjs <dir of extracted archives> <dir of the .zip files>
import { createHash } from "node:crypto";
import { existsSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";

const [extracted, zips] = process.argv.slice(2).map((p) => resolve(p));
const PICKS = [
  ["solar-photovoltaic-module-inspection", "solar-photovoltaic-module-inspection-oci-lxc-2026-12-28", "1JHnmnk1KWh5sP3vfloi049CTsOF336em", "Solar energy"],
  ["aquaculture-water-quality", "aquaculture-water-quality-oci-lxc-2026-12-26", "1HEX9xrGk7Pft1rG3W6cJQZwwWCEPkqI-", "Aquaculture"],
  ["commercial-hotel-laundry", "commercial-hotel-laundry-oci-lxc-2026-12-27", "1AzUT8UmZ0_5SE3BIRlZIfM7TfrpxeOAT", "Hospitality laundry"],
  ["commercial-greenhouse-irrigation", "commercial-greenhouse-irrigation-oci-lxc-2026-12-27", "1lFnt0XUbjxYIhdS4-9dcQbDYjPh96ATa", "Horticulture"],
  ["refrigerated-freight-monitoring", "refrigerated-freight-monitoring-oci-lxc-2026-12-28", "1uo1vWtpg8RcZw1eukGCSebFq8WAmdfBo", "Cold-chain logistics"],
  ["museum-digitization", "museum-digitization-oci-lxc-2026-12-26", "1ZA3AqZhzibVqtlVaiA3gw4bMhYLwj0Du", "Museum and archive"],
  ["warehouse-pallet-inventory", "warehouse-pallet-inventory-oci-lxc-2026-12-26", "1q5EwSW2jmTed2wtNzUQHGF_z7bfsp_FP", "Warehouse supply"],
  ["calibration-lab-audit", "calibration-lab-audit-oci-lxc-2026-12-02", "1OeGtB_uVlX71caB6ShbjebOAmgkJoGtQ", "Calibration laboratory"],
];

const sha256 = (buf) => createHash("sha256").update(buf).digest("hex");

function root(dir) {
  const inner = join(dir, dir.split("/").pop());
  return existsSync(join(inner, "README.md")) ? inner : dir;
}

function csvRows(text) {
  const rows = [];
  let row = [], cell = "", q = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (q) {
      if (c === '"' && text[i + 1] === '"') { cell += '"'; i++; }
      else if (c === '"') q = false;
      else cell += c;
    } else if (c === '"') q = true;
    else if (c === ",") { row.push(cell); cell = ""; }
    else if (c === "\n") { row.push(cell); rows.push(row); row = []; cell = ""; }
    else if (c !== "\r") cell += c;
  }
  if (cell || row.length) { row.push(cell); rows.push(row); }
  return rows.filter((r) => r.some((x) => x !== ""));
}

function header(dir) {
  const candidates = ["image/empty-records.csv", "examples/records/pass.csv", "examples/inspections/pass.csv"];
  for (const c of candidates) {
    const p = join(dir, c);
    const first = readFileSync(p, "utf8").split(/\r?\n/)[0].trim();
    if (first) return { file: c, columns: first.split(",").map((s) => s.trim()) };
  }
  throw new Error(`no record header in ${dir}`);
}

function sample(dir) {
  for (const c of ["examples/records/pass.csv", "examples/inspections/pass.csv"]) {
    const p = join(dir, c);
    if (existsSync(p)) {
      const rows = csvRows(readFileSync(p, "utf8"));
      return Object.fromEntries(rows[0].map((h, i) => [h.trim(), rows[1]?.[i] ?? ""]));
    }
  }
  return {};
}

const templates = [];
for (const [id, archive, driveId, industry] of PICKS) {
  const dir = root(join(extracted, archive));
  const readme = readFileSync(join(dir, "README.md"), "utf8");
  const title = readme.split("\n")[0].replace(/^#\s*/, "").split(" — ")[0].trim();
  const summary = readme.split("\n").slice(1).find((l) => l.trim())?.trim() ?? "";
  const h = header(dir);
  const mappingDir = join(dir, "mapping");
  const controlsFile = readdirSync(mappingDir).find((f) => f === "industry-controls.csv");
  let controls = [];
  let controlsSha = null;
  if (controlsFile) {
    const text = readFileSync(join(mappingDir, controlsFile), "utf8");
    controlsSha = sha256(text);
    const rows = csvRows(text);
    const cols = rows[0];
    controls = rows.slice(1).map((r) => Object.fromEntries(cols.map((c, i) => [c, r[i] ?? ""])));
  }
  let provenance = {};
  const provPath = join(dir, "docs/provenance.json");
  if (existsSync(provPath)) provenance = JSON.parse(readFileSync(provPath, "utf8"));
  const zip = join(zips, `${archive}.zip`);
  templates.push({
    id,
    title,
    industry,
    summary,
    source: {
      kind: "google_drive",
      folder: "3tched-Agent-Schemas",
      drive_file_id: driveId,
      archive: `${archive}.zip`,
      archive_sha256: sha256(readFileSync(zip)),
      archive_bytes: statSync(zip).size,
      provenance_source_url: provenance.source_url ?? null,
      retained_source_sha256: provenance.retained_source_sha256 ?? null,
    },
    records: { file: h.file, columns: h.columns, sample: sample(dir) },
    industry_controls: { file: controlsFile ? `mapping/${controlsFile}` : null, sha256: controlsSha, controls },
    note: "The template's own README says its industry controls are design choices, not a claim of compliance with any standard.",
  });
}

const catalog = {
  v: "3tched-cms-templates/1",
  note: "Representative business templates from Google Drive folder 3tched-Agent-Schemas. Schema-level extracts only.",
  templates,
};
writeFileSync(new URL("../cms/templates.json", import.meta.url), `${JSON.stringify(catalog, null, 2)}\n`);
for (const t of templates) console.log(t.id, t.title, t.records.columns.length, "columns", t.industry_controls.controls.length, "controls");
