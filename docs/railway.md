# Railway hosting preview

**No public deployment link yet.** The goal is one WatchSesh site in the host’s own Railway workspace. There is no publisher-operated installer. A private check of the real [Railway template](https://docs.railway.com/templates/create) and its public HTTP edge is required before offering setup to visitors. A local container, an unclaimed VM and a repository link do not pass that check.

## What a host would do

1. Use the verified template, sign in directly to Railway, choose a workspace with available usage and review the one service and its volume. Only the host needs a Railway account.
2. Save the generated `SERVICE_ADMIN_KEY` privately from that service’s Variables. Open the service’s generated HTTPS address. Keep that address for future movie nights.
3. Choose **Host your own → Connect this site**. Use the computer where you watch, install the extension if needed and confirm that same address in the popup. Open **Host dashboard**, unlock with the key and [create a room](self-hosting.md#finish-your-first-room). Share only the full invite and, separately, any room password.

[Railway Free](https://docs.railway.com/pricing/free-plan) includes $5 of usage per billing cycle across the workspace. CPU, memory, egress and storage all count. Services stop when the allowance runs out until it resets or you upgrade. Free containers may sleep after 5–10 minutes without outbound traffic and use a Railway-generated address. The 30-day trial gives a separate one-time $5 and has different limits. Check the plan and whether a redeploy is needed when the trial ends. Never assume that a long session is free.

The preview supports playback and text chat. Voice and video calls remain off. The demonstration on the public website shows the extension’s optional calling controls. Guests keep using the full invite from the site that issued it. A fresh deployment cannot serve an old site’s room codes.

## Build the exact candidate

Use a clean Git checkout of the reviewed commit with Node.js 24 and pnpm 11.25.0. Keep the generated context private until release review. Start with a new checkout or move any previous `dist/railway` directory aside.

```sh
pnpm install --frozen-lockfile
pnpm check
pnpm test
pnpm build:railway
node dist/railway/runtime/verify.mjs
docker build --platform linux/amd64 -t watchsesh:review dist/railway
```

`pnpm build:railway` builds the normal portable downloads first and writes a separate Railway site and Linux image context. Its checks tie the host page, Git commit and tree, timestamp, extension contents and ZIPs to the same build. The image input contains the compiled app, license notices and an integrity manifest. It excludes the working directory, credentials, test profiles and storage. The base image and workerd tarball are pinned. Keep the root Wrangler configuration for Cloudflare. Neither `dist/site` nor `dist/railway` replaces a running Cloudflare server.

## Maintainer verification before opening setup

Use the [composer settings](../deploy/railway/template-spec.json) as a checklist. They are not an importable template. The unapproved image and ingress fields are intentionally empty. Startup refuses unreviewed ingress. Never ask a host to bypass that check.

1. In a dedicated, authorized test workspace establish what reaches a disposable HTTP service when the edge receives ordinary browser traffic. Verify the authoritative HTTPS hostname, scheme, origin and [remote IP](https://docs.railway.com/networking/public-networking/specs-and-limits) for two networks. Confirm a client cannot supply the effective identity, including through forwarding headers. Permit no other service, private caller, custom domain, TCP proxy or additional listener. Reject missing and ambiguous headers. IP addresses separate rate-limit buckets only. Owner, grant and membership checks still apply. If provenance or isolation cannot be assured, stop. The review setting records a decision and cannot establish trust.
2. Record the source revision, payload lock and final image digest. Verify an anonymous pull of the exact reviewed Linux amd64 image. Use a digest or a provably immutable version. Reject a mutable target. Create a private draft from that image in **Templates → New Template**. Verify one service, one region, one replica, a generated HTTPS domain and HTTP port 8080. Bind workerd only to loopback. Do not connect a source account, add a sidecar, or supply a customer token.
3. Attach a single [volume](https://docs.railway.com/volumes) at `/data`. Check the real mount and persistent `/data/watchsesh` directory with mode 0700 and process UID 1000. Use the [secret generator](https://docs.railway.com/templates/create#template-variable-functions) from the settings file. Confirm separate installations generate different keys, the host can retrieve their own, and a restart preserves the existing key. Do not log keys or store them in links, images, screenshots or support reports.
4. In the template composer, open the service’s **Variables** tab. Set the [deployment variables](https://docs.railway.com/variables/reference#user-provided-configuration-variables) from `service.variables` to `RAILWAY_DEPLOYMENT_DRAINING_SECONDS=30` and `RAILWAY_DEPLOYMENT_OVERLAP_SECONDS=0`. Both default to zero. The 30-second [shutdown window](https://docs.railway.com/deployments/deployment-teardown) gives workerd up to 26 seconds to exit and leaves four seconds for the container to finish.
5. Check [readiness](https://docs.railway.com/deployments/healthchecks) at `/_railway/ready` on the exact probe hostname, including a failed start. Verify the installed deployment digest, build metadata, all three download hashes, demo video seeks, owner unlock and denial. Match the configured one CPU, 500 MB, persistent volume and restart policy. Keep the startup healthcheck enabled. Leave optional [Liveness Checks](https://railway.com/changelog/2026-12-11-railway-websites) off under **Settings → Feature-flags**.
6. Open the exact share link as a new host outside the author’s workspace. Complete a clean deployment with no manual fixes. On that exact service, check **Variables** and the active deployment settings for 30 seconds of draining and zero overlap. Record both values with the template revision, deployment ID and image digest. Stop if the settings are missing, overridden or unverifiable. Use separate profiles and networks for host and guest. Exercise fresh installation, permission cancellation and retry, paired invite, HTTPS and WSS, chat, Play, Pause, seek and rejoin. Check three rate-limit bindings and wrong-origin refusal.
7. Keep two viewers in a disposable room with a saved chat message and a known paused position. Restart the service on the same volume, then repeat with a redeploy of the same image to exercise teardown. For each operation, use deployment events and exit status to confirm SIGTERM and a clean exit within the 30-second window. Reject a forced kill or a second database writer. A volume handoff can interrupt connections briefly. Each time, unlock with the original owner key, reconnect using the original still-valid invite and confirm the room, message and position survived. Resume playback on both clients. Missing shutdown evidence or failed recovery blocks release.
8. Separately test [idle and wake](https://docs.railway.com/deployments/serverless) on the actual Free plan. Disconnect clients, confirm Liveness Checks remain off and let the service sleep without polling or uptime monitors. Check metered usage. A room can expire before the service sleeps. Verify an expired invite is explained and a fresh room works. For a gateway error before the page opens, retry the full invite. An already paired desktop extension may retry that navigation. Once loaded, the client can retry transient discovery, access and initial connection failures. No chat or owner mutation is repeated.
9. Record and review the results before replacing the information link with **Deploy on Railway**. Use only the exact template URL tested above. Confirm the site does not pass a guest invitation or a credential. A [Marketplace listing](https://docs.railway.com/templates/publish-and-share) is optional and has additional publication requirements. A raw repository or image URL cannot replace the configured template.

## Rollback and compatibility

Keep the previous website artifact, ZIP checksums, deployment ID and template revision. If a new-host check fails, withhold the entry point or restore the previous verified site. Keep existing rooms reachable and preserve the serving API and release metadata together. For an existing Railway host, stop the sole writer, verify a restorable backup, and restore the previous compatible image with the same volume, address and key. Recheck readiness, unlock and a still-valid invitation. Never restore a database over an active writer.

No room data moves between providers. Existing Cloudflare installations keep their host origins, invitations, optional calls and storage. WatchSesh does not control other people’s `workers.dev` addresses. Do not redirect their invites, change DNS or replace an active site with a static build. Any future retirement needs separate authorization, a way to stop new room creation without closing current rooms, expiry of outstanding grants and rooms, and a tested rollback. Maintenance mode closes rooms and is unsuitable for draining.
