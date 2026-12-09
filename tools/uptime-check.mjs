#!/usr/bin/env node
// Checks that the live entry still works the way a judge's browser needs it to, from
// outside: each site's public files with their headers, each identity verified from
// genesis, and no head older than one this check saw before. Exits 1 on any failure, so
// cron or a monitor can alert on it.
//
//   node tools/uptime-check.mjs desktop/desktop.json [--state uptime-state.json]
//
// It reads the identities and the clone host from desktop.json. Each identity's base is
// both its site and its door. The clone host must be REFUSED as stale once the witness
// state holds the lab's current head, so it is checked last.
import { readFile, writeFile } from "node:fs/promises";
import { pathToFileURL } from "node:url";
import { IdentityClient, WitnessStore } from "../verifier/identity.js";

const PUBLIC_FILES = ["agent-manifest.json", "links.json", "agent-mcp.json"];

/** A witness store kept in a JSON file between runs. */
class FileStorage {
  constructor(data = {}) {
    this.data = data;
  }

  getItem(key) {
    return key in this.data ? this.data[key] : null;
  }

  setItem(key, value) {
    this.data[key] = String(value);
  }

  removeItem(key) {
    delete this.data[key];
  }
}

async function get(url, fetcher) {
  const response = await fetcher(url, { cache: "no-store", redirect: "manual" });
  return { status: response.status, headers: response.headers, text: await response.text() };
}

/**
 * Check one site's public files.
 *
 * :param base: The site's base URL, ending in "/".
 * :param fetcher: fetch.
 * :return: A list of {ok, what, detail}.
 */
export async function checkSite(base, fetcher = fetch) {
  const results = [];
  let manifest = null;
  for (const name of PUBLIC_FILES) {
    const url = new URL(name, base).href;
    try {
      const reply = await get(url, fetcher);
      const cors = reply.headers.get("access-control-allow-origin");
      const ok = reply.status === 200 && cors === "*";
      results.push({ ok, what: name, detail: ok ? "200, open to other sites" : `status ${reply.status}, Access-Control-Allow-Origin ${cors || "missing"}` });
      if (name === "agent-manifest.json" && reply.status === 200) {
        manifest = JSON.parse(reply.text);
      }
    } catch (error) {
      results.push({ ok: false, what: name, detail: error.message });
    }
  }
  if (manifest) {
    for (const net of manifest.networks || []) {
      const url = new URL(net.hocon, base).href;
      try {
        const reply = await get(url, fetcher);
        const tools = reply.status === 200 ? (JSON.parse(reply.text).tools || []).length : 0;
        const ok = reply.status === 200 && reply.headers.get("access-control-allow-origin") === "*" && tools >= 2;
        results.push({ ok, what: `${net.name} network`, detail: ok ? `${tools} agents` : `status ${reply.status}, ${tools} agents` });
      } catch (error) {
        results.push({ ok: false, what: `${net.name} network`, detail: error.message });
      }
    }
  }
  try {
    const worker = await get(new URL("runtime/sandbox-worker.js", base).href, fetcher);
    const csp = worker.headers.get("content-security-policy") || "";
    const ok = worker.status === 200 && /default-src 'none'/.test(csp) && /connect-src 'none'/.test(csp);
    results.push({ ok, what: "coded-tool worker policy", detail: ok ? "locked down" : `status ${worker.status}, policy ${csp || "missing"}` });
  } catch (error) {
    results.push({ ok: false, what: "coded-tool worker policy", detail: error.message });
  }
  try {
    const bridge = await get(new URL("bridge/action-bridge.html", base).href, fetcher);
    const blocked = bridge.headers.get("x-frame-options") || /frame-ancestors/.test(bridge.headers.get("content-security-policy") || "");
    const ok = bridge.status === 200 && !blocked;
    results.push({ ok, what: "action bridge", detail: ok ? "frameable by partners" : `status ${bridge.status}${blocked ? ", framing blocked" : ""}` });
  } catch (error) {
    results.push({ ok: false, what: "action bridge", detail: error.message });
  }
  return results;
}

/**
 * Verify one identity from genesis against the shared witness.
 *
 * :return: {ok, what, detail}.
 */
export async function checkIdentity(entry, witness, fetcher = fetch) {
  const client = new IdentityClient(entry.base, { principal: entry.principal, witness, fetch: fetcher });
  const loaded = await client.load();
  return loaded.ok
    ? { ok: true, what: `${entry.principal} identity`, detail: `verified from genesis to event ${loaded.head.seq}` }
    : { ok: false, what: `${entry.principal} identity`, detail: loaded.reason };
}

/** The clone host passes when it is refused as stale or forked. */
export async function checkClone(clone, witness, fetcher = fetch) {
  const client = new IdentityClient(clone.base, { principal: clone.principal, witness, fetch: fetcher });
  const loaded = await client.load();
  if (loaded.ok) {
    return { ok: false, what: "clone host", detail: `verified at event ${loaded.head.seq}: it should be refused as an older copy` };
  }
  const refused = loaded.kind === "stale" || loaded.kind === "fork";
  return { ok: refused, what: "clone host", detail: refused ? `refused: ${loaded.reason}` : `could not be checked: ${loaded.reason}` };
}

/** Run every check in a desktop.json. */
export async function run(config, { storage = new FileStorage(), fetcher = fetch, origin } = {}) {
  const witness = new WitnessStore(storage);
  const results = [];
  for (const entry of config.identities) {
    const base = new URL(entry.base, origin).href;
    results.push(...(await checkSite(base, fetcher)).map((r) => ({ ...r, what: `${new URL(base).host} ${r.what}` })));
    results.push(await checkIdentity({ ...entry, base }, witness, fetcher));
  }
  if (config.clone) {
    results.push(await checkClone({ ...config.clone, base: new URL(config.clone.base, origin).href }, witness, fetcher));
  }
  return results;
}

async function main(argv) {
  const [path, ...rest] = argv;
  if (!path) {
    console.error("usage: node tools/uptime-check.mjs <desktop.json> [--state file] [--origin https://caller.host/]");
    process.exit(2);
  }
  const statePath = rest.includes("--state") ? rest[rest.indexOf("--state") + 1] : null;
  const origin = rest.includes("--origin") ? rest[rest.indexOf("--origin") + 1] : undefined;
  const config = JSON.parse(await readFile(path, "utf8"));
  const saved = statePath ? await readFile(statePath, "utf8").then(JSON.parse, () => ({})) : {};
  const storage = new FileStorage(saved);
  const results = await run(config, { storage, origin });
  if (statePath) {
    await writeFile(statePath, JSON.stringify(storage.data, null, 2));
  }
  for (const r of results) {
    console.log(`${r.ok ? "ok  " : "FAIL"} ${r.what}: ${r.detail}`);
  }
  const failed = results.filter((r) => !r.ok).length;
  console.log(failed ? `${failed} of ${results.length} checks failed.` : `All ${results.length} checks passed.`);
  process.exit(failed ? 1 : 0);
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  await main(process.argv.slice(2));
}
