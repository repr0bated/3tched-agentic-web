# Step 5 on your server: the container's own persistent chain

Step 5 replaces the spike's in-memory chain. The test container now keeps its own
perspective chain on disk, creates its perspective key itself at genesis, and refuses to
speak if that chain or key is damaged. This runs in the same test container as step 2.

## What changed from step 2

- The routes are on when `OP_PERSPECTIVE_PRINCIPAL` is set (not when a key file exists).
- With no chain yet, the container creates `/etc/op-dbus/secrets/perspective_key` itself
  (mode 0600) and records the binding as event 1 of
  `/var/lib/op-dbus/perspective/chain.jsonl`. A key you already placed for step 2 is used
  as is.
- New read routes: `/api/perspective/head`, `/api/perspective/events?after=N` and
  `/api/perspective/stream?after=N` (live, server-sent events).
- The bridge will not start the UI door if the chain fails to verify, the key is gone
  while the chain exists, or the principal, network or WireGuard key differ from what
  event 1 bound. That is deliberate: a damaged identity must not speak.

## 1. Get the code and deploy it to the test container

Same as step 2, sections 1 and 2, once the step 5 commit is on dev.

If you have not run step 2 yet, you can skip its key commands in section 3 (the
`head -c 32 /dev/urandom ...` line and the `chmod`): set only the three `env` files.

## 2. Run the step 2 check again (inside the container)

```sh
node tools/perspective-check.mjs https://127.0.0.1:8443/assets/perspective-check/index.html
```

## 3. Restart and check the chain kept its lines

```sh
curl -sk https://127.0.0.1:8443/api/perspective/head
sudo sv restart op-grpc-bridge
curl -sk https://127.0.0.1:8443/api/perspective/head
node tools/perspective-check.mjs https://127.0.0.1:8443/assets/perspective-check/index.html
```

The second `head` shows the same `seq` and `hash` as the first, and the check passes again
with one more line on the same chain.

Please send back the two `head` lines and the check's JSON.
