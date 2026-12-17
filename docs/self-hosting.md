# Run WatchSesh for your group

**Joining a friend?** [Install the extension](#install-the-extension) on a computer and open the **full invite link**. Guests don’t need a hosting account. A short code works only on the site where the room was created.

## Guided setup

[Host your own](https://watchsesh.com/host) on WatchSesh.com opens the Railway hosting preview. You need a Railway workspace with room for one project and one volume. [Check the plan limits](railway.md#free-plan-and-limits) before deploying.

1. Choose **Deploy on Railway**. Sign in to Railway, review the single WatchSesh service and its volume, then choose **Deploy**.
2. Save the generated `SERVICE_ADMIN_KEY` privately from **WatchSesh → Variables**. This key unlocks the dashboard on your site.
3. Open and bookmark the service’s HTTPS address. Choose **Host your own → Connect this site**. [See the connection screen](railway.md#set-up-your-site).

Already hosting? Open `/install#host` on your existing site and continue below. [Existing Cloudflare sites](#existing-cloudflare-sites-and-developer-tools) keep their rooms and invitations.

<p align="center">
  <img src="screenshots/host-or-join.webp" width="36%" alt="Host or join on a phone with Deploy on Railway, Setup guide and Get the extension">
  <img src="screenshots/join-invite.webp" width="36%" alt="An invite on WatchSesh.com offers Copy invite link for continuing on a computer">
</p>

_WatchSesh.com on a phone. The host starts setup on the left. A guest saves an invitation for desktop on the right._

### Finish your first room

1. Use the computer where you watch. [Install the extension](#install-the-extension) if needed. In the toolbar, check your site’s address, choose **Connect to host** and allow access. Return to the setup tab and choose **Check connection**.
2. Open **Host dashboard** on your site at `/owner`. Enter the saved key in **Owner key** and choose **Unlock**. The dashboard on WatchSesh.com manages only its operator’s rooms.
3. Choose **Create first room** or **Create a room**. Enter your name and the video link. Open the video from the lobby before inviting friends so you get host controls.
4. Choose **Copy invite link**. Send the link to your friends and share any room password separately. Keep the owner key private.

## Install the extension

Use the [desktop extension](https://watchsesh.com/install) for synchronized playback on any host. Guests on WatchSesh.com also use it for chat. On a Railway site or an independent 1.4.0 site, you can join the browser lobby for text chat from a phone or computer.

Open the full invite on a computer. If WatchSesh already connects to this host, the invite can open the video directly. Otherwise, keep the invite open through installation. Click WatchSesh in the toolbar, paste the full invite if needed, check the displayed host and choose **Connect to host**. Allow access only to that site. Return to the original invite. Enter the room password if requested.

![The Connect step on a WatchSesh.com guest invitation, showing Copy link and Check connection](screenshots/desktop-invite.webp)

_The Connect step shows the host address. Use the real WatchSesh button in your browser toolbar to grant access._

A ZIP installation needs a manual update. Use the latest package from [WatchSesh.com](https://watchsesh.com/install) if your server still offers an older download. In Chrome or Edge, replace the files in the same unpacked folder and choose **Reload** on the extensions page. For a temporary Firefox or Safari installation, load the new package again. Reopen your original invite if the browser asks you to pair again.

Choose the ZIP for your desktop browser.

- **Chrome or Edge 120+** — Unzip the download and load the folder containing `manifest.json` from the browser’s extensions page in developer mode. Keep that folder in place.
- **Firefox 128+** — Open `about:debugging#/runtime/this-firefox`, choose **Load Temporary Add-on**, and select the ZIP. Repeat after restarting Firefox. [Mozilla’s installation guide](https://extensionworkshop.com/documentation/develop/temporary-installation-in-firefox/)
- **Safari 18.4 or later on a Mac** — Under **Safari → Settings → Advanced**, enable **Show features for web developers**. Under **Developer**, choose **Add Temporary Extension** and select **watchsesh-safari.zip** directly from Downloads. Leave it zipped. If Safari expanded the ZIP, select the whole folder containing `manifest.json`. Safari removes a temporary extension when you quit or after 24 hours. [Apple’s installation guide](https://developer.apple.com/documentation/safariservices/running-your-safari-web-extension)

**For Safari publishers.** To distribute a permanent installation from your own website, package WatchSesh as a macOS app. On a Mac with full Xcode, build the Safari resources, run `pnpm safari:wrapper`, and open the generated project. The publisher needs an Apple Developer Program membership to sign the app and its extension with Developer ID and notarize the app before distribution. Guests can then open the app once and enable WatchSesh in Safari settings. [Apple’s distribution guide](https://developer.apple.com/documentation/safariservices/distributing-your-safari-web-extension)

### If an invitation won’t open

- **On a phone** at WatchSesh.com, choose **Copy invite link** and send it privately to your computer. If copying is unavailable, select the full link shown and copy it manually. Keep the part starting with `#room=`.
- **Site waking up.** If an idle host shows a gateway error before the page loads, wait a moment and reopen the same full invitation. The page cannot retry until it loads.
- **No response or cancelled permission.** Reopen the same invite. Open WatchSesh in the toolbar, verify the address and try **Connect to host** again. Use **Check connection** or reload the invite after granting access. You don’t need to deploy again.
- **Already watching on another site.** Keep the new invitation open and leave the first room. In WatchSesh, check the new address. If the extension still shows the old one, choose **Change host** and paste the new full link. If you pasted the link into **Invite link or code**, choose **Connect to this host**. A short code alone cannot identify a different host.
- **Wrong password, invalid or expired link.** Get the room password privately from the host. Never use the owner key. If the room ended or the link is incomplete, ask for a fresh full invite.
- **Room full.** Wait for a seat and retry. If your host offers browser chat and there’s space in the lobby, you can chat while you wait.

## Room size and upgrades

A room has ten playback seats including the host. A disconnected viewer has up to a minute to reclaim their seat. On sites that offer browser chat there are ten separate lobby places.

Updating the extension only changes that browser. An existing server keeps its own version and download files until its operator upgrades it. Keep the original site address, owner key and storage. See the [Railway release checklist](railway.md#one-release-for-watchseshcom-and-railway) before changing a service. Older servers may still enforce a four-player limit.

## Existing Cloudflare sites and developer tools

If your site is running, keep its dashboard, storage, invite links and extension pairing. You can use the [current extension](#install-the-extension) without redeploying. [Why we chose Railway for new hosts](hosting-history.md)

### If the dashboard won't unlock

For a Cloudflare site, check that you are on your own Worker’s `/owner` page. If the password is lost or outside the 32–256 character range, generate a replacement in your password manager. In Cloudflare, open **Workers & Pages**, select your Worker, and go to **Settings → Variables and Secrets**. Edit `SERVICE_ADMIN_KEY` as a **Secret**, save it, and select **Deploy**. Return to your existing site and unlock it with the new password. You can keep the same Worker and address. [Cloudflare’s secret settings](https://developers.cloudflare.com/workers/configuration/secrets/)

### Optional local helper for developers

The original [v1.4.0 source](https://github.com/Golps/WatchSesh/tree/35d43e0590462fcea7e6c804f169a437d06ddf5c) included an experimental Cloudflare helper. It used a Mac or Linux workspace with a POSIX shell, Git, Node.js 24.22.1 and pnpm 11.25.0. Native PowerShell and WSL weren’t verified. These constraints apply to the old tool. Windows viewers can use a [supported desktop browser](support-matrix.md).

For a build-only check in that checkout, use `node scripts/setup.mjs 35d43e0590462fcea7e6c804f169a437d06ddf5c --check`. It skips sign-in and deployment. The interactive helper requests access to read accounts and write Workers scripts. It cannot upgrade an existing site.

### Interrupted setup

Keep the original checkout and its private `.git/watchsesh-setup.json` receipt. Check **Workers & Pages** in the original account before acting on an uncertain response. A cancelled command cannot undo an accepted write. Avoid repeating a deployment to fix an extension connection.

See the [original recovery notes](https://github.com/Golps/WatchSesh/blob/2985237fb22b13510ba800fec557fc9484e74ae9/docs/self-hosting.md#interrupted-setup) for reservation identity, read-only verification, locks and temporary Wrangler sessions.

### Agent-assisted setup

The former Cloudflare setup prompt used a temporary **Workers Scripts Edit** token that could modify **every Worker in that account**. If a session was interrupted, verify that the temporary token has been revoked and keep the receipt private. Never paste a token or password into chat. A running site needs only its existing setup link ending in `/install#host` for pairing.

### Developer setup using a connected repository

The historical [Deploy to Cloudflare shortcut](https://developers.cloudflare.com/workers/platform/deploy-buttons/) copies a repository through GitHub or GitLab. A connected build can request broad permissions. We haven’t verified that path end to end with access limited to a new WatchSesh Worker. The [Railway setup](#guided-setup) uses the shared template directly.

## Manual deployment and local development

Use Node.js 24 and the pnpm version in `package.json`. Build from the repository root.

```sh
pnpm install --frozen-lockfile
pnpm build
```

To test locally, save a development-only `SERVICE_ADMIN_KEY` in an ignored root `.dev.vars` file and run `pnpm run dev:community`. Open the localhost URL printed by Wrangler. Ordinary published extension builds require HTTPS. For local pairing tests only, build a browser directly with `WATCHSESH_EDITION=community WATCHSESH_TEST_LOOPBACK=1 pnpm build:chrome` (or the Firefox or Safari build command). Use `pnpm build` again to generate distribution archives.

For a local build check on a clean release checkout, run `node scripts/setup.mjs "$(git rev-parse HEAD)" --check`. It builds from local Git, installs dependencies and runs the repository’s Wrangler dry run. It skips sign-in, publication checks and deployment. Never upload secrets by name to an unverified destination.

If you install multiple independent copies in one Cloudflare account, give each copy distinct numeric `namespace_id` values in the `ratelimits` section of `wrangler.jsonc`. Copies with matching IDs can share request counters. A single installation can keep the defaults. [Cloudflare rate limiting](https://developers.cloudflare.com/workers/runtime-apis/bindings/rate-limit/)

## Publishing a template or store package

Point `WATCHSESH_TEMPLATE_URL` at the reviewed public GitHub or GitLab source repository when building the website, or set the public repository URL as the root package homepage. That URL supplies the source link outside the hosting page. This source URL does not configure a Railway template. A fork must review and verify its own deployment target before linking it. For absolute social preview URLs on a custom domain, set the optional website build variable `WATCHSESH_PUBLIC_SITE_URL` to that HTTPS origin. Enter store listing URLs only after those listings exist. The browser code, images, and scripts are packaged with the extension. The connected server supplies room data.

To prepare a separate public website, run `pnpm build` and then `pnpm build:site`. Serve only `dist/site/` with static asset headers and 404 responses for missing paths. This build has no dashboard, pairing API, room WebSocket or installer service. It preserves the demo, downloads, source link and the legacy extension build metadata alias. Never switch an active room server to this build until it has drained.

The root Wrangler configuration belongs to the Cloudflare build. The [Railway template specification](../deploy/railway/template-spec.json) is separate. Keep any existing hosted deployment, deployment credentials, Git history, operations notes, and private release workflow out of a new public source repository. Check the actual source and archives before publishing them.
