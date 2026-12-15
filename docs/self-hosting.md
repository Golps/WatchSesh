# Host on an existing WatchSesh site

**New site setup is paused.** [Host or join](https://watchsesh.com/host) helps you connect a site you already run or check the release on your computer. Neither path needs a Cloudflare login or a token.

- **Joining a friend?** [Install the desktop extension](#install-the-extension) and open the full invitation from your host. No hosting account is required. On a phone, keep the link for your computer.
- **WatchSesh.com** offers extension downloads and an invite handoff. Its dashboard belongs to its operator. A friend's room lives at the address in their link.
- **Existing independent 1.4.0 sites** keep browser chat, short room codes on their own address and extension playback. Nothing here moves rooms or changes their invitations.

## Guided setup

Choose **Connect my site**. Open the HTTPS bookmark for your own site ending in `/install#host`. If you only have the site's address, enter it on WatchSesh.com and choose **Show my setup link**. Check the address before opening the link. The page formats the link locally. It cannot verify who owns a site. On an independent site with this guide, **Continue on this site** stays on the same server.

**Get help from AI** → **Copy AI prompt** gives an ordinary chat enough information to help one step at a time. It can assist with an existing site, a guest invitation or the optional local check. It does not need access to your computer or cloud account. Only the public download and local check are suitable for optional automation with your permission.

### Finish your first room

Open your setup link on the computer you use for video. Install the extension or choose **Installed? Connect to host**. Check the exact address in the WatchSesh popup, allow access only there and choose **Check connection** if prompted. A responding extension skips installation. Reuse the same link if access is denied or a temporary add-on expires.

Open **Host dashboard** on your site. Unlock it privately, choose **Create first room** or **Create a room**, then connect your video before choosing **Copy invite link**. Guests need the full invite to reach the correct site. Share a room password separately if you set one.

### Download and check

**Check the software locally** tests the [public 1.4.0 release](https://github.com/Golps/WatchSesh/releases/tag/v1.4.0) without publishing anything. It won’t provide a room or invite. No GitHub login or Cloudflare account is needed.

1. Use a Mac or Linux terminal with [Git](https://git-scm.com/downloads), [the latest Node.js 24.x](https://nodejs.org/en/download) and [pnpm 11.25.0](https://pnpm.io/installation). Windows users can connect an existing site from a supported desktop browser. Native PowerShell and WSL are unverified for the local check.
2. Choose **Copy download command** on the page. Run it in a new folder. It verifies the [release commit](https://github.com/Golps/WatchSesh/tree/35d43e0590462fcea7e6c804f169a437d06ddf5c) and source tree. Stop unless you see **WatchSesh 1.4.0 ready**.
3. Choose **Copy check command**. Run the complete line in the same window.

```sh
CI=true node scripts/setup.mjs 35d43e0590462fcea7e6c804f169a437d06ddf5c --check
```

Keep both `CI=true` and `--check`. The [published helper](https://github.com/Golps/WatchSesh/blob/35d43e0590462fcea7e6c804f169a437d06ddf5c/scripts/setup.mjs) refuses to start interactive deployment with this environment setting. Cancel if asked to sign in. **Checked release package** means the local check passed. Stop there.

### Cloudflare permissions

Fresh hosting is blocked until a complete, narrowly authorized deployment is verified. The website offers no deployment command. Do not use an earlier prompt, remove the check flag or create a placeholder site to work around this.

- **New Worker.** [Creating a Worker](https://developers.cloudflare.com/api/workers/methods/create/) requires Workers product Admin or legacy Workers Scripts Write. [Individual roles](https://developers.cloudflare.com/changelog/post/2026-09-15-granular-worker-permissions/) apply to existing Workers. [Wrangler login](https://developers.cloudflare.com/workers/authorization/) does not support granular authorization. The old interactive flow could manage every Worker in the account and possibly additional accounts.
- **First deployment.** [Durable Objects inherit the Worker’s permissions](https://developers.cloudflare.com/workers/authorization/durable-objects/). The [version endpoint](https://developers.cloudflare.com/api/workers/versions/methods/create/) accepts Individual Workers Editor and migration metadata. The [asset upload session](https://developers.cloudflare.com/api/workers/assets/upload/methods/create-session/) lists only Workers Admin or Workers Scripts Write. A code update alone does not supply WatchSesh’s website, downloads or other assets.
- **Existing Worker.** The [Editor role](https://developers.cloudflare.com/workers/authorization/workers/) can deploy code to a specified Worker. A full WatchSesh deployment also needs the assets, SQLite migrations, three rate limits, a dashboard secret and a reachable site. The published helper refuses an unrelated Worker. A complete single-Worker deployment is unverified.

### Interrupted setup

If you used a previous setup tool, check your original site and its saved address first. Do not start over, delete anything or approve new access. Keep the original checkout and its nonsecret `.git/watchsesh-setup.json` receipt. A cancelled command cannot undo an accepted write. Only an empty reservation with the same identity is eligible for resuming in the original tool. If the result is unclear, the site owner can inspect the existing deployment in Workers & Pages.

The previous helper requested Wrangler logout and removed its temporary local profile on exit. A crash may leave a grant or a temporary `watchsesh-login-` folder behind. Review only the authorization for that setup. Do not sign out unrelated sessions.

## Developer setup using a connected repository

Repository-backed hosting is outside the guided flow. [Deploy to Cloudflare](https://developers.cloudflare.com/workers/platform/deploy-buttons/) uses a connected GitHub or GitLab account. [Workers Builds](https://developers.cloudflare.com/workers/ci-cd/builds/configuration/) can automatically create and reuse a deploy token. A [Cloudflare Artifacts repository](https://developers.cloudflare.com/workers/ci-cd/builds/git-integration/artifacts-integration/) avoids an external repository connection, but the build still needs authorization. Neither route is verified for this release under a single-Worker permission. Use the [local check](#download-and-check) to test the package without cloud access.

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

For a local build check on a clean release checkout, run `CI=true node scripts/setup.mjs "$(git rev-parse HEAD)" --check`. It builds from local Git, installs dependencies and runs the repository’s Wrangler dry run. It skips sign-in, publication checks and deployment. Never upload secrets by name to an unverified destination.

If you install multiple independent copies in one Cloudflare account, give each copy distinct numeric `namespace_id` values in the `ratelimits` section of `wrangler.jsonc`. Copies with matching IDs can share request counters. A single installation can keep the defaults. [Cloudflare rate limiting](https://developers.cloudflare.com/workers/runtime-apis/bindings/rate-limit/)

## Room size and upgrades

Each room has ten playback seats including the host. The first person to connect a player becomes the room host. On self-hosted 1.4.0 sites, website chat has ten separate places. A disconnected viewer has up to a minute to reclaim their seat. Those sites can still accept a website chat guest when all playback seats are taken if chat has space.

Upgrade the Worker and install the new extension on each viewer’s device to get the new capacity, call pages and room-specific playback controls. Older servers still admit four players. Downloading an extension does not upgrade a self-hosted server.

## Optional voice and video

Start with playback and chat. To enable calls later, configure the host’s Realtime SFU application ID and token, TURN key ID and token, Cloudflare account ID, and read-only Realtime analytics token as Worker secrets. The bindings are `REALTIME_SFU_APP_ID`, `REALTIME_SFU_APP_TOKEN`, `REALTIME_TURN_KEY_ID`, `REALTIME_TURN_KEY_TOKEN`, `REALTIME_ACCOUNT_ID`, and `REALTIME_ANALYTICS_TOKEN`. Then open the owner page and enable calls. The descriptor reports whether calls are enabled. The token reads aggregate call bandwidth from your account so WatchSesh can pause new media before you exhaust your allowance. You can leave all six secrets unset if you only want chat and playback. Cloudflare metering can lag behind actual usage.

## Publishing a template or store package

Point `WATCHSESH_TEMPLATE_URL` at the reviewed public GitHub or GitLab source repository when building the website, or set the public repository URL as the root package homepage. That URL supplies the source link outside the hosting page. A fork needs its own reviewed release pin and source before offering a local check. For absolute social preview URLs on a custom domain, set the optional website build variable `WATCHSESH_PUBLIC_SITE_URL` to that HTTPS origin. Enter store listing URLs only after those listings exist. The browser code, images, and scripts are packaged with the extension. The connected server supplies room data.

To prepare a separate public website, run `pnpm build` and then `pnpm build:site`. Serve only `dist/site/` with static asset headers and 404 responses for missing paths. This build has no dashboard, pairing API, room WebSocket or installer service. It preserves the demo, downloads, source link and the legacy extension build metadata alias. Never switch an active room server to this build until it has drained.

The root Wrangler config describes the community build. Keep any existing hosted deployment, deployment credentials, Git history, operations notes, and private release workflow out of a new public source repository. Check the actual source and archives before publishing them.

On a call with more than four people, the player requests the smaller video layer for at most four visible cameras. Audio stays connected across pages. The movie still comes from each viewer’s streaming service. If playback stalls, incoming call video can pause to protect playback.

For planning, the server conservatively estimates a two-hour call with ten microphones and ten cameras at about 19.4 GB of outbound traffic if every track reaches every other viewer. The estimate allows for older clients. Actual usage varies with page selection, network conditions, retries and relays. Check [Cloudflare Realtime pricing](https://developers.cloudflare.com/realtime/sfu/platform/pricing/) and monitor the account’s combined SFU and TURN usage. WatchSesh applies a rolling 31-day allowance, cutting video first at 900 GB and voice at 950 GB. These checks cannot guarantee a zero bill.
