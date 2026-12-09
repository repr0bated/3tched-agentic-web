// The reads this identity site shares with other agent sites, through its action bridge.
// The bridge frame runs on this site's own origin, so it verifies this site's container
// with this origin's witness, exactly as the page does. What it returns is public: the
// binding and chain head any visitor's browser can read from the door.
import { IdentityClient, WitnessStore } from "../identity/identity.js";

/** Shares the verified identity with partner sites. */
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
      description: "Read this identity as its own site verified it: principal, perspective key, binding and chain head, or the published card and why when its container is not connected. Changes nothing. Call it before answering any question about who this identity is or what it can prove.",
      effect: "read",
      availability: "bridge",
      callerOrigins: BridgeActions.EVERY_SITE,
      inputSchema: { type: "object", properties: {}, additionalProperties: false },
      // Arguments from callers are never passed on.
      execute: () => BridgeActions.readIdentity(),
    });
  }

  /**
   * Verify this site's container and return what verified.
   *
   * :param options: {client, card} for tests; by default the client for this origin.
   * :return: {ok: true, verified: true, identity, binding} once verified,
   *   {ok: true, verified: false, card, reason} when no container answered, or
   *   {ok: false, reason} when the container answered and was refused.
   */
  static async readIdentity({ client, card } = {}) {
    const published = card || await BridgeActions.readCard();
    if (!published.ok) {
      return published;
    }
    const principal = published.card.principal;
    const identity = client || new IdentityClient(new URL("/", import.meta.url).href, {
      principal,
      witness: new WitnessStore(typeof localStorage !== "undefined" ? localStorage : undefined),
    });
    const loaded = await identity.load();
    if (loaded.ok) {
      return {
        ok: true,
        verified: true,
        identity: {
          display_name: published.card.display_name,
          principal: loaded.binding.principal,
          network: loaded.network,
          perspective_key: loaded.binding.perspective_key,
          wireguard_key_fingerprint: loaded.wgFingerprint,
          chain_head: { ...loaded.head },
        },
        binding: structuredClone(loaded.binding),
      };
    }
    if (loaded.kind !== "unreachable") {
      return { ok: false, reason: loaded.reason };
    }
    return { ok: true, verified: false, card: published.card, reason: loaded.reason };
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
export const readIdentity = BridgeActions.readIdentity;
