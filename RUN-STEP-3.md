# Step 3 on your server: public HTTPS hostnames through Cloudflare Tunnel

Run this after step 2 passes. It gives the test container a real HTTPS hostname that
judges can open from any network, with no login, VPN or self-signed certificate.

Pick the hostnames first. The plan needs three in the end (caller site plus desktop, the
lab, and the clone host); step 3 needs only the lab. The examples below use
`lab.agents.3tched.com`; replace it with what you choose.

## 1. Create the tunnel (once, on the VPS)

```sh
cloudflared tunnel login                      # opens a Cloudflare sign-in; yours to do
cloudflared tunnel create oaw
cloudflared tunnel route dns oaw lab.agents.3tched.com
```

## 2. Config

`/etc/cloudflared/config.yml` (or add the ingress rule to your existing tunnel's config):

```yaml
tunnel: oaw
credentials-file: /root/.cloudflared/<tunnel id>.json
ingress:
  - hostname: lab.agents.3tched.com
    service: https://10.0.0.2:8090        # the test container's door
    originRequest:
      noTLSVerify: true                   # the door's certificate is the container's own
      originServerName: 10.0.0.2
  - service: http_status:404
```

The 8090 door hands every browser request (no identity headers) to the same app the UI
door serves, so `/api/perspective`, `/api/perspective/speak` and the check page are all
on this one origin.

## 3. Run it under runit

Following your AGENTS.md (runit, `sv`), a service directory such as
`/etc/sv/cloudflared-oaw/run`:

```sh
#!/bin/sh
exec cloudflared --no-autoupdate tunnel --config /etc/cloudflared/config.yml run oaw 2>&1
```

Then link it into your enabled services the way you enable others, and
`sudo sv up cloudflared-oaw`.

## 4. Check from outside

From a phone on mobile data, or any machine off your network:

```sh
node tools/perspective-check.mjs https://lab.agents.3tched.com/assets/perspective-check/index.html
```

Step 3 passes when that prints `"status": "pass"`. Please send back the JSON.

Before this goes public, note that `POST /api/perspective/speak` signs any text sent to
it. That is fine for the spike on a test container; step 5 puts speech behind the agent's
own turn, and step 12 adds rate limits.
