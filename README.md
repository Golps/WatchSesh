<p align="center">
  <a href="https://watchsesh.com/"><img src="apps/web/public/images/logo-wordmark.svg" alt="WatchSesh" width="320"></a>
</p>

<p align="center">
  <strong>Watch in sync with up to nine friends.</strong><br>
  Host your own watch party. Pause, rewind and chat while each person streams the same title.
</p>

<p align="center">
  <a href="https://watchsesh.com/#inside">Try the demo</a> ·
  <a href="https://watchsesh.com/install">Get the extension</a><br>
  <a href="#join-a-friend">Join a friend</a> ·
  <a href="https://watchsesh.com/host">Host your own</a>
</p>

<a href="https://watchsesh.com/#inside">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/screenshots/watch-party-dark.webp">
    <img src="docs/screenshots/watch-party-light.webp" alt="WatchSesh playing Tears of Steel with a four-person video call and chat beside the movie">
  </picture>
</a>

The demo uses the extension’s chat and call controls with fictional participants. On desktop, try pausing the movie, sending a message or simulating a connection loss. Your camera and microphone stay off.

## Host a group or join a friend

### Join a friend

[WatchSesh.com](https://watchsesh.com/) is where you get the extension or set up your own site. **Start with the full invite link your friend sent you.** It identifies both the server and the room. Guests don’t need a WatchSesh, Cloudflare or GitHub account. Each viewer needs access to the video.

1. Open the invite on a computer. Already connected to that host? WatchSesh opens the video or asks for the room password.
2. Otherwise, keep the invite open while you [install and connect the extension](#connect-the-extension). Check that the address matches the invite before allowing access.
3. Open the same invite again if needed. Use the extension beside the video to chat and control playback.

**On a phone**, choose **Copy invite link** on a WatchSesh.com invitation and send it to your computer. Guests join and chat on WatchSesh.com through the desktop extension.

**On a friend’s independent site**, follow the link to their address. Existing 1.4.0 servers and new sites created with **Copy AI setup prompt** still offer browser chat, including on phones, and accept short codes on the host’s own site. Use the extension for synced video. [What changes for guests](docs/release-notes.md)

### Set up your own site

You’ll need a **free Cloudflare account** and a **trusted AI agent** that can run the [setup](docs/self-hosting.md#guided-setup) and let you enter passwords privately. The agent builds the [v1.4.0 source](https://github.com/Golps/WatchSesh/releases/tag/v1.4.0) without a GitHub login. Cloudflare hosts your site, so you can turn off the setup computer.

> **Before you approve access**, verify that the temporary token grants only **Workers Scripts Edit** in the chosen account for at most one hour. It can edit **every Worker in that account**. Confirm that the agent revokes it even if setup stops. [Permissions and recovery](docs/self-hosting.md#agent-assisted-setup)

1. On [Host your own](https://watchsesh.com/host), choose **Copy AI setup prompt**. Paste the prompt into your agent.
2. Sign in to Cloudflare yourself. Confirm the account and choose a `workers.dev` address if needed. Save a separate dashboard password in your password manager. Keep secrets out of chat.
3. Bookmark the verified setup link ending in `/install#host`. Open it on your computer and [connect the extension](#connect-the-extension). Reopen it to reconnect without deploying again.

### Create your first room

Use **Host dashboard** at `/owner` on **your own site**. Enter your saved password in **Owner key** and choose **Unlock**. The dashboard on watchsesh.com is for its operator and manages only that site’s rooms.

1. Choose **Create first room** or **Create a room**. Enter your name, paste the video link and create the room.
2. Open the video from the lobby and connect it **before inviting friends**. The first connected player gets the room’s host controls.
3. Choose **Copy invite link**. Share any room password separately. Never share your dashboard password.

<p align="center">
  <a href="https://watchsesh.com/host"><img src="docs/screenshots/host-or-join.webp" width="36%" alt="WatchSesh.com on a phone with separate choices to copy the host setup prompt or get the extension"></a>
  <a href="#join-a-friend"><img src="docs/screenshots/join-invite.webp" width="36%" alt="A WatchSesh.com invitation on a phone offers Copy invite link to continue on a computer"></a>
</p>

_WatchSesh.com on a phone. The hosting page is on the left. A guest’s full invite opens the screen on the right._

## Connect the extension

Download the **1.4.0 ZIP** for your browser from the [install page](https://watchsesh.com/install). GitHub’s source archives are for building the project. If you’re already connected to the right host, go straight to your invite.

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

## Inside a room

- **Room size.** Up to 10 people can watch together, including the host. Self-hosted sites with browser chat have 10 separate lobby spots. Everyone watching can control playback by default. The room host can restrict controls, set a room password or remove a participant.
- **Voice and video** are optional. A new self-hosted site starts with playback and text chat. After the owner [sets up Cloudflare Realtime](docs/self-hosting.md#optional-voice-and-video), all ten players can join a call. Four video tiles fit on each page, and audio continues across pages.
- **Room lifetime.** The room holds your seat for up to a minute after a disconnect. A new room waits 30 minutes for its first player. An empty room closes two minutes after the last player leaves. Rooms last at most 12 hours.
- **Privacy.** Your movie streams directly from the provider. The host’s server can read chat and keeps the latest 50 messages until the room closes. [What WatchSesh stores and shares](PRIVACY.md)

## For developers

<details>
<summary>Other ways to host on Cloudflare</summary>

The [local Wrangler helper](docs/self-hosting.md#optional-local-helper-for-developers) is experimental. A local build check alone doesn’t confirm a working deployment.

The [Deploy to Cloudflare button](docs/self-hosting.md#developer-setup-using-a-connected-repository) below copies the default branch into your GitHub or GitLab account. This path still needs end-to-end verification. Review the source and permissions. Stop if the wizard would create a token automatically or request access outside your chosen account. Set `SERVICE_ADMIN_KEY` to a new random dashboard password of 32–256 letters and digits.

[![Deploy to Cloudflare](https://deploy.workers.cloudflare.com/button)](https://deploy.workers.cloudflare.com/?url=https%3A%2F%2Fgithub.com%2FGolps%2FWatchSesh)

</details>

### How playback stays together

The [Worker](apps/server/src/worker.ts) serves the site and routes room WebSockets. Each [room](apps/server/src/sesh-room.ts) has a SQLite-backed Durable Object. The [shared room logic](packages/shared/src/room.ts) orders commands and schedules starts. It checks which seek each player is ready for, so a late response to an old seek can’t restart playback.

The [extension](apps/extension/src/player/player-sync.ts) compares its player with the room clock. It adjusts playback speed for small differences and seeks for larger ones. Buffering and detected ads can hold the room for a limited time. A viewer who falls behind can catch up when their player is ready. [Playback and call behavior](docs/session-quality.md) · [Regression tests](docs/reliability.md)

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

The [CI workflow](.github/workflows/community.yml) checks the Worker, website and installed Chromium extension. A [static-only build](docs/self-hosting.md#publishing-a-template-or-store-package) with `pnpm build:site` serves the demo and downloads without the room API or dashboard. For [upgrades](docs/self-hosting.md#room-size-and-upgrades), update the self-hosted Worker and each browser extension separately.

Explore the code · [Extension](apps/extension) · [Worker](apps/server) · [Website](apps/web) · [Shared protocol](packages/shared) · [Tests](tests)

## License and credits

[MIT License](LICENSE) · [Allo](apps/extension/public/fonts/OFL.txt) and [JetBrains Mono](apps/web/public/fonts/OFL.txt) font licenses · [Third-party notices](https://watchsesh.com/THIRD-PARTY-LICENSES.txt)

The demo and screenshots include an excerpt of _Tears of Steel_ by the Blender Foundation under [CC BY 3.0](https://creativecommons.org/licenses/by/3.0/). [Media and software credits](docs/asset-credits.md)
