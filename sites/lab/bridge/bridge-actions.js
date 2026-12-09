// The reads this identity site shares with other agent sites, through its action bridge.
// The identity card is public: the manifest already publishes it, so every site may read it.

/** Shares the public identity card with partner sites. */
class BridgeActions {
  /** Every site on the web: the card holds only what the public page shows. */
  static EVERY_SITE = ["*"];

  /**
   * Register the shared reads.
   *
   * :param actions: The runtime registry facade with a register(definition) method.
   */
  static registerActions(actions) {
    actions.register({
      name: "get_identity",
      description: "Read the identity card this site publishes: who the identity is and whether its container is connected. Changes nothing. Call it before answering any question about who you are or what you can prove.",
      effect: "read",
      availability: "bridge",
      callerOrigins: BridgeActions.EVERY_SITE,
      inputSchema: { type: "object", properties: {}, additionalProperties: false },
      execute: BridgeActions.readCard,
    });
  }

  /**
   * Read the published identity card.
   *
   * :return: {ok: true, card} or {ok: false, reason}.
   */
  static async readCard() {
    const response = await fetch(new URL("../identity/card.json", import.meta.url));
    if (!response.ok) {
      return { ok: false, reason: `The identity card answered ${response.status}.` };
    }
    return { ok: true, card: await response.json() };
  }
}

export const registerActions = BridgeActions.registerActions;
