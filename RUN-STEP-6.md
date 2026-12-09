# Step 6 on your servers: move identity B to another host and back out an old copy

This needs two hosts (or two Incus projects that stand in for them) and the step 5 code.
Host labels are names you choose, for example `vps-1` and `vps-2`. Nothing here touches a
live identity: use the step 2 test container.

## What the code does

- `op-perspective export --to vps-2` (inside the container, bridge stopped) records a
  handoff as the chain's last event. From then on the container refuses to speak anywhere.
- `op-perspective import --host vps-2` (inside the moved container, bridge stopped)
  records the arrival. Only then does it speak again, on the same chain.
- A copy of a container that was never exported cannot be imported, and an import for
  another host label is refused.
- At start, if the container holds its decoy-issued identity (`/agent/user/issued_identity.iid1`),
  it must verify for the WireGuard key in `OP_PERSPECTIVE_WG_PUBLIC_KEY`, or the identity
  does not speak.

## 0. Build

`op-perspective` is a new binary in op-grpc-bridge (`cargo build --release -p op-grpc-bridge`
builds it next to the bridge, at `target/release/op-perspective`). Put it in the test
container alongside the bridge.

## 1. Export on the old host (inside the test container)

```sh
sudo sv stop op-grpc-bridge
sudo op-perspective export --to vps-2
```

It prints the handoff event. Starting the bridge here now logs
`this identity was exported to host "vps-2"` and the perspective routes stay off.

## 2. Move the container

Move the stopped container to the other host the way you move containers today, so its
filesystem (with `/etc/op-dbus/secrets/perspective_key` and
`/var/lib/op-dbus/perspective/chain.jsonl`) and its WireGuard key come with it. Keep one
copy of this exported container aside: it is the "older export" for the clone host.

## 3. Import on the new host (inside the moved container)

```sh
sudo op-perspective import --host vps-2
sudo sv start op-grpc-bridge
curl -sk https://127.0.0.1:8443/api/perspective/head
node tools/perspective-check.mjs https://127.0.0.1:8443/assets/perspective-check/index.html
```

The head continues from the old host's chain (two events higher: the handoff and the
arrival), and the check passes.

Please send back the export output, the `head` line and the check's JSON.

The older copy you kept aside is what the clone host serves in step 7. A browser that has
seen the moved identity's later head refuses it; that refusal is built in step 8.
