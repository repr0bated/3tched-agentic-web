// Runs perspective-check/check.js in Node (no browser) against a server, with a tiny DOM
// stand-in, to test the page's logic before the real browser run on the container.
// Usage: node check-page-node.mjs <base URL>
const base = process.argv[2];
const nodes = new Map();
function el(id) {
  if (!nodes.has(id)) nodes.set(id, { id, dataset: { status: "running" }, textContent: "", children: [], append(c) { this.children.push(c); } });
  return nodes.get(id);
}
globalThis.document = { getElementById: el, createElement: () => ({ className: "", textContent: "" }) };
const realFetch = globalThis.fetch;
globalThis.fetch = (path, init) => realFetch(new URL(path, base), init);
await import("../perspective-check/check.js");
const result = el("result");
for (let i = 0; i < 100 && result.dataset.status === "running"; i++) await new Promise((r) => setTimeout(r, 50));
for (const item of el("checks").children) console.log(item.className.padEnd(4), item.textContent);
console.log(result.dataset.status, "-", result.textContent);
process.exit(result.dataset.status === "pass" ? 0 : 1);
