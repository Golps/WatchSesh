# Why WatchSesh moved new hosts to Railway

Our Cloudflare proof of concept worked. We chose Railway for new hosts because we weren’t comfortable asking someone to grant access to unrelated Workers just to set up one watch party.

## What worked on Cloudflare

The [1.4.0 deployment trial](https://github.com/Golps/WatchSesh/pull/25) put WatchSesh on an isolated Cloudflare Free account. We checked the running version, bindings and all three browser downloads. Two Chromium profiles created a room, followed an invite, exchanged chat messages, played and paused a controlled video, and rejoined after restarting the guest browser. The profiles had access to the test origin. That trial didn’t verify Chrome’s native permission prompt.

The [earlier setup prompt](../apps/web/host-setup.txt) used a temporary account token with **Workers Scripts Edit**. We could limit the token to the chosen account and revoke it afterwards. While active, it could edit **every Worker in that account**, including sites unrelated to WatchSesh. Putting that flow behind a one-click button would still have required the same grant.

There’s an important distinction in [Cloudflare’s permission matrix](https://developers.cloudflare.com/workers/authorization/). An Editor can deploy code to an individual existing Worker. Creating a new Worker through Wrangler requires Workers Admin at the product level. The [old helper](../scripts/setup/login.mjs) requested account read and Workers script write access. We didn’t verify a single-Worker setup that could also create a fresh site, upload its assets, apply the first database migrations and configure all its bindings.

## What runs where today

- **New hosts** deploy [the Railway template](railway.md) in their own workspace. One service runs the site and room server. A mounted volume keeps the SQLite room data across restarts. The host controls the service, its owner key and its usage. Guests join by invite.
- **The server** still uses Cloudflare’s open-source `workerd` runtime. The [Railway adapter](../deploy/railway/worker-entry.mjs) runs the existing room protocol without asking the host for a Cloudflare account. WatchSesh operates no installer that holds the host’s credentials.
- **Existing sites** keep their addresses and data. WatchSesh.com and independently hosted Cloudflare sites can continue using Workers. Each invitation and extension pairing belongs to the server that issued it. Deploying another site doesn’t move a room.

## Voice chat and video calls

WatchSesh 1.5.2 ships synchronized playback and text chat. We kept the following code for developers who may revisit calling. There is no switch in the released extension to turn it on.

| Area           | Retained implementation                                                                                                                                                                                                                                                                                                      |
| -------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Server         | The [room](../apps/server/src/sesh-room.ts) verifies membership. [Signaling](../apps/server/src/call.ts) goes through PartyTracks. Cloudflare Realtime carries the media outside the Worker. [Session cleanup](../apps/server/src/call-retirement.ts) and [usage accounting](../apps/server/src/call-usage.ts) are separate. |
| Extension      | [Media session](../apps/extension/src/call/call-session.svelte.ts), [call interface](../apps/extension/src/entrypoints/call/Call.svelte) and [permission page](../apps/extension/src/entrypoints/call-permission/main.ts). The [build configuration](../apps/extension/wxt.config.ts) excludes both pages from the ZIPs.     |
| Release checks | [Railway startup](../deploy/railway/runtime/start.mjs) checks that calling is disabled. The [installed browser test](../tests/browser/chat-only.spec.ts) verifies that the sidebar stays focused on chat even if a server advertises calling.                                                                                |

The [earlier browser test](https://github.com/Golps/WatchSesh/actions/runs/49733929559/job/153206351923) sent synthetic audio to a [local WebRTC peer](../tests/browser/call-audio.spec.ts) and checked playback, muting and leaving. [Lifecycle tests](../tests/call-lifecycle.test.ts) cover session startup, cancellation and cleanup. A live group call through Cloudflare Realtime remains unverified.

Before bringing this back, verify a complete multi-person call on the intended media service, review privacy and usage costs, and test permission refusal, reconnect and cleanup across the supported browsers.

[Current extension](../README.md#inside-a-room) · [Railway deployment evidence](railway.md#what-the-preview-covers) · [Existing Cloudflare sites](self-hosting.md#existing-cloudflare-sites-and-developer-tools)
