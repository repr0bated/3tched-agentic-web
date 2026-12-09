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
}

export const registerActions = SiteActions.registerActions;
