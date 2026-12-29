# Deploying this entry as a 3tched subsidiary

Jeremy's direction (Dec 29, 2026): run the agentic-web entry as a provisioned 3tched
subsidiary, so it gets its own identity, its own door, and the default schema-rendered UI.
Nothing here has been provisioned yet. This is the plan, written against
`3tched-com/malcovich` `deploy/provisioning/README.md` ("LXD subsidiary from the golden
snapshot"), `30-provision-container.sh --subsidiary`, `31-provision-subsidiary.sh`,
`32-install-perspective.sh`, and the specs `.kiro/specs/provisioning-system-subsidiary`
and `.kiro/specs/subsidiary-container`.

## One subsidiary per identity

| Role | Subsidiary name | Principal | Serves |
| --- | --- | --- | --- |
| Lab | `oaw-lab` | `lab` | `sites/lab/` at `/`, its door's `/api/perspective` on the same origin |
| Caller and desktop | `oaw-caller` | `caller` | `sites/caller/` at `/`, `desktop/` at `/desktop/` |
| Clone (step 12) | `oaw-clone` | `lab` (older export) | the older lab export |

Each subsidiary gets its own sled, its own perspective key at genesis, and its own door.
Never copy a key or chain between subsidiaries.

## Steps (host operator, on antix1; each is Jeremy's call)

1. Dry run the creation, with the subsidiary's own TLS UI listener:
   ```sh
   OP_UI_LISTEN="$GUEST_TLS_ADDRESS" ./deploy/provisioning/30-provision-container.sh \
     --subsidiary "$PARENT_PRINCIPAL_ID" --name oaw-lab --pubkey "$PUBLIC_KEY" \
     --image "$IMAGE_FINGERPRINT" --seed-uuid "$SEED_UUID" --dry-run
   ```
   Repeat for `oaw-caller` and `oaw-clone` with their own keys. Remove `--dry-run` only
   after reviewing the plan. The instance is created stopped and stays pending.
2. Admit each child identity: verify its own Decoy-issued identity, attach its writable
   overlay and identity-bound 3tchedFS projection, check OVN egress against the backend
   deny policy, then lift the start lock.
3. Install the perspective key once per subsidiary with `32-install-perspective.sh <NAME> <DIR>`
   if the image does not create it at genesis (RUN-STEP-5.md describes genesis creation).
4. Grant the child principal only what the site needs, for example the sealed
   `json_render.read` capability for reading and validating the UI schema, plus the CMS
   plugin reads. No shell, exec, admin, secret or grant capabilities.
5. Put the site files where the subsidiary's door serves its root. The runtime fetches
   `/agent-manifest.json` from the origin root, so the site folder is the root and
   `accountability/` sits beside it. If the door's root already serves the default
   schema-rendered UI, serve the agentic site at that root and link the schema UI, or
   decide which one owns `/` (open question for Jeremy).
6. Default schema-rendered UI: the CMS generator (`accountability/generator.js`) emits a
   `3tched-schema-ui/1` spec (records table, entry form, review queue, controls list) from
   the generated `BusinessDefinition`. That spec is what the subsidiary's default UI renders
   once the CMS plugin stores the blueprint in its Cozo document store.
7. Publish identities and pin the lab in the caller's network (RUN-STEP-7.md sections 3-4),
   then rerun `tools/csp.mjs` for `sites/lab`, `sites/caller` and `desktop`.
8. Add one tunnel route per hostname to each subsidiary's door. This changes live routing.
9. Check from outside: `node tools/uptime-check.mjs`, the official
   `conformance/check_site.mjs https://<host>/` for each site, and
   `https://<host>/accountability/` in a browser (17/17 offline checks).

## Dual-chain on the subsidiary

The private side is the subsidiary's own receipt chain. The public side is
`web3/` (EtchedAnchor, HireContract, EtchedRecord). The demo receipt in
`dual-chain/proof.json` was produced on a local anvil from the lab test vectors. For the
live demo, anchor the subsidiary's real chain head and rebuild the receipt with
`node web3/demo/build-proof.mjs`, or point the page's live RPC box at a read-only endpoint
(the page allows `http://127.0.0.1:*` and `http://localhost:*`; a public testnet RPC origin
must be added to `accountability/index.html`'s Content-Security-Policy). Judges never need
a wallet or gas.
