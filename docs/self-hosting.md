# Run WatchSesh for your group

One person hosts. Deploying creates a separate website for the group, usually at an address ending in `workers.dev`. Its dashboard and rooms share that address. The dashboard at watchsesh.com manages only the rooms hosted there. The browser extension synchronizes the selected video on each viewer’s streaming account. Room chat also works directly in the website lobby.

## Browser setup and your first invitation

The browser installer on this branch is a [private preview](../scripts/installer/README.md). Production deployment requires separate approval and a successful clean-account trial. Never share your dashboard password, paste a token or change an existing account address.

Once setup verifies the site, bookmark the link ending in `/install#host`. Open it on the computer you use for video. Add the extension for your browser, or go straight to **Connect** if installed. Confirm the exact site in the WatchSesh popup and grant access only there. A responding extension skips installation. If access is denied or an add-on expires, open the same setup link to reconnect.

Open **Host dashboard**, unlock with your saved password and choose **Create first room**. Connect your video before copying the invitation so you get the host controls. Guests can join with your link, use a code on your site, or chat in a phone browser. Guests never need a hosting account. A code on another site can identify an entirely different room.

## Agent-assisted setup

Open **Host your own** and choose **Copy AI setup prompt**. Paste it into a coding agent you trust to run commands on your computer. **Read the prompt** shows the exact same instructions and lets you select them manually. A text-only assistant cannot complete the installation.

The prompt uses the full revision from the clean release build. Verify it against the public release. No deployment is eligible from a dirty checkout, an unmerged branch or an unverified source archive. Requirements include Git, Node.js 24, pnpm 11.25.0, an already authorized secure Cloudflare connection, a Workers Free address and a tool that can accept the dashboard password privately. No source hosting account is required. A coding agent without this protected input path must stop before reserving anything. Keep passwords, tokens and codes out of chat.

