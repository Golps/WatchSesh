# Run WatchSesh for your group

Only the person setting up the site needs a Cloudflare account. Share the full invite from your own site so your friends reach the right room.

- **WatchSesh.com** offers extension downloads and host setup. Its own guest links open the desktop extension or guide guests through installation. A phone can copy the invite for a computer. The dashboard there belongs to the site operator.
- **A new site from either [host setup choice](https://watchsesh.com/host)** uses the [published 1.4.0 source](https://github.com/Golps/WatchSesh/tree/35d43e0590462fcea7e6c804f169a437d06ddf5c). Its own address supports phone and desktop browser chat, short codes and extension playback.
- **An existing self-hosted 1.4.0 site** keeps those same options. Your rooms, invitations and dashboard stay on your server. No upgrade is needed for the WatchSesh.com change.

## Guided setup

[Host your own](https://watchsesh.com/host) offers two ways to follow the same instructions. If you have a working site, [connect your extension and create a room](#finish-your-first-room). If setup was interrupted, [resume from your original folder](#interrupted-setup).

- **Get help from AI** → **Copy AI setup prompt**. Paste it into any AI chat for one step at a time. A chat can explain what you see without controlling your computer. If you explicitly ask a capable tool to help, limit it to downloading the public source and checking the build locally.
- **Set it up yourself** opens the steps and copyable commands on the page. No AI is required.

Both choices use the experimental [local helper](https://github.com/Golps/WatchSesh/blob/35d43e0590462fcea7e6c804f169a437d06ddf5c/scripts/setup.mjs). You run it and sign in yourself. Keep passwords, tokens, device codes and private logs out of chat. There’s no WatchSesh installer service or GitHub sign-in.

### What you need

- A free Cloudflare account where you can create a new Worker called `watchsesh`. Check **Workers & Pages** first. Leave existing Workers and addresses alone.
- A private terminal on Mac or Linux with [Git](https://git-scm.com/downloads), [the latest Node.js 24.x](https://nodejs.org/en/download) and [pnpm 11.25.0](https://pnpm.io/installation).

Cloudflare runs WatchSesh once setup finishes. You can turn off the setup computer. On Windows, open your own dashboard or a friend’s invitation in a [supported desktop browser](support-matrix.md). Native PowerShell and Windows Subsystem for Linux (WSL) haven’t been verified for setup.

### Download and check

Use **Copy download command** in a new folder. It verifies the [v1.4.0 release](https://github.com/Golps/WatchSesh/releases/tag/v1.4.0) commit and tree before checking out the files. Continue in that window only after **WatchSesh 1.4.0 ready**. To check the package without Cloudflare access, run this in the release folder.

```sh
node scripts/setup.mjs 35d43e0590462fcea7e6c804f169a437d06ddf5c --check
```

**Checked release package** confirms a local build only. A fresh deployment with the published helper still needs end-to-end verification.

### Cloudflare permissions

**Before using Copy setup command**, decide whether the access is acceptable. The helper invokes [Wrangler device login](https://developers.cloudflare.com/workers/wrangler/commands/general/) with `account:read` and `workers_scripts:write`. Wrangler also requests offline access. The grant can create, edit and [delete](https://developers.cloudflare.com/api/workers/methods/delete/) Workers. It covers **every Worker in that account** and may extend to multiple accounts. Choosing an account later in Terminal limits where the helper sends writes. It cannot narrow the grant. Cancel if you can’t restrict consent to the intended account. You can still do the local check or connect to an existing site.

- **New site.** [Creating a Worker](https://developers.cloudflare.com/api/workers/methods/create/) requires Workers product Admin or the legacy Workers Scripts Write permission. [Individual Worker roles](https://developers.cloudflare.com/changelog/post/2026-09-15-granular-worker-permissions/) cannot create one. [Wrangler login](https://developers.cloudflare.com/workers/authorization/) does not support granular Worker authorization.
- **First deployment.** Three SQLite-backed [Durable Object classes](https://developers.cloudflare.com/workers/authorization/durable-objects/) inherit the Worker’s permissions. There is no separate Durable Object grant. The version API supports migrations, but [opening an asset upload session](https://developers.cloudflare.com/api/workers/assets/upload/methods/create-session/) still lists Workers Admin or Workers Scripts Write. Creating an empty Worker first does not establish that per-Worker access can finish this setup. The helper refuses an unrelated existing Worker.
- **Later updates.** An [individual Worker Editor](https://developers.cloudflare.com/workers/authorization/workers/) can deploy [code versions](https://developers.cloudflare.com/api/workers/versions/methods/create/) to that existing Worker. This does not establish permission for new assets, a new account address or route changes. The helper is for first setup only.

### Create a site

1. Run `node scripts/setup.mjs 35d43e0590462fcea7e6c804f169a437d06ddf5c` in the same folder. Keep the terminal private and use the official Cloudflare sign-in. Never send a code to anyone.
2. Select your account by name and ID. Verify **Workers Free** in the dashboard. The helper cannot check your plan. Stop on a paid or unclear plan.
3. If prompted for a first address, open [Workers & Pages](https://dash.cloudflare.com/?to=/:account/workers-and-pages) on that account. Choose **Account details → Subdomain**. After the first free `workers.dev` address appears, type `CHECK` in Terminal. Keep any existing address.
4. Check the proposed site address and account before typing `FREE`. Save a separate random dashboard password of 32–256 letters and digits. Enter it twice at the hidden prompts.
5. The helper reserves the name, checks ownership, uploads the site and sets the password as a Worker secret. The first deployment includes room storage, three rate limits, playback and text chat. Calls stay off.
6. Wait for **Your site passed its checks** and bookmark the HTTPS link ending in `/install#host`. Check for any logout warning. If setup stops, [check what was created before retrying](#interrupted-setup).

### Finish your first room

Open the saved setup link on the computer you use for video. Install the extension or choose **Installed? Connect to host**. Confirm the exact site in the WatchSesh popup, grant access only there and choose **Check connection** on your site. A responding extension skips installation. If access is denied or an add-on expires, open the same setup link to reconnect.

On your own site, open **Host dashboard**, unlock with your saved password and choose **Create first room**. Connect your video before copying the invitation so you get the host controls. Guests can join with your link, use a code on your site, or chat in a phone browser. Guests never need a hosting account. A code on another site can identify an entirely different room.

### Interrupted setup

Retry from the same checkout with `node scripts/setup.mjs "$(git rev-parse HEAD)"`. Keep `.git/watchsesh-setup.json` in that folder. It records the release, account, address, Worker identity, tag and write status. It contains no password or token. Only an empty reservation with the same identity can be continued. A submitted release is checked by reads only. If ownership or a response remains uncertain, inspect **Workers & Pages** in that account. Never delete or redeploy a Worker just to retry. A second process is blocked by a lock file. After a crash, check the process ID in `.git/watchsesh-setup.json.lock` and remove only that lock once setup has stopped.

Wrangler requests offline access and stores credentials in a temporary private folder for this setup. The helper requests logout for that session and removes the folder on exit. Your usual Wrangler profile is separate. Forced termination may leave credentials in a `watchsesh-login-` folder under your system temporary directory. Check the authorization in Cloudflare and remove only that setup folder after a crash. A cancelled command cannot undo an accepted write. Rerunning setup cannot upgrade or roll back a site. Review the site’s existing configuration, storage, rate limit namespaces and migrations separately before an upgrade.

## Developer setup using a connected repository

For repository-backed updates, expand **Other ways to host on Cloudflare** in the [README](../README.md#for-developers). Check the default branch and permissions before using the deploy button.

This optional path copies the default branch to GitHub or GitLab and may create an ongoing Workers Builds credential. The complete deployment flow is unverified. Stop if the intended account and source are unclear, if any unrelated site would be affected or if a new token would be created automatically.

1. From the published template, choose **Deploy to Cloudflare**. Sign in to Cloudflare and connect the GitHub or GitLab account where you want the project copy. Use the repository root as the project directory.
2. Choose a name for your copy. In the same Cloudflare setup form, **SERVICE_ADMIN_KEY** is a new password you choose for your WatchSesh dashboard. Generate and save 32–256 random letters and numbers in your password manager, paste the password into that field, and confirm deployment. Cloudflare runs the template’s build and deploy commands for you.
3. Bookmark the HTTPS address Cloudflare shows after deployment. The default address ends in `workers.dev`. On your site, open `/owner`, unlock it with your owner key and start a room. Keep this key in your password manager for future rooms.
4. Send the room’s invite link to your friends. A friend already on your WatchSesh site can enter just the room code. If you set a room password, share it privately too. Guests choose a display name and join. Each invite belongs to one room on one host.

Cloudflare provisions the room storage using the template’s SQLite Durable Object migrations. The default installation needs one owner-provided secret. Chat and playback use the host’s Workers allowance. Optional calling has separate provider configuration and usage. [Cloudflare deployment flow](https://developers.cloudflare.com/workers/platform/deploy-buttons/)

### If the dashboard won't unlock

Check that you are on your own Worker’s `/owner` page. If the password is lost or outside the 32–256 character range, generate a replacement in your password manager. In Cloudflare, open **Workers & Pages**, select your Worker, and go to **Settings → Variables and Secrets**. Edit `SERVICE_ADMIN_KEY` as a **Secret**, save it, and select **Deploy**. Return to your existing site and unlock it with the new password. You can keep the same Worker and address. [Cloudflare’s secret settings](https://developers.cloudflare.com/workers/configuration/secrets/)

## Install the extension

Guests on a self-hosted 1.4.0 site can enter the browser lobby and chat before installing. Use the desktop extension for synchronized video on any host and for all guest chat on WatchSesh.com.

Open the full invite on a computer. If WatchSesh already connects to this host, the invite can open the video directly. Otherwise, keep the invite open through installation. Click WatchSesh in the toolbar, paste the full invite if needed, check the displayed host and choose **Connect to host**. Allow access only to that site. Return to the original invite. Enter the room password if requested.

![The Connect step on a WatchSesh.com guest invitation, showing Copy link and Check connection](screenshots/desktop-invite.webp)

_The Connect step shows the host address. Use the real WatchSesh button in your browser toolbar to grant access._

The install page offers a store link when the host configures a published listing. Choose the instructions for your desktop browser.

- **Chrome or Edge:** Unzip the download and load the folder containing `manifest.json` from the browser’s extensions page in developer mode. Keep that folder in place.
- **Firefox:** Open `about:debugging#/runtime/this-firefox`, choose **Load Temporary Add-on**, and select the ZIP. Repeat after restarting Firefox. [Mozilla’s installation guide](https://extensionworkshop.com/documentation/develop/temporary-installation-in-firefox/)
- **Safari 18.4 or later on a Mac:** Under **Safari → Settings → Advanced**, enable **Show features for web developers**. Under **Developer**, choose **Add Temporary Extension** and select **watchsesh-safari.zip** directly from Downloads. Leave it zipped. If Safari expanded the ZIP, select the whole folder containing `manifest.json`. Safari removes a temporary extension when you quit or after 24 hours. [Apple’s installation guide](https://developer.apple.com/documentation/safariservices/running-your-safari-web-extension)

For permanent installation from your own website, package WatchSesh as a macOS app. On a Mac with full Xcode, build the Safari resources, run `pnpm safari:wrapper`, and open the generated project. The publisher needs an Apple Developer Program membership to sign the app and its extension with Developer ID and notarize the app before distribution. Guests can then open the app once and enable WatchSesh in Safari settings. [Apple’s distribution guide](https://developer.apple.com/documentation/safariservices/distributing-your-safari-web-extension)

### If an invitation won’t open

- **On a phone** at WatchSesh.com, choose **Copy invite link** and send it privately to your computer. If copying is unavailable, select the full link shown and copy it manually. Keep the part starting with `#room=`.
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

Upgrade the Worker and install the new extension on each viewer’s device to get the new capacity, call pages and room-specific playback controls. Older servers still admit four players. Downloading an extension does not upgrade a self-hosted server.

## Optional voice and video

Start with playback and chat. To enable calls later, configure the host’s Realtime SFU application ID and token, TURN key ID and token, Cloudflare account ID, and read-only Realtime analytics token as Worker secrets. The bindings are `REALTIME_SFU_APP_ID`, `REALTIME_SFU_APP_TOKEN`, `REALTIME_TURN_KEY_ID`, `REALTIME_TURN_KEY_TOKEN`, `REALTIME_ACCOUNT_ID`, and `REALTIME_ANALYTICS_TOKEN`. Then open the owner page and enable calls. The descriptor reports whether calls are enabled. The token reads aggregate call bandwidth from your account so WatchSesh can pause new media before you exhaust your allowance. You can leave all six secrets unset if you only want chat and playback. Cloudflare metering can lag behind actual usage.

## Publishing a template or store package

Point `WATCHSESH_TEMPLATE_URL` at the reviewed public GitHub or GitLab source repository when building the website, or set the public repository URL as the root package homepage. That URL supplies the source link outside the hosting page. A fork needs its own reviewed release pin and source in the setup prompt before offering a fork-specific installation. Keep the README deployment button pointed at the intended template. For absolute social preview URLs on a custom domain, set the optional website build variable `WATCHSESH_PUBLIC_SITE_URL` to that HTTPS origin. Enter store listing URLs only after those listings exist. The browser code, images, and scripts are packaged with the extension. The connected server supplies room data.

To prepare a separate public website, run `pnpm build` and then `pnpm build:site`. Serve only `dist/site/` with static asset headers and 404 responses for missing paths. This build has no dashboard, pairing API, room WebSocket or installer service. It preserves the demo, downloads, source link and the legacy extension build metadata alias. Never switch an active room server to this build until it has drained.

The repository’s root Wrangler config is the installable template. Keep any existing hosted deployment, deployment credentials, Git history, operations notes, and private release workflow out of a new public source repository. Check the actual source and archives before publishing them.

On a call with more than four people, the player requests the smaller video layer for at most four visible cameras. Audio stays connected across pages. The movie still comes from each viewer’s streaming service. If playback stalls, incoming call video can pause to protect playback.

For planning, the server conservatively estimates a two-hour call with ten microphones and ten cameras at about 19.4 GB of outbound traffic if every track reaches every other viewer. The estimate allows for older clients. Actual usage varies with page selection, network conditions, retries and relays. Check [Cloudflare Realtime pricing](https://developers.cloudflare.com/realtime/sfu/platform/pricing/) and monitor the account’s combined SFU and TURN usage. WatchSesh applies a rolling 31-day allowance, cutting video first at 900 GB and voice at 950 GB. These checks cannot guarantee a zero bill.
