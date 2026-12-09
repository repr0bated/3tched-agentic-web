// The reads this identity site shares with other agent sites, through its action bridge.
// The bridge frame runs on this site's own origin, so it verifies this site's container
// with this origin's witness, exactly as the page does. What it returns is public: the
// binding and chain head any visitor's browser can read from the door.
import { IdentityClient, WitnessStore } from "../identity/identity.js";
import { issueQuote } from "../identity/hire.js";
import { BookWindow } from "./book-window.js";

/** Read one of this site's JSON files, in a browser or in the site's Node tests. */
async function readSiteJson(path) {
  const url = new URL(path, import.meta.url);
  if (url.protocol === "file:") {
    const { readFile } = await import("node:fs/promises");
    return JSON.parse(await readFile(url, "utf8"));
  }
  return (await fetch(url)).json();
}

const SERVICES = (await readSiteJson("../identity/services.json")).services;
const BUYERS = (await readSiteJson("../identity/buyers.json")).buyers;

/** Shares the verified identity with partner sites. */
class BridgeActions {
  /** Every site on the web: the card holds only what the public page shows. */
  static EVERY_SITE = ["*"];

  /** The buyer sites that may ask for signed quotes, by exact origin (identity/buyers.json). */
  static CALLERS = [...new Set(BUYERS.map((buyer) => buyer.origin))];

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
    actions.register({
      name: "quote_job",
      description: "Price a calibration job from the lab's own price list and sign the quote on the lab's chain. Call it when asked what a calibration costs or for a quote. Returns ref (such as signed:lab:17), summary and the quote's terms; pass the ref on exactly, and the summary in your answer. It books nothing.",
      effect: "read",
      availability: "bridge",
      // It makes this lab sign, so only the buyer sites the lab knows may ask.
      callerOrigins: BridgeActions.CALLERS,
      inputSchema: BridgeActions.quoteInput(),
      execute: (args) => BridgeActions.quote(args),
    });
    actions.register(BookWindow.definition(BUYERS, BridgeActions.ownClient));
  }

  /** The quote's input, from the lab's price list. */
  static quoteInput() {
    return {
      type: "object",
      additionalProperties: false,
      required: ["service", "quantity"],
      properties: {
        service: {
          type: "string",
          enum: SERVICES.map((service) => service.id),
          description: `Which calibration: ${SERVICES.map((service) => service.id).join(", ")}.`,
        },
        quantity: { type: "integer", minimum: 1, maximum: 50, description: "How many instruments." },
      },
    };
  }

  /**
   * This lab's own identity client, on this origin, for the principal its card names.
   *
   * :return: The client.
   */
  static async ownClient() {
    const published = await BridgeActions.readCard();
    if (!published.ok) {
      throw new Error(published.reason);
    }
    return new IdentityClient(new URL("/", import.meta.url).href, {
      principal: published.card.principal,
      witness: new WitnessStore(typeof localStorage !== "undefined" ? localStorage : undefined),
    });
  }

  /**
   * Price and sign a quote.
   *
   * :param args: {service, quantity}, validated.
   * :param client: An IdentityClient for tests; by default this origin's.
   * :return: issueQuote()'s result.
   */
  static async quote(args, client) {
    return issueQuote(client || await BridgeActions.ownClient(), SERVICES, args.service, args.quantity);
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
export const quote = BridgeActions.quote;
