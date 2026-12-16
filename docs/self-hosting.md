# Run WatchSesh for your group

**Joining someone?** [Install the extension](#install-the-extension) on a computer and open the full invite your host sent. No hosting account is needed. A short code works only on the server where the room was created.

## Guided setup

- **New hosts** can open [Host your own](https://watchsesh.com/host) and choose **Deploy on Railway**. Sign in to Railway and review one service and its volume before confirming **Deploy**. Save the generated `SERVICE_ADMIN_KEY` privately from **WatchSesh → Variables**. Open and bookmark the new site, then choose **Host your own → Connect this site**. The [Railway preview](railway.md) supports synced playback and text chat. [Free](https://docs.railway.com/pricing/free-plan) includes $5 of shared monthly usage and stops at the limit. Check the workspace has room for one project and one volume. Trial limits differ.
- **Already have a site?** Open `/install#host` on that exact HTTPS address, then [finish your first room](#finish-your-first-room). An existing Cloudflare server keeps its dashboard, room storage, invitations, browser chat, extension pairing and any existing call settings for older clients. No migration is needed.
- **WatchSesh.com** offers downloads and guided setup. Official guest invitations open the desktop extension or guide guests through installation. Phones can copy the full invite for a computer. The dashboard there belongs to the site operator.

### Finish your first room

Connect from your own site on the computer you use for video. If needed, [install the extension](#install-the-extension). Check the site shown in the popup before granting access. Reopen that same setup link if you declined permission, switched hosts or reinstalled the extension.

Open **Host dashboard** on that site. Enter your owner key and choose **Create first room** or **Create a room**. Choose a video and connect it before sending invitations, so you get host controls. Choose **Copy invite link**. Share a room password separately. Independent 1.4.0 sites also support chat from a phone browser.

## Existing Cloudflare sites and developer tools

The following sections cover Cloudflare-specific tools and recovery. You never need a deployment command to join or pair with a running site. The older **Copy AI setup prompt** installed the [1.4.0 source](https://github.com/Golps/WatchSesh/tree/35d43e0590462fcea7e6c804f169a437d06ddf5c). For an interrupted session, see [agent-assisted setup](#agent-assisted-setup).

The old setup prompt used a Mac or Linux workspace with a POSIX shell, Git, Node.js 24.22.1 and pnpm 11.25.0. We haven’t verified those setup commands in native PowerShell or WSL. Once the site exists, Windows users can watch in a [supported desktop browser](support-matrix.md). Cloudflare runs the server even when the setup computer is off.

### Optional local helper for developers

Use a Mac or Linux computer with [Git](https://git-scm.com/downloads), [Node.js 24](https://nodejs.org/en/download) and [pnpm 11.25.0](https://pnpm.io/installation). Keep one folder for the checkout. Git reads the public project anonymously. No Git hosting login, pasted Cloudflare token, WatchSesh installer service or running computer is needed after deployment.

The local helper is experimental. A build check does not verify that a new site can be deployed.

1. Use a fresh checkout of the [published v1.4.0 release](https://github.com/Golps/WatchSesh/releases/tag/v1.4.0) at commit `35d43e0590462fcea7e6c804f169a437d06ddf5c`. Run `node scripts/setup.mjs 35d43e0590462fcea7e6c804f169a437d06ddf5c --check` to build locally without signing in. The following steps describe what the interactive helper does if run without `--check` in a private terminal. It first verifies the release and tag, then builds the Worker, site and browser downloads from the pinned source.
2. [Wrangler](https://developers.cloudflare.com/workers/wrangler/commands/general/) opens Cloudflare device authorization. Review the account-read and Workers script permissions. They can reach multiple accounts. Approve only your own request. Never share the code. Select the intended account by name and ID. Verify **Workers Free** in your dashboard. This tool has no billing permission and cannot check your plan. Stop on a paid or unclear plan.
3. If the address is missing, open [Workers & Pages](https://dash.cloudflare.com/?to=/:account/workers-and-pages) for the same account. Check **Account details → Subdomain** and wait for the address to settle. Set a first free `workers.dev` address only if prompted. Keep any existing one. The helper rechecks this value without changing it.
4. Confirm the exact account, plan and proposed address. Save a new random dashboard password of 32–256 letters and digits in your password manager. Enter it twice at the local masked prompt. Use a separate password from your Cloudflare login.
5. The helper reserves a new Worker called `watchsesh`. It checks the Worker ID and ownership tag, uploads the assets and deploys the first version with your password as an encrypted Worker secret. Three SQLite Durable Object classes and three rate limit bindings support playback and chat. Calls stay off. An existing site blocks creation. Only the confirmed account receives deployment requests.
6. Wait for matching site, access policy, build, dashboard, invitation, setup and download checks. Bookmark your HTTPS link ending in `/install#host`. Reopen that link for another device without deploying again.

### Interrupted setup

Retry from the same checkout with `node scripts/setup.mjs "$(git rev-parse HEAD)"`. Keep `.git/watchsesh-setup.json` in that folder. It records the release, account, address, Worker identity, tag and write status. It contains no password or token. Only an empty reservation with the same identity can be continued. A submitted release is checked by reads only. If ownership or a response remains uncertain, inspect **Workers & Pages** in that account. Never delete or redeploy a Worker just to retry. A second process is blocked by a lock file. After a crash, check the process ID in `.git/watchsesh-setup.json.lock` and remove only that lock once setup has stopped.

Wrangler requests offline access and stores credentials in a temporary private folder for this setup. The helper requests logout for that session and removes the folder on exit. Your usual Wrangler profile is separate. Forced termination may leave credentials in a `watchsesh-login-` folder under your system temporary directory. Check the authorization in Cloudflare and remove only that setup folder after a crash. A cancelled command cannot undo an accepted write. Rerunning setup cannot upgrade or roll back a site. Review the site’s existing configuration, storage, rate limit namespaces and migrations separately before an upgrade.

## Agent-assisted setup

Only approve a temporary [account API token](https://developers.cloudflare.com/fundamentals/api/get-started/account-owned-tokens/) for **Workers Scripts Edit** on the exact account you chose. This permission can edit **every Worker in that account**. You need authority to create and revoke the token. Check the account name, ID, Free plan and saved permission with your agent. The token must expire within an hour. The agent must revoke it after deployment checks, including on failure. Check that it is gone if the session is interrupted.

If your account has no workers.dev address, use **Workers & Pages → Account details → Subdomain** to choose one before continuing. Save a separate random dashboard password of 32–256 letters and digits in a password manager. Use protected entry only. Never send passwords or tokens in chat. Your agent should give you a verified setup link ending in `/install#host`. Bookmark it. A partial setup can leave a Worker reserved. Keep the private receipt and use read-only recovery before taking further action. Never repeat deployment to fix pairing.

## Developer setup using a connected repository

The [Cloudflare developer shortcut](https://deploy.workers.cloudflare.com/?url=https%3A%2F%2Fgithub.com%2FGolps%2FWatchSesh) copies the default branch. It is unverified end to end. Review the source, selected account and requested permissions before continuing.

This developer route can request broad permissions. Stop if the intended account and source are unclear, if any unrelated site would be affected or if a new token would be created automatically.

1. From the published template, choose **Deploy to Cloudflare**. Sign in to Cloudflare and connect the GitHub or GitLab account where you want the project copy. Use the repository root as the project directory.
2. Choose a name for your copy. In the same Cloudflare setup form, **SERVICE_ADMIN_KEY** is a new password you choose for your WatchSesh dashboard. Generate and save 32–256 random letters and numbers in your password manager, paste the password into that field, and confirm deployment. Cloudflare runs the template’s build and deploy commands for you.
3. Bookmark the HTTPS address Cloudflare shows after deployment. The default address ends in `workers.dev`. On your site, open `/owner`, unlock it with your owner key and start a room. Keep this key in your password manager for future rooms.
4. Send the room’s invite link to your friends. A friend already on your WatchSesh site can enter just the room code. If you set a room password, share it privately too. Guests choose a display name and join. Each invite belongs to one room on one host.

Cloudflare provisions the room storage using the template’s SQLite Durable Object migrations. The default installation needs one owner-provided secret. Chat and playback use the host’s Workers allowance. No voice or video service is required. [Cloudflare deployment flow](https://developers.cloudflare.com/workers/platform/deploy-buttons/)

### If the dashboard won't unlock

For a Cloudflare site, check that you are on your own Worker’s `/owner` page. If the password is lost or outside the 32–256 character range, generate a replacement in your password manager. In Cloudflare, open **Workers & Pages**, select your Worker, and go to **Settings → Variables and Secrets**. Edit `SERVICE_ADMIN_KEY` as a **Secret**, save it, and select **Deploy**. Return to your existing site and unlock it with the new password. You can keep the same Worker and address. [Cloudflare’s secret settings](https://developers.cloudflare.com/workers/configuration/secrets/)

## Install the extension

Guests on a self-hosted 1.4.0 site can enter the browser lobby and chat before installing. Use the desktop extension for synchronized video on any host and for all guest chat on WatchSesh.com.

Open the full invite on a computer. If WatchSesh already connects to this host, the invite can open the video directly. Otherwise, keep the invite open through installation. Click WatchSesh in the toolbar, paste the full invite if needed, check the displayed host and choose **Connect to host**. Allow access only to that site. Return to the original invite. Enter the room password if requested.

![The Connect step on a WatchSesh.com guest invitation, showing Copy link and Check connection](screenshots/desktop-invite.webp)

_The Connect step shows the host address. Use the real WatchSesh button in your browser toolbar to grant access._

A ZIP installation needs a manual update. Use the latest package from [WatchSesh.com](https://watchsesh.com/install) if your server still offers an older download. In Chrome or Edge, replace the files in the same unpacked folder and choose **Reload** on the extensions page. For a temporary Firefox or Safari installation, load the new package again. Reopen your original invite if the browser asks you to pair again.

The install page offers a store link when the host configures a published listing. Choose the instructions for your desktop browser.

- **Chrome or Edge:** Unzip the download and load the folder containing `manifest.json` from the browser’s extensions page in developer mode. Keep that folder in place.
- **Firefox:** Open `about:debugging#/runtime/this-firefox`, choose **Load Temporary Add-on**, and select the ZIP. Repeat after restarting Firefox. [Mozilla’s installation guide](https://extensionworkshop.com/documentation/develop/temporary-installation-in-firefox/)
- **Safari 18.4 or later on a Mac:** Under **Safari → Settings → Advanced**, enable **Show features for web developers**. Under **Developer**, choose **Add Temporary Extension** and select **watchsesh-safari.zip** directly from Downloads. Leave it zipped. If Safari expanded the ZIP, select the whole folder containing `manifest.json`. Safari removes a temporary extension when you quit or after 24 hours. [Apple’s installation guide](https://developer.apple.com/documentation/safariservices/running-your-safari-web-extension)

For permanent installation from your own website, package WatchSesh as a macOS app. On a Mac with full Xcode, build the Safari resources, run `pnpm safari:wrapper`, and open the generated project. The publisher needs an Apple Developer Program membership to sign the app and its extension with Developer ID and notarize the app before distribution. Guests can then open the app once and enable WatchSesh in Safari settings. [Apple’s distribution guide](https://developer.apple.com/documentation/safariservices/distributing-your-safari-web-extension)

### If an invitation won’t open

- **On a phone** at WatchSesh.com, choose **Copy invite link** and send it privately to your computer. If copying is unavailable, select the full link shown and copy it manually. Keep the part starting with `#room=`.
- **Site waking up.** If an idle host shows a gateway error before the page loads, wait a moment and reopen the same full invitation. The page cannot retry until it loads.
- **No response or cancelled permission.** Reopen the same invite. Open WatchSesh in the toolbar, verify the address and try **Connect to host** again. Use **Check connection** or reload the invite after granting access. You don’t need to deploy again.
- **Already watching on another site.** Keep the new invitation open and leave the first room. In WatchSesh, check the new address. If the extension still shows the old one, choose **Change host** and paste the new full link. If you pasted the link into **Invite link or code**, choose **Connect to this host**. A short code alone cannot identify a different host.
- **Wrong password, invalid or expired link.** Get the room password privately from the host. Never use the owner key. If the room ended or the link is incomplete, ask for a fresh full invite.
- **Room full.** Wait for a seat and retry. The 1.4.0 extension may suggest website chat. That option is available on independent 1.4.0 sites only.

## Manual deployment and local development

Use Node.js 24 and the pnpm version in `package.json`. Build from the repository root:

```sh
pnpm install --frozen-lockfile
pnpm build
```

To test locally, save a development-only `SERVICE_ADMIN_KEY` in an ignored root `.dev.vars` file and run `pnpm run dev:community`. Open the localhost URL printed by Wrangler. Ordinary published extension builds require HTTPS. For local pairing tests only, build a browser directly with `WATCHSESH_EDITION=community WATCHSESH_TEST_LOOPBACK=1 pnpm build:chrome` (or the Firefox or Safari build command). Use `pnpm build` again to generate distribution archives.

For a local build check on a clean release checkout, run `node scripts/setup.mjs "$(git rev-parse HEAD)" --check`. It builds from local Git, installs dependencies and runs the repository’s Wrangler dry run. It skips sign-in, publication checks and deployment. Never upload secrets by name to an unverified destination.

If you install multiple independent copies in one Cloudflare account, give each copy distinct numeric `namespace_id` values in the `ratelimits` section of `wrangler.jsonc`. Copies with matching IDs can share request counters. A single installation can keep the defaults. [Cloudflare rate limiting](https://developers.cloudflare.com/workers/runtime-apis/bindings/rate-limit/)

## Room size and upgrades

Each room has ten playback seats including the host. The first person to connect a player becomes the room host. On self-hosted 1.4.0 sites, website chat has ten separate places. A disconnected viewer has up to a minute to reclaim their seat. Those sites can still accept a website chat guest when all playback seats are taken if chat has space.

Upgrade the Worker and install the new extension on each viewer’s device to get the new capacity and room-specific playback controls. Older servers still admit four players. Downloading an extension does not upgrade a self-hosted server.

## Optional voice and video

**Older extensions only.** Version 1.5.2 uses text chat on every host. No server setting can enable calls in this version. If a Cloudflare server already has a calling provider configured, the owner can manage older clients under **Calls on older extensions**. The Railway template has no calling provider.

The legacy Cloudflare bindings are `REALTIME_SFU_APP_ID`, `REALTIME_SFU_APP_TOKEN`, `REALTIME_TURN_KEY_ID`, `REALTIME_TURN_KEY_TOKEN`, `REALTIME_ACCOUNT_ID`, and `REALTIME_ANALYTICS_TOKEN`. Leave all six unset for playback and chat. The legacy usage check reads aggregate bandwidth and can lag behind actual usage.

In an older extension with more than four callers, the player requests the smaller video layer for at most four visible cameras. Audio stays connected across pages. The movie still comes from each viewer’s streaming service. If playback stalls, incoming call video can pause to protect playback.

For planning, the server conservatively estimates a two-hour call with ten microphones and ten cameras at about 19.4 GB of outbound traffic if every track reaches every other viewer. The estimate allows for older clients. Actual usage varies with page selection, network conditions, retries and relays. Check [Cloudflare Realtime pricing](https://developers.cloudflare.com/realtime/sfu/platform/pricing/) and monitor the account’s combined SFU and TURN usage. WatchSesh applies a rolling 31-day allowance, cutting video first at 900 GB and voice at 950 GB. These checks cannot guarantee a zero bill.

## Publishing a template or store package

Point `WATCHSESH_TEMPLATE_URL` at the reviewed public GitHub or GitLab source repository when building the website, or set the public repository URL as the root package homepage. That URL supplies the source link outside the hosting page. This source URL does not configure a Railway template. A fork must review and verify its own deployment target before linking it. For absolute social preview URLs on a custom domain, set the optional website build variable `WATCHSESH_PUBLIC_SITE_URL` to that HTTPS origin. Enter store listing URLs only after those listings exist. The browser code, images, and scripts are packaged with the extension. The connected server supplies room data.

To prepare a separate public website, run `pnpm build` and then `pnpm build:site`. Serve only `dist/site/` with static asset headers and 404 responses for missing paths. This build has no dashboard, pairing API, room WebSocket or installer service. It preserves the demo, downloads, source link and the legacy extension build metadata alias. Never switch an active room server to this build until it has drained.

The repository’s root Wrangler config is the installable template. Keep any existing hosted deployment, deployment credentials, Git history, operations notes, and private release workflow out of a new public source repository. Check the actual source and archives before publishing them.
