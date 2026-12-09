# 3tched agentic web

Entry for Cognizant's Open Agentic Web Challenge. On the open agentic web any page can say
"I"; here only a sealed container can. The browser agent is the container's voice: the
container signs each answer with its Ed25519 perspective key (bound to its WireGuard key),
records it on its Keccak-256 chain, and the page shows only what verifies.

| Path | What it is |
| --- | --- |
| `spec/x-3tched-identity.md` | The identity extension (draft v1) |
| `verifier/` | Browser verifier: Ed25519 via Web Crypto, Keccak-256 chain links, no dependencies; `identity.js` adds the witness store and refuses stale copies and forks |
| `perspective-check/` | Page the container's door serves to verify a line it signed, in a real browser |
| `sites/lab/` | The lab identity site (agentified with the agentify-website skill) |
| `tools/` | Browser checks (Playwright) and a Node runner for the check page |
| `door-check/` | Compiles and tests the door routes outside the bridge build |
| `vectors.json` | Test vectors from the Rust implementation (fixed TEST seed) |
| `RUN-STEP-*.md` | Commands for the steps that run on the server |

Container side: repr0bated/odbus-verified, `op-identity::perspective` and
`op-grpc-bridge::perspective_door`.

Run the verifier tests: `cd verifier && node --test`.