First time using Workers? Open [Workers & Pages](https://dash.cloudflare.com/?to=/:account/workers-and-pages) in the intended account and look for **Your subdomain**. Keep any existing address. If Cloudflare offers first-time setup, choose your own free `workers.dev` address there. It is shared by the account. The agent must never register or rename it for you. If there is no address or setup option, stop. Once an address is available, have the agent repeat the read-only checks on the same account before approving a site.

Confirm the exact account and the new site name before any write. The prompt requires a [new Worker reservation](https://developers.cloudflare.com/api/workers/methods/create/) and a first version uploaded by verified immutable Worker ID with the private secret in the same write. The local tool must replace the generated plan password with the privately entered value. Do not run a separate secret upload by name. If a step fails, check Workers & Pages for a partial installation before trying again. Stop if the agent cannot verify the target or protect your input. The developer paths below remain available.

Use the verified personal link ending in `/install#host` for **Host dashboard**. Create a room, connect your own player first, then share the room invite. Keep the dashboard password to yourself. The agent-assisted installation stays on the pinned version until you upgrade it.

## Deploy to your Cloudflare account

For repository-backed updates, use the [Deploy to Cloudflare button in the README](../README.md#host-a-group-or-join-a-friend).

1. From the published template, choose **Deploy to Cloudflare**. Sign in to Cloudflare and connect the GitHub or GitLab account where you want the project copy. Use the repository root as the project directory.
2. Choose a name for your copy. In the same Cloudflare setup form, **SERVICE_ADMIN_KEY** is a new password you choose for your WatchSesh dashboard. Generate and save 32–256 random letters and numbers in your password manager, paste the password into that field, and confirm deployment. Cloudflare runs the template’s build and deploy commands for you.
3. Bookmark the HTTPS address Cloudflare shows after deployment. The default address ends in `workers.dev`. On your site, open `/owner`, unlock it with your owner key and start a room. Keep this key in your password manager for future rooms.
4. Send the room’s invite link to your friends. A friend already on your WatchSesh site can enter just the room code. If you set a room password, share it privately too. Guests choose a display name and join. Each invite belongs to one room on one host.

Cloudflare provisions the room storage using the template’s SQLite Durable Object migrations. The default installation needs one owner-provided secret. Chat and playback use the host’s Workers allowance. Optional calling has separate provider configuration and usage. [Cloudflare deployment flow](https://developers.cloudflare.com/workers/platform/deploy-buttons/)

### If the dashboard won't unlock

Check that you are on your own Worker’s `/owner` page. If the password is lost or outside the 32–256 character range, generate a replacement in your password manager. In Cloudflare, open **Workers & Pages**, select your Worker, and go to **Settings → Variables and Secrets**. Edit `SERVICE_ADMIN_KEY` as a **Secret**, save it, and select **Deploy**. Return to your existing site and unlock it with the new password. You can keep the same Worker and address. [Cloudflare’s secret settings](https://developers.cloudflare.com/workers/configuration/secrets/)

## Install the extension

A guest can enter the lobby and chat before installing the extension. To watch in sync, open the site’s install page for Chrome, Firefox, or Safari. In the extension, paste the host or room link and choose **Connect to host**. Check the displayed hostname and approve the browser’s request. Open the original invite again if your browser took you to a separate install page.

The install page offers a store link when the host configures a published listing. The direct downloads work as follows:

- **Chrome or Edge:** Unzip the download and load the folder containing `manifest.json` from the browser’s extensions page in developer mode. Keep that folder in place.
- **Firefox:** Open `about:debugging#/runtime/this-firefox`, choose **Load Temporary Add-on**, and select the ZIP. Repeat after restarting Firefox. [Mozilla’s installation guide](https://extensionworkshop.com/documentation/develop/temporary-installation-in-firefox/)
- **Safari 18.4 or later on a Mac:** Under **Safari → Settings → Advanced**, enable **Show features for web developers**. Under **Developer**, choose **Add Temporary Extension** and select **watchsesh-safari.zip** directly from Downloads. Leave it zipped. If Safari expanded the ZIP, select the whole folder containing `manifest.json`. Safari removes a temporary extension when you quit or after 24 hours. [Apple’s installation guide](https://developer.apple.com/documentation/safariservices/running-your-safari-web-extension)

For permanent installation from your own website, package WatchSesh as a macOS app. On a Mac with full Xcode, build the Safari resources, run `pnpm safari:wrapper`, and open the generated project. The publisher needs an Apple Developer Program membership to sign the app and its extension with Developer ID and notarize the app before distribution. Guests can then open the app once and enable WatchSesh in Safari settings. [Apple’s distribution guide](https://developer.apple.com/documentation/safariservices/distributing-your-safari-web-extension)

## Manual deployment and local development

Use Node.js 24 and the pnpm version in `package.json`. Build from the repository root:

```sh
pnpm install --frozen-lockfile
pnpm build
```

To test locally, save a development-only `SERVICE_ADMIN_KEY` in an ignored root `.dev.vars` file and run `pnpm run dev:community`. Open the localhost URL printed by Wrangler. Ordinary published extension builds require HTTPS. For local pairing tests only, build a browser directly with `WATCHSESH_EDITION=community WATCHSESH_TEST_LOOPBACK=1 pnpm build:chrome` (or the Firefox or Safari build command). Use `pnpm build` again to generate distribution archives.

If you prefer the terminal, authenticate to your Cloudflare account with Wrangler and choose a Worker name in the root `wrangler.jsonc`. From the repository root, run `pnpm --filter @watchsesh/server exec wrangler secret put SERVICE_ADMIN_KEY --config ../../wrangler.jsonc` and paste your saved dashboard password at the prompt. If this is a new Worker, confirm when Wrangler offers to create it. Then run `pnpm run deploy`. Preview the upload locally with `pnpm run deploy --dry-run`. Enter the owner key only on your own HTTPS owner page. The invite is all a guest needs unless you set a room password. A `GET /api/instance` on your deployed site should identify the community edition and invite-only admission.

If you install multiple independent copies in one Cloudflare account, give each copy distinct numeric `namespace_id` values in the `ratelimits` section of `wrangler.jsonc`. Copies with matching IDs can share request counters. A single installation can keep the defaults. [Cloudflare rate limiting](https://developers.cloudflare.com/workers/runtime-apis/bindings/rate-limit/)

## Room size and upgrades

Each room has ten playback seats including the host. The first person to connect a player becomes the room host. Website chat has ten separate places. A disconnected viewer has up to a minute to reclaim their seat. A full room can still accept a website chat guest if the chat has space.

Upgrade the Worker and install the new extension on each viewer’s device to get the new capacity, call pages and room-specific playback controls. Older servers still admit four players. Downloading an extension does not upgrade a self-hosted server.

## Optional voice and video

Start with playback and chat. To enable calls later, configure the host’s Realtime SFU application ID and token, TURN key ID and token, Cloudflare account ID, and read-only Realtime analytics token as Worker secrets. The bindings are `REALTIME_SFU_APP_ID`, `REALTIME_SFU_APP_TOKEN`, `REALTIME_TURN_KEY_ID`, `REALTIME_TURN_KEY_TOKEN`, `REALTIME_ACCOUNT_ID`, and `REALTIME_ANALYTICS_TOKEN`. Then open the owner page and enable calls. The descriptor reports whether calls are enabled. The token reads aggregate call bandwidth from your account so WatchSesh can pause new media before you exhaust your allowance. You can leave all six secrets unset if you only want chat and playback. Cloudflare metering can lag behind actual usage.

## Publishing a template or store package

Point `WATCHSESH_TEMPLATE_URL` at the reviewed public GitHub or GitLab source repository when building the website, or set the public repository URL as the root package homepage. That URL supplies the source link outside the hosting page. A fork needs its own reviewed release pin and source in the setup prompt before offering a fork-specific installation. Keep the README deployment button pointed at the intended template. For absolute social preview URLs on a custom domain, set the optional website build variable `WATCHSESH_PUBLIC_SITE_URL` to that HTTPS origin. Enter store listing URLs only after those listings exist. The browser code, images, and scripts are packaged with the extension. The connected server supplies room data.

The repository’s root Wrangler config is the installable template. Keep any existing hosted deployment, deployment credentials, Git history, operations notes, and private release workflow out of a new public source repository. Check the actual source and archives before publishing them.

On a call with more than four people, the player requests the smaller video layer for at most four visible cameras. Audio stays connected across pages. The movie still comes from each viewer’s streaming service. If playback stalls, incoming call video can pause to protect playback.

For planning, the server conservatively estimates a two-hour call with ten microphones and ten cameras at about 19.4 GB of outbound traffic if every track reaches every other viewer. The estimate allows for older clients. Actual usage varies with page selection, network conditions, retries and relays. Check [Cloudflare Realtime pricing](https://developers.cloudflare.com/realtime/sfu/platform/pricing/) and monitor the account’s combined SFU and TURN usage. WatchSesh applies a rolling 31-day allowance, cutting video first at 900 GB and voice at 950 GB. These checks cannot guarantee a zero bill.
