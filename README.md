<p align="center">
  <a href="https://watchsesh.com/"><img src="apps/web/public/images/logo-wordmark.svg" alt="WatchSesh" width="320"></a>
</p>

<p align="center">
  <strong>Watch in sync with up to nine friends.</strong><br>
  Pause, rewind and chat together. Everyone streams the same title on their own device.
</p>

<p align="center">
  <a href="https://watchsesh.com/#inside">Try the demo</a> ·
  <a href="https://watchsesh.com/install">Get the extension (1.6.1)</a><br>
  <a href="#join-a-friend">Join a friend</a> ·
  <a href="https://watchsesh.com/host">Host your own</a>
</p>

<a href="https://watchsesh.com/#inside">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/screenshots/watch-party-dark.webp">
    <img src="docs/screenshots/watch-party-light.webp" alt="WatchSesh playing Tears of Steel in the website demo, with four friends chatting beside the movie">
  </picture>
</a>

_The interactive demo runs on desktop and mobile. Its participants are fictional and your messages stay in the tab._

## Host a group or join a friend

### Join a friend

[Install WatchSesh](#connect-the-extension) on a computer and open **the full invite link** your friend sent you. It tells the extension which site and room to join. Check the site address before allowing access. Enter the room password if prompted.

Guests don’t need a hosting account. Each viewer needs access to the same video. On a phone, a WatchSesh.com invite offers **Copy invite link** so you can continue on a computer. A friend’s own site can also offer [browser chat](docs/self-hosting.md#install-the-extension).

### Set up your own site

Only the host needs a **Railway** account. The [Railway preview](docs/railway.md) runs the room server in your workspace and gives your group a site address you can reuse. [Check plan limits](docs/railway.md#free-plan-and-limits)

1. Open [Host your own](https://watchsesh.com/host) and choose **Deploy on Railway**. Review the WatchSesh service and its volume, then choose **Deploy**.
2. In Railway, open **WatchSesh → Variables** and save `SERVICE_ADMIN_KEY` in your password manager. That’s your dashboard password.
3. Bookmark the new site. On **your site**, choose **Host your own → Connect this site** and [connect the extension](#connect-the-extension).

Already have a site? Open `/install#host` at your existing address. [Existing Cloudflare sites](docs/self-hosting.md#existing-cloudflare-sites-and-developer-tools) keep their own rooms and invites.

### Create your first room

Open **Host dashboard** on your own site at `/owner`. Enter your password in **Owner key** and choose **Unlock**. The dashboard on WatchSesh.com belongs to its operator.

1. Choose **Create first room** or **Create a room**. Enter your name, paste the video link and create the room.
2. Open the video from the lobby **before inviting friends**. The first connected player gets host controls.
3. Choose **Copy invite link**. Share any room password separately. Keep your dashboard password private.

## Inside a room

<p align="center">
  <img src="docs/screenshots/chat-reply.webp" width="36%" alt="Dark WatchSesh sidebar with two viewers and a reply quoting a chat message">
  <img src="docs/screenshots/session-settings.webp" width="36%" alt="Light Session settings panel showing the theme, movie volume and host controls">
</p>

_The installed 1.5.2 extension in Chromium. Select a message to reply, or open the three-dot menu for session settings._

- **Room size.** Up to 10 people can watch together, including the host. Self-hosted sites with browser chat have 10 separate lobby spots. Everyone watching can control playback by default. The room host can restrict controls, set a room password or remove a participant.
- **Room lifetime.** The room holds your seat for up to a minute after a disconnect. A new room waits 30 minutes for its first player. An empty room closes two minutes after the last player leaves. Rooms last at most 12 hours.
- **Privacy.** Your movie streams directly from the provider. The host’s server can read chat and keeps the latest 50 messages until the room closes. [What WatchSesh stores and shares](PRIVACY.md)

## Connect the extension

Download your browser’s ZIP from the [install page](https://watchsesh.com/install). Already using a previous ZIP? [Update it manually](docs/self-hosting.md#install-the-extension) to get [1.6.1](docs/release-notes.md). GitHub’s source archives are for building the project.

- **Chrome or Edge 120+** — Unzip the Chrome download. On `chrome://extensions` or `edge://extensions`, turn on **Developer mode**, choose **Load unpacked** and select the folder containing `manifest.json`. Keep the folder in place.
- **Firefox 128+** — Open `about:debugging`, choose **This Firefox → Load Temporary Add-on** and select the Firefox ZIP. Repeat after restarting Firefox.
- **Safari 18.4+ on Mac** — Enable web developer features in **Settings → Advanced**. In **Settings → Developer**, choose **Add Temporary Extension** and select the Safari ZIP. Repeat after quitting Safari or after 24 hours, whichever comes first.

With your setup link or invitation open, click WatchSesh in the browser toolbar. If **Host or invite link** is blank, paste the full link. Check the displayed site, choose **Connect to host** and allow access to that site. Return to the invite or choose **Check connection** on the setup page. If you cancel, keep the link and retry from the toolbar when ready.

<p align="center">
  <img src="docs/screenshots/connect-to-host.webp" width="360" alt="The WatchSesh extension confirms the example host movie-night.example before requesting access">
</p>

Switching sites? Keep the new invite open and leave your current room. If WatchSesh still shows the old address, choose **Change host** and paste the new full invite. If playback doesn’t start, press play once in the video tab. [Installation help](docs/self-hosting.md#install-the-extension) · [Error codes](https://watchsesh.com/errors)

## What you can watch

- **YouTube** — choose a prerecorded video on a regular watch page. WatchSesh doesn’t support Shorts, embeds, live streams or DVR. [YouTube playback notes](docs/youtube.md)
- **Netflix** — choose an ad-free title. WatchSesh can’t detect Netflix ads. Seeking depends on access to Netflix’s player controls.
- **Disney+, HBO Max, Hulu, Paramount+, Peacock and Prime Video** — early access. Choose the same episode and use ad-free plans where possible.

Availability varies by region and plan. The [support matrix](docs/support-matrix.md) distinguishes controlled browser tests from live sessions and lists gaps for signed-in playback, mixed ad plans and individual browsers.

## For developers

### Why Railway?

We tested a working Cloudflare deployment. The permission we used for setup also allowed the tool to change other Workers in the host’s account. We weren’t comfortable asking people to grant that access just to host a watch party. The Railway template runs in the host’s own workspace without a Cloudflare login.

[Hosting history and retained calling code](docs/hosting-history.md) covers what we tested, the permission trade-off and the server and interface code kept for future development.

### How playback stays together

The [Worker](apps/server/src/worker.ts) serves the site and routes room WebSockets. Each [room](apps/server/src/sesh-room.ts) has a SQLite-backed Durable Object. The [shared room logic](packages/shared/src/room.ts) orders commands and schedules starts. It checks which seek each player is ready for, so a late response to an old seek can’t restart playback.

The [extension](apps/extension/src/player/player-sync.ts) compares its player with the room clock. It adjusts playback speed for small differences and seeks for larger ones. Buffering and detected ads can hold the room for a limited time. A viewer who falls behind can catch up when their player is ready. [Playback and chat behavior](docs/session-quality.md) · [Regression tests](docs/reliability.md)

### Build and test locally

Use Node.js 24 and pnpm 11.25.0. Run these commands from the repository root.

```sh
pnpm install --frozen-lockfile
pnpm check
pnpm test
pnpm build
```

The build writes the site to `apps/web/dist/` and three ZIPs to `apps/web/dist/downloads/`. For a [local server](docs/self-hosting.md#manual-deployment-and-local-development), set a development-only `SERVICE_ADMIN_KEY` in the ignored root `.dev.vars` file and run `pnpm run dev:community`. Published extensions require HTTPS.

```sh
pnpm exec playwright install chromium
pnpm test:integration
pnpm test:community
pnpm test:community:browser
```

The [CI workflow](.github/workflows/community.yml) checks the Worker, website and installed Chromium extension. A [static-only build](docs/self-hosting.md#publishing-a-template-or-store-package) with `pnpm build:site` serves the demo and downloads without the room API or dashboard. Maintainers [release the site, browser packages and Railway template together](docs/railway.md#one-release-for-watchseshcom-and-railway). Independent hosts [manage their own upgrades](docs/self-hosting.md#room-size-and-upgrades).

Explore the code · [Extension](apps/extension) · [Server](apps/server) · [Railway](deploy/railway) · [Website](apps/web) · [Shared protocol](packages/shared) · [Tests](tests)

## License and credits

[MIT License](LICENSE) · [Allo](apps/extension/public/fonts/OFL.txt) and [JetBrains Mono](apps/web/public/fonts/OFL.txt) font licenses · [Third-party notices](https://watchsesh.com/THIRD-PARTY-LICENSES.txt)

The demo and screenshots include an excerpt of _Tears of Steel_ by the Blender Foundation under [CC BY 3.0](https://creativecommons.org/licenses/by/3.0/). [Media and software credits](docs/asset-credits.md)
