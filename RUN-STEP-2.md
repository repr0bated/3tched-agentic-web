# Step 2 on your server: a real browser verifies a line the container signed

Everything here runs on your VPS and inside one test container. Nothing touches a live
identity: the test container gets its own new perspective key, and the spike's chain lives
in memory (it restarts at genesis with the bridge).

Files (in this folder of the project files):

- `odbus-verified-oaw-perspective-key.bundle`: two commits on top of dev 4b1983e
  (the perspective key in op-identity, and the two door routes in op-grpc-bridge).
  The same commits as patches are in `patches/`.
- `perspective-check/`: the page the door serves; it verifies in the browser.
- `tools/perspective-check.mjs`: opens that page in headless Chromium and prints the result.

## 1. Get the branch into your checkout

Your repo's rules refuse new branches other than main, dev and hackathon/kiroween, so the
branch is not on GitHub yet. From your odbus-verified checkout:

```sh
git fetch /path/to/odbus-verified-oaw-perspective-key.bundle oaw/perspective-key:oaw/perspective-key
git switch oaw/perspective-key
```

## 2. Build and put the bridge in the test container

Build the bridge as you usually do, for example:

```sh
CXXFLAGS="-include cstdint" cargo build --release -p op-grpc-bridge
```

Then deploy it to the test container the way you usually deploy the bridge there.

## 3. Give the test container a perspective key (inside the container)

```sh
sudo install -d -m 700 /etc/op-dbus/secrets
head -c 32 /dev/urandom | od -An -vtx1 | tr -d ' \n' | sudo tee /etc/op-dbus/secrets/perspective_key >/dev/null
sudo chmod 600 /etc/op-dbus/secrets/perspective_key
echo lab | sudo tee /etc/op-dbus/env/OP_PERSPECTIVE_PRINCIPAL
echo https://lab.example/lab_desk | sudo tee /etc/op-dbus/env/OP_PERSPECTIVE_NETWORK
sudo wg show all public-key        # pick this container's own interface
echo '<that public key>' | sudo tee /etc/op-dbus/env/OP_PERSPECTIVE_WG_PUBLIC_KEY
```

The UI door must be on (`OP_UI_LISTEN` and `CHAT_UI_DIR` set, as for the chat UI).

## 4. Put the check page under the door's assets and restart

```sh
UI_DIR="${CHAT_UI_DIR:-$(cat /etc/op-dbus/env/CHAT_UI_DIR)}"
sudo cp -r perspective-check "$UI_DIR/assets/"
sudo sv restart op-grpc-bridge
```

The bridge log should show `perspective routes on the UI door`.

## 5. Run the check (inside the container)

```sh
npm i playwright && npx playwright install chromium     # one time
node tools/perspective-check.mjs https://127.0.0.1:8443/assets/perspective-check/index.html
```

It exits 0 and prints `"status": "pass"` when every check holds:

- Keccak-256 in the browser matches Rust on every test string and chain event
- Ed25519 is available in Web Crypto
- the door reaches the container's 3tchedFS mount (`/api/schema`)
- the binding of the perspective key to the WireGuard key verifies
- the chain verifies from genesis
- the container signed the line with its bound key
- the line's chain event links to the head the page saw and records this line
- a changed byte, and a line signed by another key, are refused

You can also open the same address in your own browser through your usual way into the
container. Please send back the printed JSON, pass or fail.
