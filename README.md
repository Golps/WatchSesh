<p align="center">
  <img src="apps/web/public/images/logo-wordmark.svg" alt="WatchSesh" width="380">
</p>
<p align="center"><strong>A watch party on your group's own server.</strong><br>Share playback and chat while everyone watches through their own streaming account.</p>

## Host a group or join a friend

**Hosting?** Choose **Host your own → Copy AI setup prompt**. You need a free Cloudflare account and an AI agent that can work on your computer and handle private inputs. You sign in and approve temporary access. The agent builds from the public release, sets up your site and checks your link. You don’t need a GitHub login for this path. [Setup and permissions](docs/self-hosting.md#guided-setup)

**Already deployed?** Open `/install#host` on your own site to connect your browser, open the dashboard and create a room. Connect your player first. Only share the room invitation and any room password you set.

**Developer setup.** The Deploy button below uses the repository’s default branch and requires GitHub or GitLab. Check the source and permissions before continuing. Stop if Cloudflare asks for access outside your chosen account or sites you don’t intend to change. For `SERVICE_ADMIN_KEY`, generate and save a new password with 32–256 random letters and digits in your password manager. Open the address Cloudflare gives you and use that password in **Host dashboard** to create a room. Share its invite link with your friends. Playback and text chat use your account’s allowance. Calls are optional. [Self-hosting guide](docs/self-hosting.md)

[![Deploy to Cloudflare](https://deploy.workers.cloudflare.com/button)](https://deploy.workers.cloudflare.com/?url=https%3A%2F%2Fgithub.com%2FGolps%2FWatchSesh)

**Invited?** Open your friend’s link, or enter their room code on their WatchSesh site. Choose a display name and join. If the host set a room password, enter that too. You can chat in the browser or install WatchSesh for Chrome, Firefox, or Safari to sync playback. Only the person running the server needs a Cloudflare account.

![A film and the WatchSesh sidebar in the interactive demo](docs/screenshots/public-demo.jpg)

The homepage demo uses the extension's chat and call components with fictional participants. Its film clip is from _Tears of Steel_, credited in the demo. Each real viewer needs their own access to the selected title.

## Inside a watch party

Up to ten people can watch together, including the host. People who only use the website chat have a separate limit of ten. The first viewer to connect a player becomes the room host. Anyone in the room can control the video by default. The host can restrict playback controls, require an additional room password, or remove a member. Click a message to reply. When the server owner enables calls, all ten viewers can join. Browse four tiles per page and hear everyone across pages. Set each person’s volume independently of the movie.

<table>
<tr>
<td><img src="docs/screenshots/extension-chat-light.jpg" width="300" alt="Light extension chat with avatars and a playback activity message"></td>
<td><img src="docs/screenshots/extension-chat-dark.jpg" width="300" alt="Dark extension chat with call controls and messages"></td>
</tr>
</table>

These screenshots show the real chat component with fictional profiles. The [support matrix](docs/support-matrix.md) distinguishes tested combinations from services that still need real-account acceptance.

## How it works

The extension connects directly to the host you approve. The site, room WebSockets, and optional call credentials all belong to that instance. Each browser plays the original video locally. The server coordinates time, readiness, room membership, and chat.

### One authority for each room

A SQLite-backed Durable Object coordinates each room. Membership, control policy, playback changes, and readiness pass through the [shared room reducer](packages/shared/src/room.ts). A revisioned state model gives these events an explicit order instead of allowing several browsers to maintain competing room truths.

[PartyServer](https://github.com/cloudflare/partykit) supplies the room/WebSocket framework. [SeshRoom](apps/server/src/sesh-room.ts) manages persistence, hibernation, alarms, admission, and bounded cleanup. State and deadlines survive object hibernation; abandoned sessions do not depend solely on a browser remembering to say goodbye.

### Playback coordination

| Mechanism                             | Purpose                                                                                                                      |
| ------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------- |
| Room clock estimation                 | Uses round-trip timing and low-latency samples to estimate when a room command should take effect.                           |
| Readiness tied to a timeline sequence | Keeps a response to an old seek or title from accidentally starting a newer timeline.                                        |
| Scheduled starts                      | Uses a round-trip-aware lead bounded between 250 and 1,500 ms.                                                               |
| Gradual drift correction              | Adjusts rate for smaller differences, with seeks for larger differences and backoff to avoid repeatedly fighting the player. |
| Service-aware content identity        | Keeps shared content separate from loading states, stale media, navigation, and personalized ads.                            |
| Reconnect grace                       | Offers a disconnected participant a bounded opportunity to resume rather than immediately discarding their place.            |

The implementation’s correction thresholds are engineering parameters, not measured accuracy guarantees. Personalized ads are local interruptions, not a shared movie timeline. Ad-supported/Premium interoperability, seeking, fullscreen, and navigation still require installed-browser acceptance. See [YouTube notes](docs/youtube.md) and [session quality](docs/session-quality.md).

### Why Cloudflare fits this design

- **Durable Objects:** one room authority with storage and alarms, close to the code that handles its connections.
- **Hibernating WebSockets:** idle connections can remain open without keeping application code continuously active. Active events still consume resources.
- **Workers:** website assets, admission, API routes, and WebSocket routing share one deployment boundary.
- **Realtime SFU/TURN:** optional call media follows a separate path from chat and playback coordination. The original film stays with the streaming service.

These choices make the implementation inspectable and testable. They do not demonstrate lower latency, better synchronization, lower total cost, or higher availability than a competitor. Such claims would require comparable real-world measurements.

## Working on WatchSesh

Use Node.js 24 and the pnpm version pinned in the root package. From the repository root:

```sh
pnpm install --frozen-lockfile
pnpm check
pnpm test
pnpm build
```

Run `pnpm test:integration` for the real Worker playback and reconnect suite. After installing Chromium with `pnpm exec playwright install chromium`, run `pnpm test:community` and `pnpm test:community:browser` for the guest website and installed extension.

The build produces the website and three extension archives in `apps/web/dist/`. For a separate public site without a room server, follow with `pnpm build:site` and serve `dist/site/` with 404 responses for missing paths. Use `pnpm run dev:community` to exercise a local Worker. [Self-hosting and local setup](docs/self-hosting.md) · [Playback and admission test cases](docs/reliability.md) · [Supported services](docs/support-matrix.md) · [Data use](PRIVACY.md)

| Directory         | Contents                                                                         |
| ----------------- | -------------------------------------------------------------------------------- |
| `apps/extension`  | Browser popup, chat, calls, host connection, and player adapters                 |
| `apps/server`     | Cloudflare Worker, room coordination, invitations, and optional calls            |
| `apps/web`        | Group website, owner controls, install instructions, lobby, and interactive demo |
| `packages/shared` | Room protocol, playback rules, and shared design assets                          |
| `tests`           | Unit, Worker, and browser regression coverage                                    |

## License and credits

WatchSesh code is available under the [MIT License](LICENSE). The bundled Allo and JetBrains Mono fonts retain their [SIL Open Font License notices](apps/web/public/fonts/OFL.txt). The demo uses an excerpt of _Tears of Steel_ by the Blender Foundation under [CC BY 3.0](https://creativecommons.org/licenses/by/3.0/). Each website build and extension includes the notices for its bundled software in `THIRD-PARTY-LICENSES.txt`. [Media, font, and brand credits](docs/asset-credits.md)
