// Registers this identity site's operations with the agent runtime.
import { App } from "./script.js";

/** The site's actions: for the skeleton, one read of the identity card. */
class SiteActions {
  /**
   * Register every site action with the runtime.
   *
   * :param actions: The runtime registry facade with a register(definition) method.
   */
  static registerActions(actions) {
    actions.register(SiteActions.getIdentityAction());
  }

  /**
   * Describe the read action that returns the identity card.
   *
   * :return: The action definition.
   */
  static getIdentityAction() {
    return {
      name: "get_identity",
      description: "Read the identity card this site publishes: who the identity is and whether its container is connected. Call it before answering any question about who you are or what you can prove.",
      effect: "read",
      inputSchema: { type: "object", properties: {}, additionalProperties: false },
      execute: () => App.page.getIdentity(),
    };
  }
}

export const registerActions = SiteActions.registerActions;
