# Run WatchSesh for your group

One person hosts. Everyone else joins through the host’s website. The Worker serves that site and coordinates rooms. The browser extension synchronizes the selected video on each viewer’s streaming account. Room chat also works directly in the website lobby.

## Deploy to your Cloudflare account

1. From the published template, choose **Deploy to Cloudflare**. Sign in to Cloudflare and connect the GitHub or GitLab account where you want the project copy. Use the repository root as the project directory.
2. Name your Worker. Generate a unique random key of 32–256 characters in your password manager and enter it in **SERVICE_ADMIN_KEY**. Save it for the owner page. Use the build and deploy scripts from the root package.
3. Open the HTTPS address Cloudflare shows after deployment. The default address ends in `workers.dev`. On your site, open `/owner`, unlock it with your owner key and start a room. Keep this key in your password manager for future rooms.
4. Send the room’s invite link to your friends. A friend already on your WatchSesh site can enter just the room code. If you set a room password, share it privately too. Guests choose a display name and join. Each invite belongs to one room on one host.

Cloudflare provisions the room storage using the template’s SQLite Durable Object migrations. The default installation needs one owner-provided secret. Chat and playback use the host’s Workers allowance. Optional calling has separate provider configuration and usage. [Cloudflare deployment flow](https://developers.cloudflare.com/workers/platform/deploy-buttons/)

![The setup page with a configured public Cloudflare deployment button](screenshots/self-hosting.webp)

## Install once per browser

A guest can enter the lobby and chat before installing the extension. To watch in sync, open the site’s install page for Chrome, Firefox, or Safari. In the extension, paste the host or room link and choose **Connect to host**. Check the displayed hostname and approve the browser’s request. Open the original invite again if your browser took you to a separate install page.

The store link for each browser appears once its listing is configured. The Chrome download is an unpacked developer build. The Firefox download supports temporary developer installation, and the Safari archive contains the resources for the Apple app wrapper. For a local Safari app, run `pnpm safari:wrapper` after building the resources on a Mac with full Xcode. Open the generated project and select your Apple signing team. Normal permanent distribution needs the corresponding browser store or signing process.

## Manual deployment and local development

Use Node.js 24 and the pnpm version in `package.json`. Build from the repository root:

```sh
pnpm install --frozen-lockfile
pnpm build
```

To test locally, save a development-only `SERVICE_ADMIN_KEY` in an ignored root `.dev.vars` file and run `pnpm run dev:community`. Open the localhost URL printed by Wrangler. Ordinary published extension builds require HTTPS. For local pairing tests only, build a browser directly with `WATCHSESH_EDITION=community WATCHSESH_TEST_LOOPBACK=1 pnpm build:chrome` (or the Firefox or Safari build command). Use `pnpm build` again to generate distribution archives.

For your own cloud deployment, authenticate to your account with Wrangler, choose your own Worker name in root `wrangler.jsonc`, and set the required owner secret through the dashboard or Wrangler’s interactive secret prompt. Run `pnpm run deploy`. Preview the upload locally with `pnpm run deploy --dry-run`. Enter the owner key only on your own HTTPS owner page. The invite is all a guest needs unless you set a room password. A `GET /api/instance` on your deployed site should identify the community edition and invite-only admission.

## Optional voice and video

Start with playback and chat. To enable calls later, configure the host’s Realtime SFU application ID and token, TURN key ID and token, Cloudflare account ID, and read-only Realtime analytics token as Worker secrets. The bindings are `REALTIME_SFU_APP_ID`, `REALTIME_SFU_APP_TOKEN`, `REALTIME_TURN_KEY_ID`, `REALTIME_TURN_KEY_TOKEN`, `REALTIME_ACCOUNT_ID`, and `REALTIME_ANALYTICS_TOKEN`. Then open the owner page and enable calls. The descriptor reports whether calls are enabled. The token reads aggregate call bandwidth from your account so WatchSesh can pause new media before you exhaust your allowance. You can leave all six secrets unset if you only want chat and playback. Cloudflare metering can lag behind actual usage.

## Publishing a template or store package

Point `WATCHSESH_TEMPLATE_URL` at the reviewed public GitHub or GitLab source repository when building the website, or set the public repository URL as the root package homepage. The site uses that URL for its Cloudflare deployment button. For absolute social preview URLs on a custom domain, set the optional website build variable `WATCHSESH_PUBLIC_SITE_URL` to that HTTPS origin. Enter store listing URLs only after those listings exist. The browser code, images, and scripts are packaged with the extension. The connected server supplies room data.

The repository’s root Wrangler config is the installable template. Keep any existing hosted deployment, deployment credentials, Git history, operations notes, and private release workflow out of a new public source repository. Check the actual source and archives before publishing them.
