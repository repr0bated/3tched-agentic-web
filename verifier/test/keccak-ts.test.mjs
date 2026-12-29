// Proves subsidiary's ui/src/lib/web3/keccak.ts (Kiroween work) against Rust's sha3::Keccak256
// on the vectors printed by odbus-verified's perspective_vectors example.
// Run: node --test test/keccak-ts.test.mjs  (SUBSIDIARY points at a subsidiary checkout)
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { readFile, writeFile, mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, test } from "node:test";

const subsidiary = process.env.SUBSIDIARY || "/home/claude/subsidiary";
const vectors = JSON.parse(await readFile(new URL("../../vectors.json", import.meta.url), "utf8"));
// Node strips TypeScript types; the one import in keccak.ts is a type import, so copy it
// alone into a temp folder with a stub for './client'.
// The subsidiary checkout is not part of this repository, so skip (rather than fail)
// when it is not there. Point SUBSIDIARY at one to run the comparison.
const source = join(subsidiary, "ui/src/lib/web3/keccak.ts");
const dir = await mkdtemp(join(tmpdir(), "keccak-ts-"));
await writeFile(join(dir, "keccak.ts"), existsSync(source) ? await readFile(source, "utf8") : "export const keccak256 = () => '';\n");
await writeFile(join(dir, "client.ts"), "export type Hex = `0x${string}`;\n");

describe("keccak.ts against Rust", { skip: existsSync(source) ? false : "no subsidiary checkout: " + source + " (set SUBSIDIARY)" }, async () => {
  const { keccak256 } = await import(join(dir, "keccak.ts"));
  test("keccak.ts matches Rust on the string vectors", () => {
    for (const v of vectors.keccak_strings) {
      assert.equal(keccak256(v.input), `0x${v.keccak256}`, JSON.stringify(v.input).slice(0, 40));
    }
  });

  test("keccak.ts matches Rust's event hash on every chain event", () => {
    for (const e of vectors.events) {
      assert.equal(keccak256(e.canonical), `0x${e.event_hash}`, `event ${e.event_id}`);
    }
  });

  test("keccak.ts matches Rust's text hash on every spoken answer", () => {
    for (const s of vectors.speeches) {
      assert.equal(keccak256(s.text), `0x${s.envelope.text_hash}`);
    }
  });
});
