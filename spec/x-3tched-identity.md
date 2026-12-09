# x-3tched-identity: a first-person identity extension for agentic sites

Version 1 draft, December 2026. An extension under section 7 of the Minimum Viable
Specification for a Worldwide Agentic Web (profile 0.3). It changes nothing in the
minimum profile: a runtime that ignores it still loads the site.

## 1. Purpose

On the open agentic web any page can say "I". This extension lets a site's front agent
speak for a **container identity**: a sealed container that holds the keys, signs every
answer it stands behind and records it on its own hash chain before the page shows it. A
caller can then tell which identity said what, refuse anything unsigned or altered, and
refuse a stale copy of the identity.

Key words MUST, SHOULD and MAY are used as in RFC 2119.

## 2. Terms

- **Identity:** one container. Its WireGuard key (X25519) names it on the network.
- **Principal:** the identity's short name, printable ASCII (for example `lab`).
- **Perspective key:** an Ed25519 key created inside the container. The secret never
  leaves the container except inside its sealed export. "Perspective" means the key signs
  what the identity says from its own point of view; it has nothing to do with speech.
- **Binding:** the perspective key's signed statement that it speaks for the identity
  holding a WireGuard key.
- **Envelope:** one signed answer.
- **Chain:** the identity's append-only event log, each event linked to the one before
  by Keccak-256.
- **Head:** the chain's last event (sequence number and hash).
- **Witness:** a party (a browser, or a peer identity) that has seen a head and keeps the
  highest one it saw.

## 3. Encodings

| Value | Encoding |
| --- | --- |
| Ed25519 public key, signature | base64url without padding (32 and 64 bytes) |
| WireGuard public key | standard base64 with padding, 32 bytes (as `wg` prints it) |
| Keccak-256 values | lowercase hex, 64 characters, no `0x` |
| Times | RFC 3339 UTC, whole seconds, `Z` suffix |

Keccak-256 is the original Keccak padding (as Ethereum uses), not SHA3-256.

## 4. Binding

```json
{
  "v": "3tched-perspective-binding/1",
  "principal": "lab",
  "wg_public_key": "<standard base64>",
  "perspective_key": "<base64url>",
  "sig": "<base64url>"
}
```

- Every string field except `sig` MUST be printable ASCII (bytes 0x20 to 0x7E).
- `sig` is Ed25519 by `perspective_key` over the **binding signing bytes**: the object
  without `sig`, serialised as compact JSON (no spaces) with the fields in the order
  `v, principal, wg_public_key, perspective_key`. Because every field is printable ASCII,
  `JSON.stringify` over that field order yields the same bytes in a browser.
- Verifiers MUST use strict Ed25519 verification (reject small-order keys and
  non-canonical signatures), as Web Crypto does.
- The binding MUST be recorded as the identity's first chain event after genesis (see 6)
  and SHOULD be carried in the identity's IID1 envelope.

## 5. Envelope

```json
{
  "v": "3tched-perspective/1",
  "principal": "lab",
  "perspective_key": "<base64url>",
  "network": "https://lab.example/lab_desk",
  "seq": 412,
  "prev": "<keccak-256 hex>",
  "text_hash": "<keccak-256 hex of the answer's UTF-8 bytes>",
  "at": "2026-12-20T15:04:05Z",
  "sig": "<base64url>"
}
```

- `seq` is the `event_id` of the chain event that recorded the answer, and `prev` is that
  event's `prev_hash`.
- `text_hash` is Keccak-256 over the answer's UTF-8 bytes. The answer itself travels
  beside the envelope and may hold any Unicode.
- All string fields except `sig` MUST be printable ASCII.
- `sig` is Ed25519 over the **envelope signing bytes**: compact JSON of every field
  except `sig`, in the order `v, principal, perspective_key, network, seq, prev,
  text_hash, at`.
- The container MUST record the chain event first and sign second, so no envelope exists
  for an answer the chain lacks.

