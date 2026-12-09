# What was built for this entry, and what existed before

The challenge allows earlier work if it was significantly updated during the challenge
and explained. The challenge period starts Nov 11, 2026.

## Built during the challenge (Dec 2026)

Everything in this repository is new. Its first commit is Dec 9, 2026.

- The `x-3tched-identity` extension (`spec/`).
- The browser verifier (`verifier/`): Ed25519 with a plain-JavaScript fallback, Keccak-256
  chain links, the witness store that refuses stale copies and forks, signed quotes,
  acceptances and bookings, and offline transcripts.
- The two identity sites (`sites/lab`, `sites/caller`): networks, manifests, site
  actions, bridges, pages and their tests.
- The Agent Desktop (`desktop/`), its attack bench and its spec checks panel.
- The tools (`tools/`) and the door test harness (`door-check/`).

In [repr0bated/odbus-verified](https://github.com/repr0bated/odbus-verified), new on
Dec 9, 2026:

- `crates/op-identity/src/perspective.rs`: the perspective key, its binding to the
  WireGuard key, and signed answers (commit 8524dbb).
- `crates/op-grpc-bridge/src/perspective_door.rs`: the door's perspective routes, the
  on-disk chain, export and import behind the bring-up gate, and the speak limit
  (commit fdab037, then further commits on the same file).

## Existed before, and used here

| Piece | Where | How this entry uses it |
| --- | --- | --- |
| SID1 sealed identity, IID1 issued identity | odbus-verified `op-identity` | The bring-up gate checks the container's issued identity before it speaks |
| Keccak-256 event chain | odbus-verified `op-state-store` `event_chain.rs` | Each identity's chain of bindings, answers and handoffs |
| Containers from a sealed seed | odbus-verified `op-container` | Each identity runs in one |
| The agentify-website skill and its browser runtime | Cognizant's agentic-web repository (compared at 349b090) | Builds each site's network and runs it in the browser |

[check] These odbus-verified pieces were written before Nov 11; the repository's history
starts with an import on Dec 6, 2026 (4b1983e), so its log does not show their dates.

Work from the Kiroween hackathon (subsidiary's `keccak.ts`, the door and 3tchedFS path,
EtchedAnchor) was never run end to end. This entry does not depend on it: the browser
Keccak-256 in `verifier/keccak.js` is checked against Rust on every test event
(`vectors.json`), and the perspective routes are new.

## Changes to the agentify-website runtime

The runtime under `sites/*/runtime/` is Cognizant's (Apache License 2.0). Four files
differ from the skill's copy; each change is marked `3tched edit` in the code.

- `ui.js`: a final answer shows only after the site's identity signs it
  (`engine.speakAnswer`); a refused answer shows "Not spoken by this identity" and hides
  its widgets. The consent card shows the partner's principal and the first 8 characters
  of its perspective key. Signed statements show as verified or refused under the answer.
- `runner.js`: reads a network's `link_identities` pin, and refuses a partner whose
  manifest does not publish the same principal and perspective key
  (`peerIdentityRefusal`). Hands signed statements to the page's hooks.
- `engine.js`: passes `statementHooks` and `verifyStatement` from the page to every agent.
- `README.md`: documents the above.
