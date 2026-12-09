# Agent Desktop

A plain page of ES modules around the reference runtime (`mountApp`, `TraceBus`) and the
browser verifier. It is served on the caller identity's hostname, next to its site.

| Panel | Shows | Source |
| --- | --- | --- |
| Identities | A card per container: principal, WireGuard key fingerprint, perspective key, issued identity, chain head | Each identity's `/api/perspective`, verified from genesis with one witness |
| Conversation | The runtime's chat; an answer shows only once the identity on this origin signed it | `runtime/ui.js` with `engine.speakAnswer` |
| Discovery | Manifests fetched, consent, peers skipped or refused | The runtime's `TraceBus` |
| Chain | Every new event from every identity, each link checked as it arrives | `/api/perspective/stream` |
| Attack bench | Six buttons that must each be refused: older export, one changed byte, unlisted origin, call cycle, over budget, invalid network | Real checks in the verifier and the runtime |
| Spec checks | The MVP spec's section 6 checks, each passing only on what the page saw: published files, turns on the site's router and a visitor key, internal agent plus grounded action, the partner's network run here after consent, key and private context kept here, and the four stops | The runtime's trace, the published files and the attack bench |

`desktop.json` names the identities and the clone host. Its hostnames are placeholders
until step 7. The door's perspective reads answer any origin without credentials, so the
desktop on A's hostname can read B and the clone host; speaking stays same-origin.

The conversation panel runs the caller site's network (Harbor Fabrication), which asks
the lab for signed quotes, accepts one and has the lab book it. Signed statements the
runtime sees go to the caller site's page object (`sites/caller/script.js`), which checks
each against the speaker's chain and the perspective key pinned in `caller_desk.hocon`
before the chat shows it.

Tests (`node --test tests/*.mjs`) run the panels' logic against the real perspective routes
(door-check's spike door; set `SPIKE_DOOR` to its path) and the real runtime, and check
that the copies in `lib/` match `verifier/`.
