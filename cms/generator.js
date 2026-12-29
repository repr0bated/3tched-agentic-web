// Compliant CMS generator: turns one business template from the catalog (cms/templates.json,
// extracted from Jeremy's Google Drive folder 3tched-Agent-Schemas) into a typed CMS
// definition in the shape of the native CMS plugin's BusinessDefinition
// (malcovich crates/op-plugins/src/state_plugins/cms.rs: ContentType, FieldDefinition,
// ControlReference), the CozoScript that stores it, and the schema-rendered UI spec a
// subsidiary's default UI renders. Deterministic: the same template gives the same
// definition and the same SHA-256. It proposes candidate control mappings for human review;
// it does not certify compliance.
import { keccak256 } from "../verifier/keccak.js";
import { canonicalJson } from "../verifier/statements.js";

const DATE = /_date$|_due$|_on$|_expiry$/;
const BOOL_VALUE = new Set(["true", "false", "pass", "fail", "yes", "no"]);
const BOOL_NAME = /_checked$|_verified$|_review$|^held$|^independent_review$/;
const PRIVATE = /^(operator_id|reviewer_id|technician.*|.*_contact.*|customer.*)$/;

async function sha256Hex(text) {
  const subtle = globalThis.crypto?.subtle;
  if (subtle) {
    const digest = await subtle.digest("SHA-256", new TextEncoder().encode(text));
    return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
  }
  const { createHash } = await import("node:crypto");
  return createHash("sha256").update(text).digest("hex");
}

function label(id) {
  return id.replace(/_/g, " ").replace(/^./, (c) => c.toUpperCase());
}

function kindOf(column, sample) {
  const v = sample ?? "";
  if (DATE.test(column) || /^\d{4}-\d{2}-\d{2}$/.test(v)) return "date";
  if (BOOL_NAME.test(column) || BOOL_VALUE.has(String(v).toLowerCase())) return "boolean";
  if (/^-?\d+$/.test(v)) return "integer";
  if (/^-?\d+\.\d+$/.test(v)) return "decimal";
  return "text";
}

function choicesOf(kind, sample) {
  if (kind !== "boolean") return [];
  const v = String(sample ?? "").toLowerCase();
  if (v === "pass" || v === "fail") return ["pass", "fail"];
  if (v === "yes" || v === "no") return ["yes", "no"];
  return ["true", "false"];
}

/** The template's industry controls as candidate ControlReferences, cited to the Drive archive. */
function controlReferences(template) {
  const uri = `https://drive.google.com/file/d/${template.source.drive_file_id}/view`;
  return template.industry_controls.controls.map((c, i) => ({
    framework: `${template.id} industry policy (template design control, not a statutory standard)`,
    control_id: c.control_id || c.industry_field || `control-${i + 1}`,
    source_uri: uri,
    source_sha256: template.source.archive_sha256,
    policy_property: c.policy_property || c.industry_field || null,
    required_value: c.required_value ?? c.fixed_value_json ?? null,
  }));
}

/** Which controls bear on a field: controls whose policy property names the field or its check. */
function controlsFor(column, controls) {
  const stem = column.replace(/_(id|date|checked|verified)$/, "");
  return controls
    .filter((c) => c.policy_property && stem.length > 3 && c.policy_property.includes(stem))
    .map(({ policy_property, required_value, ...ref }) => ref);
}

/** CozoScript for the CMS store, following the native CMS plugin's document model. */
export function cozoScript(definition, blueprintId) {
  const q = (s) => JSON.stringify(String(s));
  const lines = [
    ":create cms_blueprint {blueprint_id: String => revision: Int, title: String, source_sha256: String, definition_sha256: String, status: String}",
    ":create cms_content_type {blueprint_id: String, content_type: String => label: String}",
    ":create cms_field {blueprint_id: String, content_type: String, field_id: String => label: String, kind: String, required: Bool, visibility: String, choices: String}",
    ":create cms_control_reference {blueprint_id: String, content_type: String, field_id: String, framework: String, control_id: String => source_uri: String, source_sha256: String}",
    ":create cms_entry {site_id: String, entry_id: String => content_type: String, revision: Int, status: String, published_revision: Int?}",
    ":create cms_entry_version {site_id: String, entry_id: String, revision: Int => status: String, fields: String, request_event_hash: String}",
    ":create cms_delivery {site_id: String => definition_sha256: String, chain_head: String, anchored_head: String}",
  ];
  const ct = definition.content_types[0];
  const puts = [];
  puts.push(`?[blueprint_id, revision, title, source_sha256, definition_sha256, status] <- [[${q(blueprintId)}, 1, ${q(definition.title)}, ${q(definition.source_sha256)}, ${q(definition.definition_sha256)}, "draft"]] :put cms_blueprint {blueprint_id => revision, title, source_sha256, definition_sha256, status}`);
  puts.push(`?[blueprint_id, content_type, label] <- [[${q(blueprintId)}, ${q(ct.id)}, ${q(ct.label)}]] :put cms_content_type {blueprint_id, content_type => label}`);
  const fieldRows = ct.fields.map((f) => `[${q(blueprintId)}, ${q(ct.id)}, ${q(f.id)}, ${q(f.label)}, ${q(f.kind)}, ${f.required}, ${q(f.visibility)}, ${q(JSON.stringify(f.choices))}]`);
  puts.push(`?[blueprint_id, content_type, field_id, label, kind, required, visibility, choices] <- [${fieldRows.join(", ")}] :put cms_field {blueprint_id, content_type, field_id => label, kind, required, visibility, choices}`);
  const refRows = [];
  for (const f of ct.fields) {
    for (const r of f.control_references) refRows.push(`[${q(blueprintId)}, ${q(ct.id)}, ${q(f.id)}, ${q(r.framework)}, ${q(r.control_id)}, ${q(r.source_uri)}, ${q(r.source_sha256)}]`);
  }
  for (const r of definition.control_references) refRows.push(`[${q(blueprintId)}, "", "", ${q(r.framework)}, ${q(r.control_id)}, ${q(r.source_uri)}, ${q(r.source_sha256)}]`);
  if (refRows.length) puts.push(`?[blueprint_id, content_type, field_id, framework, control_id, source_uri, source_sha256] <- [${refRows.join(", ")}] :put cms_control_reference {blueprint_id, content_type, field_id, framework, control_id => source_uri, source_sha256}`);
  return { schema: lines, data: puts };
}

