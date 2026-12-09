# Step 12 on your server: hardening checks

Everything here runs after step 7 (both sites live on their hostnames).

## 1. The speak limit

The door now speaks at most 30 lines a minute and 600 an hour over HTTP; a refused call
gets `429` with `Retry-After` and nothing is recorded. It is odbus-verified commit
`ba28d8f`, on the same local branch as `10cbd31`, `3b00712` and `47e10a1`, which still
wait on your yes to go to dev. Once they are on dev, deploy as usual:

```sh
cd /path/to/odbus-verified && git pull && ./activate-golden.sh
sv restart op-dbus   # or the bridge's runit service name on that host
```

## 2. The uptime check, from outside

Run this from any machine that is not the server (a laptop is fine), with the repo
checked out. It checks each site's public files and headers, verifies each identity from
genesis, and checks that the clone host is refused as an older copy. The state file
keeps the highest head it has seen, so a rollback between runs shows as a failure.

```sh
node tools/uptime-check.mjs desktop/desktop.json \
  --origin https://caller.agents.3tched.com/ --state ~/.3tched-uptime.json
```

It prints one line per check and exits 1 if any fails. Every 15 minutes from cron:

```cron
*/15 * * * * cd ~/3tched-agentic-web && node tools/uptime-check.mjs desktop/desktop.json --origin https://caller.agents.3tched.com/ --state ~/.3tched-uptime.json >> ~/.3tched-uptime.log 2>&1 || echo "3tched entry check failed" | mail -s "3tched uptime" you@yourdomain
```

Swap the hostnames for the ones you picked in step 7, and the mail line for however you
want to hear about it.

## 3. A fresh browser on another network

Step 12 passes when a browser that has never opened the sites, on a network other than
the server's (a phone on mobile data works), opens `https://caller.agents.3tched.com/desktop/`
and the Spec checks panel shows every row with ✓ after you:

1. ask the assistant who it is (publish, run, grounded);
2. ask for a quote from Northgate and approve the consent card (peer, private context);
3. set your own key in the assistant's settings and ask for a quote again (run with a
   visitor key, key kept here);
4. press Invalid network, Call cycle, Over budget and Unlisted origin on the attack bench
   (stops).

A screenshot of the panel is enough to send back.
