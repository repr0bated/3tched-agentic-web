# Devpost description (draft)

Draft text for the Devpost submission form. Lines marked **[check]** are facts Jeremy
confirms or fills in before submitting; delete each marker once confirmed. Nothing here
has been submitted.

---

## Tagline

On the open agentic web any page can say "I". Here only a sealed container can, and the
browser checks it.

## Inspiration

Agentic websites let a page's agents talk to agents on other origins. The spec covers
how they find each other, how a visitor consents, and what context may cross. It leaves
one question open on purpose: when an agent on another origin answers, who said it, and
can that be checked later? A domain name says where an answer came from, not which
system produced it, and a copied site can answer with the same words.

op-dbus already runs each workload as a sealed container with its own WireGuard key and
an append-only Keccak-256 event chain. We wanted the container to be the identity, and
the browser agent to be that container's voice.

## What it does

Two identities, each a sealed container behind its own HTTPS site:

- **Harbor Fabrication**, a machine shop that needs a gauge calibrated.
- **Northgate Calibration Lab**, which quotes and books the work.

A visitor talks to Harbor's assistant. Harbor's agent finds the lab from its manifest and
shows a consent card naming the lab's principal and the start of its perspective key.
After the visitor approves, the lab's agent network runs in the visitor's browser. The
lab's quote comes back signed by the lab's container. Harbor's page checks it against
the key it pinned. When the visitor accepts, Harbor's container signs the acceptance, and
the lab books against that signed acceptance in its own window. Every step is a signed
line on one of the two chains.

The page only shows what verifies. An answer appears once the container has signed it;
anything else shows as "not spoken by this identity". A restored older copy of a
container, or one changed byte, is refused in the browser.

The **Agent Desktop** shows the whole run at once:

- **Identities:** each container's principal, WireGuard fingerprint, perspective key and
  chain head, verified from genesis in the visitor's browser.
- **Chain:** both chains live, each link checked, with a signed transcript the visitor
  can save and check offline.
- **Attack bench:** older export, one changed byte, unlisted origin, call cycle, over
  budget and invalid network. Each one has to be refused, and the page shows the refusal.
- **Spec checks:** the MVP spec's section 6 checks, each turning green only on what the
  page actually saw.

## How we built it

- **Perspective key.** A WireGuard key is X25519 and cannot sign. At genesis the
  container creates an Ed25519 key inside itself and binds it to its WireGuard key as
  event 1 of its chain. The private key never leaves the container and moves with its
  export.
- **Speaking.** The runtime's final answer goes to the container's `speak` route
  (op-grpc-bridge, Rust). The container appends a chain event, signs the envelope and
  returns it. The route is rate limited and refuses with a retry time when overused.
- **Verifying.** A dependency-free JavaScript verifier: Ed25519 through Web Crypto, with a
  plain-JavaScript fallback for browsers that lack it, Keccak-256 links recomputed in
  the page, and a witness store that keeps the highest head this browser has seen. A
  stale head is a restored export; two heads at the same height are a fork.
- **Publishing.** Each site's manifest carries an `x-3tched-identity` block. The partner
  pins the principal and perspective key in its network (`link_identities`). The
  extension is written up as a short spec in the repo.
- **Runtime.** The agentify-website skill's browser runtime, with small marked changes so
  each answer is spoken through the container and each step is traced. Each network has
  a front desk and an internal `identity_clerk` agent; the lab's actions are grounded in
  same-origin site actions (`get_identity`, `chain_head`, `quote_job`, `book_job`).
- **Hardening.** Each page has a strict Content Security Policy generated from its own
  config (only its own model router and pinned partners), Trusted Types, and a sandboxed
  worker with no network access. An uptime check runs from outside and also confirms a
  stale clone is still refused.
- **Bring your own key.** Visitors can use their own model key; it stays in their
  browser and is never sent to either container. **[check]** default model provider for visitors
  without a key (step 9 still open).

## Challenges we ran into

- Getting a signature into a system whose network key cannot sign, without a second
  key that could drift from the first. The binding event at genesis solved it: the
  chain itself says which perspective key belongs to which WireGuard key.
- Telling "an older honest copy" from "a live fork" in a browser with no server of its
  own. The witness store treats them differently and the attack bench shows both.
- Keeping private context private across origins. Nothing reaches the lab unless a
  named field is allowed, and the Spec checks panel shows which fields crossed.
- Ed25519 in Web Crypto is not in every browser yet, so the verifier carries its own
  check and uses it only when the browser can't.

## Accomplishments that we're proud of

- The answer on screen is the container's answer, and anyone can check that from the
  page or from a saved transcript, offline.
- The same Keccak-256 chain verifies byte for byte in Rust and in the browser, against
  shared test vectors.
- Every refusal on the attack bench is a real refusal by the same code the demo uses.

## What we learned

**[check]** a sentence or two in Jeremy's own words.

## What's next for 3tched agentic web

- Propose `x-3tched-identity` as an identity extension to the agentic web spec.
- Let any op-dbus container publish an agentic site with its identity already wired in.
- Third-party witnesses, so a visitor's browser isn't the only one keeping the highest
  head.

## Built with

Rust, JavaScript, Web Crypto, Ed25519, Keccak-256, WireGuard, HOCON,
agentify-website runtime, op-dbus, Cloudflare Tunnel **[check]**

## Links

- Agent Desktop: **[check]** URL after step 7
- Harbor Fabrication: **[check]** URL after step 7
- Northgate Calibration Lab: **[check]** URL after step 7 (placeholder lab.agents.3tched.com)
- Code: **[check]** repo is private; decide whether judges get access or a public copy
- Video: **[check]** YouTube link after step 14 (under 2 minutes, narrated by Jeremy)

## Existing work

op-dbus, its container identity (SID1/IID1), event chain and op-container existed before
the submission period. Everything in this repository, the perspective key and the
container's `speak` route are new since Nov 11. [PREEXISTING.md](PREEXISTING.md) lists
both sides. **[check]** confirm the dates in PREEXISTING.md.
