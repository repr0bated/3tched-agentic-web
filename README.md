# 3tched agentic web: the container is the identity

Entry for Cognizant's Open Agentic Web Challenge.

On the open agentic web any page can say "I". Here only a sealed container can. The
browser agent is the container's voice: the container signs each answer with its Ed25519
perspective key (bound to its WireGuard key), records it on its Keccak-256 chain, and the
page shows only what verifies. A restored older copy of the container, or one changed
byte, is refused in the browser.

## What the demo shows

Two identities on two HTTPS origins, each a sealed container behind its own site:

- **Harbor Fabrication** (`sites/caller`), a machine shop that buys calibration.
- **Northgate Calibration Lab** (`sites/lab`), which quotes and books it.

Harbor's agent finds the lab, the visitor approves the consent card (it names the lab's
principal and the first characters of its perspective key), and the lab's network runs
in the visitor's browser. The lab's quote comes back as a statement signed by the lab's
container. Harbor's page checks it against the lab key it pinned, the visitor accepts it
(Harbor's container signs the acceptance), and the lab books against that signed
acceptance in its own window. Every step is a signed line on one of the two chains.

The **Agent Desktop** (`desktop/`) shows it all at once:

| Panel | Shows |
| --- | --- |
| Identities | Each container's principal, WireGuard fingerprint, perspective key, issued identity and chain head, verified from genesis in this browser |
| Conversation | The Harbor assistant; an answer appears only once Harbor's container signs it |
| Discovery | Manifests fetched, consent decisions, refused identities |
| Chain | Both chains live, each link checked; save a signed transcript that verifies offline |
| Attack bench | Older export, one changed byte, unlisted origin, call cycle, over budget, invalid network: each must be refused |
| Spec checks | The MVP spec's section 6 checks, each passing only on what the page saw |

## How the identity works

A WireGuard key is X25519 and cannot sign, so each container creates an Ed25519
perspective key inside itself at genesis and binds it to its WireGuard key as event 1 of
its chain. The private key never leaves the container and moves with its export.

- **Speaking:** the runtime's final answer goes to the container's `speak` route. The
  container appends a chain event, signs the envelope and returns it. The page renders
  only a verified envelope; anything else shows as "not spoken by this identity".
- **Verifying:** Ed25519 with Web Crypto (or a plain-JavaScript check where the browser
  lacks it), the Keccak-256 link recomputed in JavaScript, and the head checked against
  the highest head this browser has witnessed.
- **Moving:** export, stop, import elsewhere, and the chain continues. A restored older
  export falls behind the witnessed head and is refused. Two live copies fork and the
  later one is refused.
- **Publishing:** each manifest carries an `x-3tched-identity` block; a partner pins the
  principal and perspective key in its network (`link_identities`).

The extension is specified in [`spec/x-3tched-identity.md`](spec/x-3tched-identity.md).

## How it meets the MVP spec

| Spec | Here |
| --- | --- |
| Manifest and two-agent HOCON network from an HTTPS host | `agent-manifest.json` and `*_desk.hocon` per site; each network has a front desk and an internal `identity_clerk` |
| Browser runtime | The agentify-website skill's runtime, with the changes listed in [PREEXISTING.md](PREEXISTING.md) |
| Grounded capability | Same-origin site actions: `get_identity`, `chain_head`, `quote_job`, `book_job`, `accept_quote`, `partners` |
| Peer from a second origin after consent | Harbor loads the lab's exact named network after the consent card; the lab's actions run through its own bridge |
| Private context | Nothing is forwarded to the lab unless a named field is allowed; the Spec checks panel shows it |
| Fail closed with visible errors | The attack bench, plus refusals for stale, forked, tampered and unpinned identities |
| Extension | `x-3tched-identity` (section 7 of the spec lists identity and signatures as extensions) |

## Layout

| Path | What it is |
| --- | --- |
| `spec/` | The identity extension |
| `verifier/` | The browser verifier: signatures, chain links, witness store, signed statements, transcripts. No dependencies. Copied into each site and the desktop |
| `sites/lab/`, `sites/caller/` | The two identity sites |
| `desktop/` | The Agent Desktop and the offline transcript checker |
| `perspective-check/` | A one-page check the container's door can serve |
| `tools/` | Pin a partner, publish an identity block, write each page's CSP, check the live sites from outside |
| `door-check/` | Builds the door's routes as a small local server for the tests (needs an `odbus-verified` checkout next to this repo) |
| `vectors.json` | Test vectors from the Rust side |
| `RUN-STEP-*.md` | Commands for the steps that run on the server |

Container side: [repr0bated/odbus-verified](https://github.com/repr0bated/odbus-verified),
`op-identity::perspective` and `op-grpc-bridge::perspective_door`.

## Tests

```sh
(cd door-check && cargo build --bin spike_door)
export SPIKE_DOOR=$PWD/door-check/target/debug/spike_door
node --test sites/lab/tests/*.test.mjs sites/caller/tests/*.test.mjs \
  verifier/test/*.mjs desktop/tests/*.mjs tools/tools.test.mjs
```

The tests run the real runtime and the real door routes. Without `SPIKE_DOOR` the tests
that need a door are skipped.

## License

The runtime under `sites/*/runtime/` is from Cognizant's agentic-web repository (Apache
License 2.0); our changes to it are listed in [PREEXISTING.md](PREEXISTING.md).

## Compliant CMS and dual-chain proof

`accountability/` (also under `sites/lab/`, `sites/caller/` and `desktop/`) lets a visitor
pick one of eight business templates taken from the Google Drive folder
`3tched-Agent-Schemas` and generate its compliant CMS: the native CMS plugin's typed
`BusinessDefinition`, the CozoScript that stores it, and the schema-rendered UI spec. The
same page checks a dual-chain receipt: the private Keccak-256 receipt chain and its signed
statements, against the public commitments in `web3/` (`EtchedAnchor`, `HireContract`,
`EtchedRecord`). The check is read-only and works offline from the receipt, or against a
live JSON-RPC endpoint. No wallet and no gas.

The sites offer the same as read actions: `list_cms_templates`, `generate_compliant_cms`
and `dual_chain_proof`.

Deployment as a subsidiary container: [SUBSIDIARY-DEPLOY.md](SUBSIDIARY-DEPLOY.md).
