# Railway hosting preview

Use [Host your own](https://watchsesh.com/host) to set up **one site for your group**. The button opens a [shared Railway template](https://docs.railway.com/templates/publish-and-share#sharing-your-templates). Railway runs the site in your workspace. WatchSesh runs no separate installer. Guests only need the extension and your full invite link.

## Set up your site

1. Choose **Deploy on Railway** and sign in directly to Railway. Pick a workspace with room for one project and one volume. Review the single WatchSesh service and its volume, then choose **Deploy**. Keep it in a dedicated project. If you already host WatchSesh, open that site instead.
2. Save the generated `SERVICE_ADMIN_KEY` privately from that service’s Variables. Open the service’s generated HTTPS address. Keep that address for future movie nights.
3. Choose **Host your own → Connect this site**. Use the computer where you watch, install the extension if needed and confirm that same address in the popup. Open **Host dashboard**, unlock with the key and [create a room](self-hosting.md#finish-your-first-room). Share only the full invite and, separately, any room password.

![Connect to your site with an example server address, a Copy link action and a Check connection button](screenshots/railway-pair.webp)

_The 1.5.2 Railway setup page at an example address. Open WatchSesh in your browser toolbar and check that both addresses match. If the extension is blank, use **Copy link** here and paste the link into the extension._

## Update your site

Railway can install new WatchSesh releases for you. An update restarts the site, usually in under a minute. Your address, owner key, rooms and volume stay the same.

### Turn on automatic updates

In [Railway](https://railway.com/dashboard), open your project and the WatchSesh service, then **Settings → Source**. If it already says **Auto updates enabled**, there is nothing to do. If it shows the GitHub repository `Golps/WatchSesh`, switch it once:

1. Choose **Disconnect**, then **Connect Image**. Enter `ghcr.io/golps/watchsesh:stable` and press Enter.
2. Choose **Configure auto updates → Update to the latest tag**. Pick hours when nobody watches and choose **Save**. Railway shows them in UTC, so its **Overnight** choice falls in the evening in the Americas. Use **Custom window** there.
3. Choose **Deploy**. Leave the volume, variables and address as they are.

Railway can take a few hours to notice a release, then waits for the hours you picked. Your guests may need to rejoin if they are watching at that moment.

### When the dashboard says an update is available

**Host dashboard** compares your site with the newest release each time you unlock it. With automatic updates on, you can leave it to Railway. To update right away, open the service’s **Deployments** tab in Railway and choose **Redeploy** from the menu of the active deployment. If the site still uses the GitHub repository, follow the steps above.

## Free plan and limits

[Railway Free](https://docs.railway.com/pricing/free-plan) includes $5 of usage per billing cycle across the workspace. Free allows one project and one volume. CPU, memory, egress and storage all count. Services stop when the allowance runs out until it resets or you upgrade. Free containers may sleep after 5–10 minutes without outbound traffic and use a Railway-generated address. The 30-day trial gives a separate one-time $5 and has different limits. When the trial ends or its $5 runs out, switch to Free on the Plans page and redeploy the existing service. Keep the same volume, site address and key.

**Trial storage expires.** Railway [deletes volumes created on Trial](https://docs.railway.com/pricing/free-plan#data-retention) 30 days after the credits expire. If you need to keep the data, check the volume’s retention status and follow Railway’s upgrade guidance before that deadline.

Up to 10 people can watch in sync and use text chat. Each room can stay open for [up to 12 hours from creation](../packages/shared/src/room.ts). Each viewer streams the movie directly from their provider.

Guests use the full invite from the site that issued it. A fresh deployment cannot serve an old site’s room codes.

### If you can’t start a room

Give a sleeping site a moment to wake, then try again. If your dashboard still won’t open or your room won’t start, [check Railway usage](https://railway.com/workspace/usage) in the workspace that hosts your site. Check that the service is running before trying again. Keep your existing project and volume.

Extension 1.5.1 and later can show this link on a paired Railway dashboard when a request fails. It cannot read your balance or tell whether a site has exhausted its allowance. If the browser shows its own network error page, the extension can’t display the hint there.

## What the preview covers

The template installs the `stable` image. During the 1.7.11 check, the registry returned the same image digest for `stable` and `1.7.11`. The [1.7.11 application](https://github.com/Golps/WatchSesh/commit/75e7857cad4d057e9ce796de66eebb86875120e8) is packaged in the [1.7.11 Railway build](https://github.com/Golps/WatchSesh/commit/8de7b9202bb5a5d7d6e05fdb39d33cafdf5323e2). On an existing test service, its pages and downloads matched the WatchSesh.com release, and an unknown room code and a wrong owner key were refused. In a local copy of the packaged runtime, the scripted room checks described below passed, and a host and guest rejoined a room from 1.7.10 after the update. This check did not exercise a new Railway installation.

The [1.7.10 application](https://github.com/Golps/WatchSesh/commit/4aab9866ed49bb1a81afa9638add21aa7f69d60e) and its [Railway build](https://github.com/Golps/WatchSesh/commit/b28acd9126e81e6b59947720fd8c99b0b7353cc7) passed the same checks, with a room from 1.7.9.

For the [1.7.9 application](https://github.com/Golps/WatchSesh/commit/8ee820c2a13ac27584ba989aa17123e5480ddfaf) and its [Railway build](https://github.com/Golps/WatchSesh/commit/26b9a60c58a7de0bbc989212bd44fe2e619f8c4b), two players in a local container rejoined with the original invite and recovered their seats, chat and paused position after restarting on the same volume.

Earlier checks covered the [1.7.8 application](https://github.com/Golps/WatchSesh/commit/06e531c727ead37ecbee7ac2e18b340618e763b3) from its [published Railway build](https://github.com/Golps/WatchSesh/commit/854fb52804db31353befa6ca2ca952c72d6871bb). That release introduced the dashboard update notice. The check used an existing test service and its volume. It did not cover a new installation or the notice for a subsequent release. Its pages and Chrome, Firefox and Safari downloads matched the WatchSesh.com release, and an unknown room code and a wrong owner key were refused. In a local copy of the packaged runtime, a scripted host and guest tested chat, play, pause, seeking, 30 quick skips and rejoining. When the host went silent in a busy room, the guest got the controls after 168 seconds. The new installation and browser checks below are from 1.6.0.

The [1.7.7](https://github.com/Golps/WatchSesh/commit/fe955778ef0774e437388058d210550f0e0cb7d5), [1.7.6](https://github.com/Golps/WatchSesh/commit/0ebde26a265bf35dc00fdd819caa34067326d3e8), [1.7.5](https://github.com/Golps/WatchSesh/commit/10c66591e08a695b76c83a3ef657fb3c5b1250c9), [1.7.4](https://github.com/Golps/WatchSesh/commit/76ba4b819c1b51fd4431b2a5894b9175c1915d4e), [1.7.3](https://github.com/Golps/WatchSesh/commit/041586ec9073b270581e60f1e6d37ed8412b0f82), [1.7.2](https://github.com/Golps/WatchSesh/commit/c2c1ad72c94656f029110f5e963d4623cc12a577), [1.7.1](https://github.com/Golps/WatchSesh/commit/c85c951302083193bb8001f2748a842444e44561), [1.7.0](https://github.com/Golps/WatchSesh/commit/fab417eaab8c8c8d50013d85a7d5bbab962351c8) and [1.6.1](https://github.com/Golps/WatchSesh/commit/c069d01e5cc21e5b1198f2df3e56908c0b8c515c) applications passed the download checks on the same service. The room checks ran there too, except for 1.7.3 to 1.7.7, which used a local copy of the packaged runtime. In a local copy of the packaged runtime, a guest rejoined a room from 1.7.1 after the update to 1.7.2, and a host and guest rejoined a room from 1.7.4 after the update to 1.7.5. The same worked for each update from 1.7.5 to 1.7.8.

We deployed the [1.6.0 application](https://github.com/Golps/WatchSesh/commit/697c2f99f961f6792ec19ebed09cee89c4e0ab48) from its [versioned Railway build](https://github.com/Golps/WatchSesh/commit/126be1768ad209399a37b4318745cdb231d2283e). The public button opened Railway. The test workspace had reached its project limit, so we deployed the same template in an empty environment of an existing test project on Trial. Its Chrome, Firefox and Safari downloads matched WatchSesh.com byte for byte. A scripted host and guest used that site’s owner key and tested chat, play, pause, seeking, 30 quick skips and rejoining.

A separate Railway test site updated from 1.5.0 on its existing volume. There, two Chromium profiles on the same network joined by invitation with the installed 1.6.0 extension and controlled video. They tested chat, play, pause, seeking, quick skips and rejoining. The room, its chat and its position survived a restart. For 1.5.2 we also tested denying and allowing site access and host setup in the browser, and an earlier Trial test verified wake from idle.

We could not verify 1.6.0 or any later release on live YouTube: signed-out test browsers stopped playing there with or without WatchSesh. Deployment by an unrelated Free user, Free sleep and metered usage on that plan also remain unverified. The template uses direct sharing and has no Marketplace listing.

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

## One release for WatchSesh.com and Railway

Use one clean checkout of the reviewed **application commit**. The extension package supplies the version. The website, update endpoint, three downloads and new Railway installations must agree on that build. A tooling or documentation change on main is not a new application release. Existing hosts keep their own sites and data.

1. Confirm CI passed on the application commit on main. Run `pnpm prepare:release` in a fresh checkout with the frozen dependencies. It builds the extensions once, packages Railway and prepares WatchSesh.com separately. Keep `dist/official/release.json` with the release records. It contains the application commit and tree, the expected tree of the published directory, and file hashes. The official site stays outside the deployment directory.
2. On a pull request, replace `deploy/railway/dist/` with the exact contents of `dist/railway/`, including `.dockerignore`, and change nothing else. Check that the directory’s tree matches `contextTree` in the receipt and wait for CI. Merging publishes the image under its version. New installations and automatic updates follow the `stable` tag, which moves in step 6. Do not merge yet.
3. Record the current commit on main and the website deployment. Point a disposable Railway service at the pull request’s branch with the root directory `/deploy/railway/dist`. Confirm the actual deployment commit and run the [host and guest checks](#maintainer-verification-for-future-releases). Then merge the pull request and wait for CI on main. The template always installs `ghcr.io/golps/watchsesh:stable` and does not change between releases.
4. Run `pnpm release:verify https://your-service.up.railway.app` with the generated lowercase HTTPS origin only. The check reads the signed-out deployment page, the published directory on main, successful Community builds on the application commit and the head of main and the test server’s pages, update metadata and downloads. A missing, ambiguous or stale response stops staging. Only a match places the official site at `apps/web/dist/`. The check does not need provider credentials.
5. Use the verified files and the same checkout for the authorized WatchSesh.com cutover. Run `pnpm release:live` from that checkout to verify the public template, distribution, update endpoint and every public site file. Confirm the serving deployment ID, follow **Host your own** again, and record both revisions with the receipt before declaring success. On failure [roll back both targets](#rollback-and-compatibility).
6. Right after `release:live` passes, [move the `stable` tag](#publish-the-ready-made-image). Until then, new installations get the previous release.

If Railway changes the signed-out page format, review and update the parser before retrying. The release commands do not push commits, change Railway settings or move production traffic. Railway and the website have separate controls. Keep the interval between them short and stop on any failed check. A standalone `pnpm build` is for independent hosts and cannot prepare the official release.

### Release without a maintainer's computer

The [Release WatchSesh.com](../.github/workflows/release.yml) workflow does the building, checking and uploading on GitHub. Only a maintainer can start it, for one exact commit on main. It needs two repository secrets: `CLOUDFLARE_API_TOKEN`, limited to the Editor role on the WatchSesh.com Worker alone, and `CLOUDFLARE_ACCOUNT_ID`, kept secret so public logs hide it.

| Step           | What runs                                                                              |
| -------------- | -------------------------------------------------------------------------------------- |
| `rehearse`     | `prepare:release`, the receipt's SHA-256 and a dry-run upload                          |
| `release`      | `prepare:release`, `release:verify` with the Railway test site, then uploads a version |
| `release-live` | `prepare:release`, then `release:live`                                                 |
| `website`      | `website:prepare`, then uploads a version                                              |
| `website-live` | `website:prepare`, then `website:live`                                                 |

Use the application commit for the release steps and compare the printed hash with the reviewed receipt. The upload takes its settings from the live Worker and stops if the Durable Objects, rate limits or compatibility date differ from the release. An uploaded version gets no visitors. Compare it with the serving version, deploy it at 100%, then run the matching live step. Do not connect the repository to Cloudflare's own builds, because they publish the account ID in a check on every commit.

### Publish the ready-made image

The [Railway image](../.github/workflows/railway-image.yml) workflow turns the published `deploy/railway/dist/` into `ghcr.io/golps/watchsesh`. On pull requests it only builds the image and [checks it](../scripts/check-railway-image.mjs): startup, the release it serves, the owner key, a clean stop and a second start on the same volume. On main it also publishes the image under its version, such as `1.7.7`. A version is never replaced.

New installations and sites with automatic updates follow the `stable` tag. After `release:live` passes, start the workflow by hand on main with the new version to move that tag. Railway can take a few hours to notice, then waits for the hours each host picked. The template starts with every day from 10:00 to 14:00 UTC. To take back a release, start it again with the previous version.

## Anonymous counts on WatchSesh.com

`scripts/hosted-analytics.json` holds the only switch for the [counts described in PRIVACY.md](../PRIVACY.md#counts-on-watchseshcom). It affects only the official website build and upload. The public `wrangler.jsonc`, the Cloudflare helper and the Railway build have no setting for it.

- **Turn on:** review the disclosure and the tests, set `enabled` to `true` on main, and release that commit as usual. The upload then adds the `HOSTED_ANALYTICS` variable and the `PRODUCT_ANALYTICS` dataset to the new version, and the website build adds its privacy section. The upload stops if the privacy page and the switch disagree. The server code must already be released.
- **Turn off:** set `enabled` to `false` and release again, or return to the previous version. Stored counts expire after three months.
- **Read:** Analytics Engine may sample, so add up `_sample_interval` instead of counting rows. `blob1` is the event and `blob2` the range for closed rooms.

```sql
SELECT blob1 AS event, blob2 AS open_for, SUM(_sample_interval) AS total
FROM watchsesh_product GROUP BY event, open_for
```

Update the list in PRIVACY.md and the website's privacy page together with any change to `apps/server/src/analytics.ts`.

## Website-only release

Use this when only the look or wording of WatchSesh.com changed. There is no new version number, Railway test or Railway build. New Railway installations get the change with the next full release.

1. Merge to main and wait for CI there.
2. In a fresh checkout of that commit with the frozen dependencies, run `pnpm website:prepare`. It builds the website around the extension downloads already released in `deploy/railway/dist` and stages it at `apps/web/dist/`. It refuses if the extension, server, shared code or dependencies changed since that release, if CI has not passed, or if WatchSesh.com serves another release. Then use a full release.
3. Record the serving version for rollback. Deploy the staged files with the private WatchSesh.com configuration.
4. Run `pnpm website:live` from the same checkout to compare every public file and the update endpoint. On failure, return to the recorded version.

## Maintainer verification for future releases

Keep a record of the exact application and template revisions. For a preview, verify the public handoff, clean managed installation, privacy, single-writer storage and recovery. Keep an unverified template off the public site. Complete the remaining checks below before describing a release as fully tested for independent Free workspaces. To disable the button, clear `verifiedTemplateCode` in `apps/web/src/railway-setup.ts` and restore the matching website tests. Guests and existing hosts never need a template.

Use the [composer settings](../deploy/railway/template-spec.json) as a checklist. They are not an importable template. The checklist deliberately leaves the application commit, checksums and ingress confirmation blank. Review them for each new build. Startup refuses unreviewed ingress. Never ask a host to bypass that check.

1. In a dedicated, authorized test workspace establish what reaches a disposable HTTP service when the edge receives ordinary browser traffic. Verify the authoritative HTTPS hostname, scheme, origin and [remote IP](https://docs.railway.com/networking/public-networking/specs-and-limits) for two networks. Confirm a client cannot supply the effective identity, including through forwarding headers. Permit no other service, private caller, custom domain, TCP proxy or additional listener. Reject missing and ambiguous headers. IP addresses separate rate-limit buckets only. Owner, grant and membership checks still apply. If provenance or isolation cannot be assured, stop. The review setting records a decision and cannot establish trust.
2. Package the reviewed application commit with the commands above. Commit only those generated files under `deploy/railway/dist` in the public WatchSesh repository. The source on main can be newer than this directory, which changes only with a release. The root of the editable project has no deployment Dockerfile. GitHub builds the public image from the checked context with the pinned Node base and workerd package. In the template, set the source to the image `ghcr.io/golps/watchsesh:stable`. Turn on [automatic updates](https://docs.railway.com/deployments/image-auto-updates) to the latest tag, every day from 10:00 to 14:00 UTC. No registry credentials or GitHub installation by the host should be necessary. Confirm that during a clean deployment.
   - Record the application revision, distribution commit, context tree, SHA-256 of `payload-lock.json` and the actual deployed build ID. Verify an anonymous checkout matches the audited files, and that the image can be pulled anonymously. Check the Dockerfile and ignore file separately. The image revision identifies the application commit. The `stable` tag moves, so verify the exact digest in the deployment before sharing. Stop if another version can deploy unexpectedly.
   - For a first rehearsal, use **Templates → New Template**. For updates, review the existing template and confirm that its source is still the `stable` image with automatic updates on. Verify one service, one region, one replica, a generated HTTPS domain and HTTP port 8080. Bind workerd only to loopback. Keep the service in a dedicated project. Do not add a sidecar or supply a customer token.
3. Attach a single [volume](https://docs.railway.com/volumes) at `/data`. Check the real mount and persistent `/data/watchsesh` directory with mode 0700 and process UID 1000. Use the [secret generator](https://docs.railway.com/templates/create#template-variable-functions) from the settings file. Confirm separate installations generate different keys, the host can retrieve their own, and a restart preserves the existing key. Do not log keys or store them in links, images, screenshots or support reports.
4. In the template composer, open the service’s **Variables** tab. Set the [deployment variables](https://docs.railway.com/variables/reference#user-provided-configuration-variables) from `service.variables` to `RAILWAY_DEPLOYMENT_DRAINING_SECONDS=30` and `RAILWAY_DEPLOYMENT_OVERLAP_SECONDS=0`. Both default to zero. Set `RAILWAY_HEALTHCHECK_TIMEOUT_SEC=45` for the startup check. The 30-second [shutdown window](https://docs.railway.com/deployments/deployment-teardown) gives workerd up to 26 seconds to exit and leaves four seconds for the container to finish.
5. Check [readiness](https://docs.railway.com/deployments/healthchecks) at `/_railway/ready` on the exact probe hostname, including a failed start. Verify the installed deployment digest, build metadata, all three download hashes, demo video seeks, owner unlock and denial. Match the configured one CPU, 500 MB, persistent volume and restart policy. Keep the startup healthcheck enabled. Leave optional [Liveness Checks](https://railway.com/changelog/2026-12-11-railway-websites) off under **Settings → Feature-flags**.
6. Open the exact share link as a new host outside the author’s workspace. Complete a clean deployment with no manual fixes. On that exact service, check **Variables** and the active deployment settings for 30 seconds of draining and zero overlap. Record both values with the template revision, deployment ID and image digest. Stop if the settings are missing, overridden or unverifiable. Use separate profiles and networks for host and guest. Exercise fresh installation, permission cancellation and retry, paired invite, HTTPS and WSS, chat, Play, Pause, seek and rejoin. Check three rate-limit bindings and wrong-origin refusal.
7. Keep two viewers in a disposable room with a saved chat message and a known paused position. Restart the service on the same volume, then repeat with a redeploy of the same image to exercise teardown. For each operation, use deployment events and exit status to confirm SIGTERM and a clean exit within the 30-second window. Look for `WatchSesh stopped cleanly after SIGTERM` and the elapsed time in the outgoing container’s logs. This line is written only on a successful process exit after workerd has exited with status zero. A removed deployment alone does not confirm a graceful stop. Reject a forced kill or a second database writer. A volume handoff can interrupt connections briefly. Each time, unlock with the original owner key, reconnect using the original still-valid invite and confirm the room, message and position survived. Resume playback on both clients. Failed recovery or a second writer blocks release. If a provider restart supplies no shutdown record, leave graceful restart unverified and test recovery after abrupt termination separately. A successful redeploy only proves the redeploy path.
8. Separately test [idle and wake](https://docs.railway.com/deployments/serverless) on the actual Free plan. Disconnect clients, confirm Liveness Checks remain off and let the service sleep without polling or uptime monitors. Check metered usage. A room can expire before the service sleeps. Reopen an expired invite in a browser that still has its old session saved. On the first attempt the page should ask for a fresh invite, preserve the original link and avoid opening a player. Verify a new room works with both returning viewers. For a gateway error before the page opens, retry the full invite. An already paired desktop extension may retry that navigation. Once loaded, the client can retry transient discovery, access and initial connection failures. No chat or owner mutation is repeated.
9. Verify the service name, icon, description, template author and source as a signed-out visitor and a nonmember. Follow public source and revision links through the repository, commit attribution, any registry or package pages, image labels and build attestations. Check for personal names, contact information and identifying links separately from the displayed workspace name. Keep the deploy action closed if the intended publisher cannot be confirmed or the hosting flow exposes personal information. After review, enable **Deploy on Railway** on the official site by setting `verifiedTemplateCode` to the checked code from the official deploy button link on Railway. Update the website tests for that release, keeping coverage for the disabled state. Use only the exact template URL tested above. Confirm the site does not pass a guest invitation or a credential. A [Marketplace listing](https://docs.railway.com/templates/publish-and-share) is optional and has additional publication requirements. A raw repository or image URL cannot replace the configured template.

## Rollback and compatibility

Keep the previous website artifact, ZIP checksums, deployment ID and template revision. If a new-host check fails, [move `stable` back](#publish-the-ready-made-image) to the previous version, revert the commit that published `deploy/railway/dist` on main, and verify the public target. Tags named `railway-<version>-<commit>` hold the builds from before 1.7.2. If the website has changed, restore the matching site deployment and recheck both from the previous release checkout. Keep existing rooms reachable and preserve the serving API and release metadata together. For an existing Railway host, stop the sole writer, verify a restorable backup, and restore the previous compatible image with the same volume, address and key. Recheck readiness, unlock and a still-valid invitation. Never restore a database over an active writer.

No room data moves between providers. Existing Cloudflare installations keep their host origins, invitations, storage and settings. WatchSesh does not control other people’s `workers.dev` addresses. Do not redirect their invites, change DNS or replace an active site with a static build. Any future retirement needs separate authorization, a way to stop new room creation without closing current rooms, expiry of outstanding grants and rooms, and a tested rollback. Maintenance mode closes rooms and is unsuitable for draining.
