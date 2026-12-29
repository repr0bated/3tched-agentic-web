// Registers this identity site's operations with the agent runtime.
import { App } from "./script.js";

/** The site's actions: reads of what this browser verified about the identity. */
class SiteActions {
  /**
   * Register every site action with the runtime.
   *
   * :param actions: The runtime registry facade with a register(definition) method.
   */
  static registerActions(actions) {
    actions.register(SiteActions.getIdentityAction());
    actions.register(SiteActions.chainHeadAction());
    actions.register(SiteActions.quoteJobAction());
    actions.register(SiteActions.listCmsTemplatesAction());
    actions.register(SiteActions.generateCompliantCmsAction());
    actions.register(SiteActions.dualChainProofAction());
  }

  /**
   * Describe the action that prices a job from the lab's own list and signs the quote.
   *
   * :return: The action definition.
   */
  static quoteJobAction() {
    return {
      name: "quote_job",
      description: "Price a calibration job from the lab's own price list and sign the quote on the lab's chain. Call it when asked what a calibration costs or for a quote. Returns ref (such as signed:lab:17), summary and the quote's terms; give the visitor the summary and the ref exactly. It books nothing.",
      effect: "read",
      inputSchema: SiteActions.QUOTE_INPUT,
      execute: (args) => App.page.quote(args.service, args.quantity),
    };
  }

  /** The quote's input, shared with the bridge's quote_job. */
  static QUOTE_INPUT = {
    type: "object",
    additionalProperties: false,
    required: ["service", "quantity"],
    properties: {
      service: {
        type: "string",
        enum: ["torque_wrench", "pressure_gauge", "digital_multimeter", "caliper"],
        description: "Which calibration: torque_wrench, pressure_gauge, digital_multimeter or caliper.",
      },
      quantity: { type: "integer", minimum: 1, maximum: 50, description: "How many instruments." },
    },
  };

  /**
   * Describe the read action that returns the identity card.
   *
   * :return: The action definition.
   */
  static getIdentityAction() {
    return {
      name: "get_identity",
      description: "Read what this browser verified about the identity: its principal, perspective key, WireGuard key fingerprint and chain head, or, when no container answered, the published card and why. Call it before answering any question about who you are or what you can prove.",
      effect: "read",
      inputSchema: { type: "object", properties: {}, additionalProperties: false },
      execute: () => App.page.getIdentity(),
    };
  }

  /**
   * Describe the read action that checks the chain head again.
   *
   * :return: The action definition.
   */
  static chainHeadAction() {
    return {
      name: "chain_head",
      description: "Check the identity's chain head again, in this browser: the latest event number and its hash, verified to extend everything this browser saw before. Call it when asked for the current chain head or whether the identity is still the same one.",
      effect: "read",
      inputSchema: { type: "object", properties: {}, additionalProperties: false },
      execute: () => App.page.chainHead(),
    };
  }

  /**
   * The compliant CMS generator and the dual-chain proof, served from ./accountability/.
   */
  static async accountabilityJson(path) {
    const response = await fetch(new URL("./accountability/" + path, import.meta.url));
    if (!response.ok) {
      return null;
    }
    return response.json();
  }

  static listCmsTemplatesAction() {
    return {
      name: "list_cms_templates",
      description: "List the business templates this site can turn into a compliant CMS: id, title, industry, field count and control count. Call it when asked which businesses or templates are available.",
      effect: "read",
      inputSchema: { type: "object", properties: {}, additionalProperties: false },
      execute: async () => {
        const catalog = await SiteActions.accountabilityJson("templates.json");
        if (!catalog) {
          return { ok: false, reason: "The template catalog is not available." };
        }
        const { listTemplates } = await import("./accountability/generator.js");
        return { ok: true, templates: listTemplates(catalog), page: "./accountability/" };
      },
    };
  }

  static generateCompliantCmsAction() {
    return {
      name: "generate_compliant_cms",
      description: "Generate a compliant CMS for one business template: the typed BusinessDefinition with field kinds, visibility and candidate control references, its SHA-256, the Cozo schema that stores it, and the schema-rendered UI. Call it when asked to build, generate or spin up a CMS for a business. Give the visitor the title, field count, control count and definition SHA-256.",
      effect: "read",
      inputSchema: {
        type: "object",
        additionalProperties: false,
        required: ["template"],
        properties: {
          template: {
            type: "string",
            enum: ["solar-photovoltaic-module-inspection", "aquaculture-water-quality", "commercial-hotel-laundry", "commercial-greenhouse-irrigation", "refrigerated-freight-monitoring", "museum-digitization", "warehouse-pallet-inventory", "calibration-lab-audit"],
            description: "The template id from list_cms_templates.",
          },
        },
      },
      execute: async (args) => {
        const catalog = await SiteActions.accountabilityJson("templates.json");
        if (!catalog) {
          return { ok: false, reason: "The template catalog is not available." };
        }
        const { generateCms } = await import("./accountability/generator.js");
        const result = await generateCms(catalog, args.template);
        if (!result.ok) {
          return result;
        }
        const ct = result.definition.content_types[0];
        return {
          ok: true,
          template: result.template.id,
          title: result.definition.title,
          content_type: ct.id,
          fields: ct.fields.length,
          private_fields: result.classification.private,
          candidate_controls: result.definition.control_references.length,
          definition_sha256: result.definition_sha256,
          cozo_relations: result.cozo.schema.map((line) => line.split(" ")[1]),
          ui_views: result.ui.views.map((v) => v.id),
          review: result.review,
          page: "./accountability/",
        };
      },
    };
  }

  static dualChainProofAction() {
    return {
      name: "dual_chain_proof",
      description: "Verify the dual-chain proof in this browser, offline from the published receipt: the private Keccak-256 receipt chain and its signed statements, and the public commitments in EtchedAnchor, HireContract and EtchedRecord, and that the private chain head equals the anchored head. Call it when asked whether a hire, delivery or CMS was proven on both chains. Report each check as it returned.",
      effect: "read",
      inputSchema: { type: "object", properties: {}, additionalProperties: false },
      execute: async () => {
        const proof = await SiteActions.accountabilityJson("proof.json");
        if (!proof) {
          return { ok: false, reason: "The dual-chain receipt is not available." };
        }
        const { verifyDualChain } = await import("./accountability/dual-chain.js");
        const result = await verifyDualChain(proof);
        return {
          ok: result.ok,
          source: result.source,
          passed: result.checks.filter((c) => c.ok).length,
          total: result.checks.length,
          checks: result.checks.map((c) => ({ check: c.name, result: c.ok ? "PASS" : "FAIL", detail: c.detail })),
          page: "./accountability/",
        };
      },
    };
  }
}

export const registerActions = SiteActions.registerActions;
