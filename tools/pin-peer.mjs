#!/usr/bin/env node
// Pin a partner's perspective key in a site's network file (step 7).
// Reads the partner's door, verifies its binding and chain from genesis with the
// repository's verifier, and writes {principal, perspective_key} into the hocon's
// link_identities for the partner's tool URL. Rebuild the network afterwards.
//
//   node tools/pin-peer.mjs <hocon> <partner tool URL> <door base> <principal> [--write]
//
// Example:
//   node tools/pin-peer.mjs sites/caller/caller_desk.hocon \
//     https://lab.agents.3tched.com/lab_desk https://lab.agents.3tched.com/ lab --write
import { readFile, writeFile } from "node:fs/promises";
import { IdentityClient, WitnessStore } from "../verifier/identity.js";

/** Command-line entry point. */
class PinPeer {
  static usage() {
    return "usage: node tools/pin-peer.mjs <hocon> <partner tool URL> <door base> <principal> [--write]";
  }

  /**
   * Replace the partner's entry in link_identities with the verified pin.
   *
   * :param text: The hocon text.
   * :param url: The partner tool URL, exactly as in the agent's tools.
   * :param pin: {principal, perspective_key}.
   * :return: The new text, or null when the entry is not there.
   */
  static rewrite(text, url, pin) {
    const quoted = url.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const entry = new RegExp(`("${quoted}"\\s*:\\s*)\\{[^{}]*\\}`);
    if (!entry.test(text)) {
      return null;
    }
    return text.replace(entry, `$1${JSON.stringify(pin)}`);
  }

  static async main(argv) {
    const [hocon, url, base, principal] = argv.filter((a) => !a.startsWith("--"));
    if (!hocon || !url || !base || !principal) {
      console.error(PinPeer.usage());
      return 2;
    }
    const client = new IdentityClient(base, { principal, witness: new WitnessStore() });
    const loaded = await client.load();
    if (!loaded.ok) {
      console.error(`Not pinned: ${loaded.reason}`);
      return 1;
    }
    const pin = { principal: loaded.binding.principal, perspective_key: loaded.binding.perspective_key };
    console.log(`Verified ${principal} at ${base}: chain from genesis to event ${loaded.head.seq}.`);
    console.log(`Perspective key: ${pin.perspective_key}`);
    const text = await readFile(hocon, "utf8");
    const updated = PinPeer.rewrite(text, url, pin);
    if (updated === null) {
      console.error(`${hocon} has no link_identities entry for ${url}. Add one first, such as "${url}": {"principal": "${principal}"}.`);
      return 1;
    }
    if (!argv.includes("--write")) {
      console.log(`Would write: "${url}": ${JSON.stringify(pin)}  (add --write to save)`);
      return 0;
    }
    await writeFile(hocon, updated);
    console.log(`Wrote the pin to ${hocon}. Rebuild its network with build_network.mjs.`);
    return 0;
  }
}

export const rewrite = PinPeer.rewrite;

if (import.meta.url === `file://${process.argv[1]}`) {
  process.exitCode = await PinPeer.main(process.argv.slice(2));
}
