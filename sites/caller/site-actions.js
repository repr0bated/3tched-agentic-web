// Registers this identity site's operations with the agent runtime.
import { App } from "./script.js";

/** The site's actions: reads of what this browser verified, and accepting a quote. */
class SiteActions {
  /**
   * Register every site action with the runtime.
   *
   * :param actions: The runtime registry facade with a register(definition) method.
   */
  static registerActions(actions) {
    actions.register(SiteActions.getIdentityAction());
    actions.register(SiteActions.chainHeadAction());
    actions.register(SiteActions.acceptQuoteAction());
    actions.register(SiteActions.partnersAction());
  }

  /**
   * Describe the action that accepts a partner's quote and signs the acceptance.
   *
   * :return: The action definition.
   */
  static acceptQuoteAction() {
    return {
      name: "accept_quote",
      description: "Accept a provider's signed quote for Harbor Fabrication, only when the visitor asks to accept it. Pass the quote's ref exactly as the provider returned it, such as signed:lab:17. This page checks the quote on the provider's own chain against the perspective key it pinned, then signs the acceptance on Harbor Fabrication's chain; the visitor confirms first. Returns the acceptance's ref (such as signed:caller:12) and summary, or ok false with the reason. It books nothing: the provider books once it has the acceptance.",
      effect: "irreversible",
      inputSchema: {
        type: "object",
        additionalProperties: false,
        required: ["quote"],
        properties: {
          quote: { type: "string", minLength: 1, maxLength: 120, description: "The quote's ref, such as signed:lab:17." },
        },
      },
      execute: (args) => App.page.accept(args.quote),
    };
  }


  /**
   * Describe the read action that lists the partner sites this identity buys from.
   *
   * :return: The action definition.
   */
  static partnersAction() {
    return {
      name: "partners",
      description: "List the partner sites this identity buys from: each one's name, link, principal and whether this page pinned its perspective key. Statements from a partner whose key is not pinned are refused.",
      effect: "read",
      inputSchema: { type: "object", properties: {}, additionalProperties: false },
      execute: () => App.page.partners(),
    };
  }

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