/** A json-render style UI spec: the list, the entry form and the review queue, from the definition. */
export function uiSpec(definition) {
  const ct = definition.content_types[0];
  const widget = { text: "TextInput", integer: "NumberInput", decimal: "NumberInput", boolean: "Select", date: "DateInput", choice: "Select", reference: "ReferencePicker", file_handle: "FileHandle" };
  return {
    v: "3tched-schema-ui/1",
    title: definition.title,
    views: [
      { id: "records", kind: "table", content_type: ct.id, columns: ct.fields.filter((f) => f.visibility === "public").map((f) => f.id) },
      {
        id: "entry_form", kind: "form", content_type: ct.id,
        inputs: ct.fields.map((f) => ({ field: f.id, label: f.label, widget: widget[f.kind] || "TextInput", required: f.required, visibility: f.visibility, choices: f.choices, controls: f.control_references.map((r) => r.control_id) })),
      },
      { id: "review_queue", kind: "review", states: ["draft", "in_review", "approved", "rejected", "published", "archived"], note: "Review and publication need a direct authenticated human call." },
      { id: "controls", kind: "list", items: definition.control_references.map((r) => ({ control_id: r.control_id, framework: r.framework })) },
    ],
  };
}

/**
 * Generate the CMS for one template.
 * :return: {ok, template, candidate, definition, definition_sha256, cozo, ui, classification}
 */
export async function generateCms(catalog, templateId) {
  const template = catalog.templates.find((t) => t.id === templateId);
  if (!template) return { ok: false, reason: `No template called ${templateId}.`, available: catalog.templates.map((t) => t.id) };
  const controls = controlReferences(template);
  const plain = controls.map(({ policy_property, required_value, ...ref }) => ref);
  const fields = template.records.columns.map((column) => {
    const kind = kindOf(column, template.records.sample[column]);
    return {
      id: column,
      label: label(column),
      kind,
      required: true,
      visibility: PRIVATE.test(column) ? "private" : "public",
      choices: choicesOf(kind, template.records.sample[column]),
      reference_type: null,
      control_references: controlsFor(column, controls),
    };
  });
  const definition = {
    title: `${template.title} CMS`,
    source_sha256: template.source.archive_sha256,
    content_types: [{ id: `${template.id.replace(/-/g, "_")}_record`, label: `${template.title} record`, fields }],
    control_references: plain,
  };
  const definitionSha = await sha256Hex(canonicalJson(definition));
  definition.definition_sha256 = definitionSha;
  const candidate = {
    id: template.id,
    title: template.title,
    description: template.summary,
    source: { kind: "google_drive", reference: `drive:${template.source.drive_file_id} (${template.source.folder}/${template.source.archive})`, sha256: template.source.archive_sha256 },
  };
  return {
    ok: true,
    template: { id: template.id, title: template.title, industry: template.industry, source: template.source },
    candidate,
    definition,
    definition_sha256: definitionSha,
    definition_keccak256: keccak256(canonicalJson(definition)).slice(2),
    classification: {
      public: fields.filter((f) => f.visibility === "public").map((f) => f.id),
      private: fields.filter((f) => f.visibility === "private").map((f) => f.id),
    },
    cozo: cozoScript(definition, template.id),
    ui: uiSpec(definition),
    review: "Candidate control mappings from the template's own industry policy. A person reviews the blueprint before a site is created from it; this is not a compliance certification.",
  };
}

export function listTemplates(catalog) {
  return catalog.templates.map((t) => ({ id: t.id, title: t.title, industry: t.industry, fields: t.records.columns.length, controls: t.industry_controls.controls.length, archive: t.source.archive }));
}
