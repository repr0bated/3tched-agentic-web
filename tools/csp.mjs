#!/usr/bin/env node
// Writes a Content-Security-Policy into a site's or the desktop's index.html as a <meta>
// tag, built from that page's own config, so the policy follows the hostnames chosen in
// step 7. It also prints the same policy as a header line for a server that sends it.
//
//   node tools/csp.mjs sites/lab [--write]
//   node tools/csp.mjs sites/caller [--write]
//   node tools/csp.mjs desktop [--write]
//
// What the policy allows, and why:
//   script-src 'self'          no inline, third-party or eval'd script on the page
//   require-trusted-types-for  HTML goes through the runtime's one policy, agentify-website
//   connect-src                this origin, the site's routers, the BYOK providers the runtime
//                              offers, and each partner and identity origin it calls
//   frame-src                  this origin and each partner origin (their action bridges)
//   style-src 'unsafe-inline'  the runtime writes style attributes into its own markup
// The coded-tool worker has its own, stricter policy from the server (see RUN-STEP-7.md).
import { readFile, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";

/** The provider APIs the runtime's settings panel can send a visitor's own key to. */
export const BYOK_ORIGINS = [
  "https://api.openai.com",
  "https://api.anthropic.com",
  "https://openrouter.ai",
  "https://api.groq.com",
  "https://generativelanguage.googleapis.com",
  "https://otari.ai",
  "https://api.otari.ai",
  "https://eu.api.otari.ai",
];

const META_RE = /\s*<meta http-equiv="Content-Security-Policy"[^>]*>\n?/;

function originOf(url) {
  try {
    const parsed = new URL(url);
    return parsed.protocol === "https:" || parsed.protocol === "http:" ? parsed.origin : null;
  } catch {
    return null;
  }
}

function unique(list) {
  return [...new Set(list.filter(Boolean))].sort();
}

/**
 * Build the policy for one page.
 *
 * :param routers: Router URLs from the manifest.
 * :param peers: Origins the page calls and frames (partners).
 * :param identities: Origins the page only reads (doors of other identities).
 * :return: The policy as one header value.
 */
export function buildPolicy({ routers = [], peers = [], identities = [] }) {
  const peerOrigins = unique(peers.map(originOf));
  const connect = unique([...routers.map(originOf), ...BYOK_ORIGINS, ...peerOrigins, ...identities.map(originOf)]);
  return [
    "default-src 'self'",
    "script-src 'self'",
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data:",
    "font-src 'self'",
    `connect-src 'self' ${connect.join(" ")}`,
    `frame-src 'self'${peerOrigins.length ? " " + peerOrigins.join(" ") : ""}`,
    "worker-src 'self'",
    "object-src 'none'",
    "base-uri 'self'",
    "form-action 'self'",
    "require-trusted-types-for 'script'",
    "trusted-types agentify-website",
  ].join("; ");
}

/** Read the policy inputs for a site folder or the desktop folder. */
export async function inputsFor(dir) {
  const desktop = await readFile(join(dir, "desktop.json"), "utf8").then(JSON.parse, () => null);
  if (desktop) {
    const identities = [...desktop.identities.map((i) => i.base), desktop.clone && desktop.clone.base];
    const site = resolve(dir, desktop.conversation.site);
    const inner = await inputsFor(site);
    return { routers: inner.routers, peers: inner.peers, identities: identities.filter((b) => originOf(b)) };
  }
  const manifest = JSON.parse(await readFile(join(dir, "agent-manifest.json"), "utf8"));
  const router = manifest.llm_router || {};
  const peers = [...(manifest.allowed_peers || [])];
  for (const net of manifest.networks || []) {
    const hocon = await readFile(join(dir, net.hocon), "utf8").then(JSON.parse, () => null);
    for (const link of Object.keys((hocon && hocon.metadata && hocon.metadata.link_labels) || {})) {
      peers.push(link);
    }
  }
  return { routers: [router.base_url, router.byok_router], peers, identities: [] };
}

/** Put the policy into an HTML page, replacing any earlier one. */
export function withMeta(html, policy) {
  const tag = `  <meta http-equiv="Content-Security-Policy" content="${policy}">\n`;
  const cleaned = html.replace(META_RE, "\n");
  const anchor = cleaned.indexOf('<meta charset="utf-8">');
  if (anchor < 0) {
    throw new Error('The page has no <meta charset="utf-8"> to put the policy after.');
  }
  const end = cleaned.indexOf("\n", anchor) + 1;
  return cleaned.slice(0, end) + tag + cleaned.slice(end);
}

async function main(argv) {
  const [dir, flag] = argv;
  if (!dir) {
    console.error("usage: node tools/csp.mjs <site or desktop folder> [--write]");
    process.exit(2);
  }
  const policy = buildPolicy(await inputsFor(dir));
  console.log(`Content-Security-Policy: ${policy}`);
  if (flag === "--write") {
    for (const page of ["index.html", "verify.html"]) {
      const path = join(dir, page);
      const html = await readFile(path, "utf8").catch(() => null);
      if (html !== null) {
        await writeFile(path, withMeta(html, policy));
        console.error(`wrote ${path}`);
      }
    }
  }
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  await main(process.argv.slice(2));
}