## 6. Chain events

Each event carries `event_id`, `prev_hash`, `event_hash` and its **canonical bytes**: the
exact UTF-8 string the container hashed. `event_hash` is Keccak-256 of the canonical
bytes. The first event's `prev_hash` is Keccak-256 of the ASCII bytes `genesis`.

The canonical bytes are a JSON object. A verifier MUST hash them exactly as given and
read `event_id`, `prev_hash`, `actor_id` and `input_payload` back out of them; it MUST
NOT rebuild or re-canonicalise them.

A speak event has `actor_id` equal to the principal and `input_payload`:

```json
{ "network": "<the envelope's network>", "perspective_key": "<base64url>", "text_hash": "<hex>" }
```

A bind event's `input_payload` holds the binding's `perspective_key`, `wg_public_key`
and `sig`.

## 7. Endpoints

Same-origin routes on the identity's own door. They MUST refuse any request carrying
identity metadata (an `Authorization` header or the container's identity headers): the
container is the identity, and a caller can never choose who it runs as.

| Route | Returns |
| --- | --- |
| `GET /api/perspective` | `{principal, network, binding, issued, events: [{event_id, prev_hash, event_hash, canonical}]}`, every event from genesis; `issued` is the verified issued identity, or `null` (section 10) |
| `GET /api/perspective/head` | `{principal, perspective_key, seq, hash}`: the last event |
| `GET /api/perspective/events?after=N` | `{head, events}`: up to 256 events with `event_id > N`, in order |
| `GET /api/perspective/stream?after=N` | Server-sent events: each event after N as a `chain` message (data is one entry of `events`), then each new one as it is recorded. A client that falls behind gets a `lagged` message with `{after}` and reconnects from there |
| `POST /api/perspective/speak` with `{"text": "..."}` | `{envelope, event}`; the event is the one the envelope names |

## 7a. The perspective chain

Each identity keeps its own perspective chain, separate from the container's private
operations ledger, so publishing it reveals only bindings and spoken lines.

- **Genesis.** On the first start with no chain, the container creates its perspective
  key inside itself (unless one is already present) and records the binding as event 1.
  The private key is stored with owner-only access and is never served.
- **Durability.** Every event is written and synced before the answer is signed, so a
  signed answer always names an event that survives a restart.
- **Start-up refusal.** The container MUST NOT serve these routes when the stored chain
  fails to verify (any changed byte, gap or reordering), when the chain exists but its
  key is gone, or when the key, principal, network or WireGuard key differ from what
  event 1 bound. A new identity is never started over an old chain.
- **One writer.** Only one process may hold a chain open for writing.

## 8. Manifest block

A site that speaks for an identity adds `x-3tched-identity` to its `agent-manifest.json`
network entry. Runtimes that do not know the block ignore it.

```json
"x-3tched-identity": {
  "v": 1,
  "principal": "lab",
  "binding": { "...": "the binding from section 4" },
  "wg_fingerprint": "<keccak-256 hex of the 32 WireGuard key bytes>",
  "perspective_url": "/api/perspective",
  "speak_url": "/api/perspective/speak",
  "iid1": "<IID1 envelope, optional>"
}
```

The consent card for a peer SHOULD show the principal and the first 8 characters of the
perspective key, so the person consents to a named identity, not only an origin.

A site that links to a peer identity pins it in its network config, keyed like
`link_labels`:

```json
"link_identities": {
  "https://lab.example/lab_desk": { "principal": "lab", "perspective_key": "<base64url key>" }
}
```

The consent card shows the pinned identity before any contact. Once the person consents
and the peer's manifest loads, the call is skipped unless the peer network's block
publishes that same principal and perspective key. A peer's own reads (`get_identity`
through its action bridge) verify on the peer's origin, with that origin's witness.

## 9. Verifying an answer

A caller shows an answer as spoken by an identity only when all of these hold:

