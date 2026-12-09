#!/usr/bin/env node
// Publish a site's identity in its agent-manifest.json (step 7), so partners that pin it
// can check it before calling (spec/x-3tched-identity.md section 8).
// Reads the site's own door, verifies its binding and chain from genesis with the
// repository's verifier, and writes the x-3tched-identity block into the network entry.
//
//   node tools/publish-identity.mjs <manifest> <network> <door base> <principal> [--write]
//
// Example:
//   node tools/publish-identity.mjs sites/lab/agent-manifest.json lab_desk \
//     https://lab.agents.3tched.com/ lab --write
import { readFile, writeFile } from "node:fs/promises";
import { IdentityClient, WitnessStore } from "../verifier/identity.js";

/** Command-line entry point. */
class PublishIdentity {
  static usage() {
    return "usage: node tools/publish-identity.mjs <manifest> <network> <door base> <principal> [--write]";
  }

  /**
   * The manifest block for a verified load.
   *
   * :param loaded: IdentityClient.load()'s result.
   * :return: The x-3tched-identity block.
   */
  static block(loaded) {
    const block = {
      v: 1,
      principal: loaded.binding.principal,
      binding: loaded.binding,
      wg_fingerprint: loaded.wgFingerprint,
      perspective_url: "/api/perspective",
      speak_url: "/api/perspective/speak",
    };
    if (loaded.issued) {
      block.iid1 = loaded.issued;
    }
    return block;
  }

  static async main(argv) {
    const [path, network, base, principal] = argv.filter((a) => !a.startsWith("--"));
    if (!path || !network || !base || !principal) {
      console.error(PublishIdentity.usage());
      return 2;
    }
    const loaded = await new IdentityClient(base, { principal, witness: new WitnessStore() }).load();
    if (!loaded.ok) {
      console.error(`Not published: ${loaded.reason}`);
      return 1;
    }
    const manifest = JSON.parse(await readFile(path, "utf8"));
    const entry = manifest.networks?.find((n) => n.name === network);
    if (!entry) {
      console.error(`${path} has no network named ${network}.`);
      return 1;
    }
    entry["x-3tched-identity"] = PublishIdentity.block(loaded);
    console.log(`Verified ${principal} at ${base}: chain from genesis to event ${loaded.head.seq}.`);
    console.log(`Perspective key: ${loaded.binding.perspective_key}`);
    if (!argv.includes("--write")) {
      console.log(JSON.stringify({ "x-3tched-identity": entry["x-3tched-identity"] }, null, 2));
      console.log("(add --write to save)");
      return 0;
    }
    await writeFile(path, `${JSON.stringify(manifest, null, 2)}\n`);
    console.log(`Wrote x-3tched-identity to ${path}.`);
    return 0;
  }
}

export const block = PublishIdentity.block;

if (import.meta.url === `file://${process.argv[1]}`) {
  process.exitCode = await PublishIdentity.main(process.argv.slice(2));
}
