# Step 7 on your server: two identities on two hostnames, each pinning the other

Run this after steps 3, 5 and 6 pass. It puts Northgate Calibration Lab (principal `lab`)
and Harbor Fabrication (principal `caller`) in two containers on two HTTPS hostnames,
publishes each one's identity in its manifest, and pins the lab's perspective key in the
caller's network, so the caller refuses any lab statement signed by another key.

The hostnames below are placeholders. Replace them everywhere with the ones you pick:

| Role | Hostname | Container | Principal |
| --- | --- | --- | --- |
| Lab | `lab.agents.3tched.com` | lab container | `lab` |
| Caller site and desktop | `caller.agents.3tched.com` | caller container | `caller` |
| Clone host (step 12) | `clone.agents.3tched.com` | an older export of the lab | `lab` |

If you change them, also change `sites/caller/caller_desk.hocon` (the partner URL in
`tools`, `link_labels` and `link_identities`), `sites/caller/agent-manifest.json`
(`allowed_peers`), `sites/lab/identity/buyers.json` and `desktop/desktop.json`.

## 1. Two containers, each with its own perspective key

For each container, follow RUN-STEP-5.md with its own principal:

- Lab: `OP_PERSPECTIVE_PRINCIPAL=lab` in `/etc/op-dbus/env/`.
- Caller: `OP_PERSPECTIVE_PRINCIPAL=caller` in `/etc/op-dbus/env/`.

Each creates its key at genesis on first start. Never copy a key between containers.

## 2. One tunnel route per hostname

Add one ingress rule per hostname to the RUN-STEP-3.md config, each pointing at that
container's door, then `sudo sv restart cloudflared-oaw`.

## 3. Publish each site's identity, from its live door

From a checkout of 3tched-agentic-web (branch `oaw/step11` or later), on any machine:

```sh
node tools/publish-identity.mjs sites/lab/agent-manifest.json lab_desk \
  https://lab.agents.3tched.com/ lab --write
node tools/publish-identity.mjs sites/caller/agent-manifest.json caller_desk \
  https://caller.agents.3tched.com/ caller --write
```

Each command verifies the door's binding and chain from genesis before it writes. It
prints the perspective key; keep both for the check below.

## 4. Pin the lab in the caller's network

```sh
node tools/pin-peer.mjs sites/caller/caller_desk.hocon \
  https://lab.agents.3tched.com/lab_desk https://lab.agents.3tched.com/ lab --write
cd sites/caller && node <SKILL_DIR>/scripts/build_network.mjs caller_desk.hocon --manifest agent-manifest.json
cd ../lab && node <SKILL_DIR>/scripts/build_network.mjs lab_desk.hocon --manifest agent-manifest.json
```

The key it writes must match the one step 3 printed for the lab.

Then write each page's Content-Security-Policy from the hostnames now in the configs
(it allows the routers, the BYOK providers and each partner and identity origin, and no
inline or third-party script):

```sh
cd ../.. && for d in sites/lab sites/caller desktop; do node tools/csp.mjs $d --write; done
```

## 5. Serve each site at its hostname's root

The runtime fetches `/agent-manifest.json` from the origin root, so each site's folder
has to be served at `/` on its hostname (the desktop under `/desktop/` on the caller's).

One thing to check first: step 2 served the check page under the UI door's `assets/`.
If the UI door's root already serves the chat UI, the site can't simply be copied there.
Tell me how the door serves its root and I'll write the exact copy commands.

Whatever serves the files has to send these headers (from the agentify-website skill's
hosting notes):

- `Access-Control-Allow-Origin: *` on `agent-manifest.json`, `<network>.network.json`,
  `links.json`, `agent-mcp.json` and the two `.well-known/*.json` files, and on nothing else.
- `Content-Security-Policy: default-src 'none'; script-src blob:; connect-src 'none'; worker-src 'none'`
  on `runtime/sandbox-worker.js`.
- No `X-Frame-Options` and no `frame-ancestors` on `bridge/`: the caller loads the lab's
  `bridge/action-bridge.html` in a hidden frame.

## 6. Check

```sh
jq '.config.link_identities // .link_identities' sites/caller/caller_desk.network.json
curl -s https://lab.agents.3tched.com/agent-manifest.json | jq '.networks[0]["x-3tched-identity"].binding.perspective_key'
```

Then, in a browser on `https://caller.agents.3tched.com/`, ask: "Get a quote for
calibrating 3 torque wrenches from Northgate." The consent card should name `lab` and
the first 8 characters of its perspective key, and the quote should show under the answer
as "✓ Signed by Northgate Calibration Lab, chain event N".

Step 7 passes when that line shows. A screenshot is enough to send back.