1. The binding from the identity's manifest verifies (section 4).
2. The envelope's `perspective_key` and `principal` equal the binding's.
3. The envelope signature verifies over its signing bytes (section 5).
4. Keccak-256 of the answer text equals `text_hash`.
5. The chain event with `event_id == seq` exists, its canonical bytes hash to its
   `event_hash`, it links to the head the caller saw before (or to genesis), and it
   records the same `text_hash`, `perspective_key`, `network` and principal.
6. `seq` is not below the highest head this caller has witnessed for the principal
   (section 10).

Anything else MUST be shown as "not spoken by this identity", with the reason. Checks
1 to 4 need no server: a saved transcript of envelopes and texts verifies offline.

## 10. Witnessing and stale copies

- A browser witness keeps, per principal and perspective key, the highest `(seq, hash)`
  it has verified, in origin-scoped storage.
- An answer whose chain is behind the witnessed head is a **stale copy** and MUST be
  refused.
- Two different hashes at the same `seq` are a **fork**. The first one witnessed stands;
  the other MUST be refused.
- A longer chain that does not hold the witnessed `(seq, hash)` rewrote history, and is a
  fork too.
- On first contact the witness verifies the whole chain from genesis, and its first event
  MUST be the `bind` event recording the binding the identity publishes. After that it
  fetches only the events after its witnessed head and checks they link to it.
- A chain whose last event is a handoff is shown as moved, not as speaking.
- When two identities talk, each SHOULD record the other's head in its own chain, so any
  later peer can catch a rollback.

A page that speaks for an identity shows a final answer only after the identity signed
that exact text, the envelope verified against the binding, and the event that recorded
it verified on a chain extending the witnessed head. Otherwise it shows "Not spoken by this
identity" and the reason (`verifier/identity.js`, `sites/lab/runtime/ui.js`).

Moving an identity is allowed, and the chain records it:

- **Export** records an `export` event (a handoff) as the chain's last event, with `{"to": "<host label>"}`.
  A chain whose last event is a handoff MUST NOT speak.
- **Import** on the named host records an `import` event with `{"host": "<host label>"}`
  right after the handoff, and the identity speaks again from there. A chain that was
  never exported MUST NOT be imported, because the original may still be live.
- An old copy that resumes anyway either sits behind the witnessed head (a stale copy) or
  writes a different event at a sequence witnesses already hold (a fork), and witnesses
  refuse it.

At bring-up, when the container holds its decoy-issued identity (IID1), it MUST verify for
exactly the WireGuard key in the binding, and an installed SID1 MUST be that same
identity, or the identity does not speak. `GET /api/perspective` reports the verified
issued identity as `issued` (`null` when the container holds none).

## 11. Status of this draft

| Part | State |
| --- | --- |
| Binding, envelope, chain events, the two routes, checks 1 to 5 | Implemented and tested (step 2): odbus-verified `op-identity::perspective`, `op-grpc-bridge::perspective_door`, `verifier/verify.js` |
| Persistent perspective chain, key created at genesis, start-up refusals, head route, events and stream with `after` (sections 7, 7a) | Implemented and tested (step 5) |
| Witness store, stale-copy and fork refusal (check 6), signed-only answers in the lab site | Implemented and tested (step 8): `verifier/identity.js`, `sites/lab` |
| Pinned peer identity on the consent card and checked against the peer's manifest; verified reads through the partner's bridge | Implemented and tested (step 8) |
| Handoff on export, import only on the named host, issued-identity check at bring-up (section 10) | Implemented and tested (step 6) |
| Manifest block in a live site | Step 7 |

## 12. Test vectors

`vectors.json` in the build holds a binding, six chain events (bind plus five spoken
answers, including Unicode, an empty answer and one longer than a Keccak block) and
Keccak-256 values for edge-length strings, all produced by the Rust implementation from a
fixed TEST seed. Never use that seed for a real identity.
