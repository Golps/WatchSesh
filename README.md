<p align="center">
  <img src="apps/web/public/images/logo-wordmark.svg" alt="WatchSesh" width="380">
</p>
<p align="center"><strong>A watch party on your group's own server.</strong><br>Share playback and chat while everyone watches through their own streaming account.</p>

## Host a group or join a friend

**Hosting?** Deploy the website and room server together in your own Cloudflare account. Save one owner key, open the owner page, and issue an access pass for each friend. The group’s room traffic uses your account. Text chat and synchronized playback work without configuring call providers. [Self-hosting guide](docs/self-hosting.md)

[![Deploy to Cloudflare](https://deploy.workers.cloudflare.com/button)](https://deploy.workers.cloudflare.com/?url=https%3A%2F%2Fgithub.com%2FGolps%2FWatchSesh)

**Invited?** Open the room link your friend sent and enter your access pass on their site. You can join the lobby and chat in the browser. Install the shared WatchSesh extension for Chrome, Firefox, or Safari to synchronize a supported player. When prompted, connect it to the site in the invite. Guests install the extension once per browser. A friend can approve you from their WatchSesh owner page. Only the host needs a Cloudflare account.

![A film and the WatchSesh sidebar in the interactive demo](docs/screenshots/public-demo.jpg)

The homepage demo uses the extension's chat and call components with fictional participants. Its film clip is from _Tears of Steel_, credited in the demo. Each real viewer needs their own access to the selected title.

## Inside a watch party

A room holds up to four people. Anyone in the room can control the video by default. The host can restrict playback controls, require an additional room password, or remove a member. Click a message to reply. When the host configures calls, each viewer can adjust other participants’ volume independently of the movie.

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

The build produces the website and three extension archives in `apps/web/dist/`. Use `pnpm run dev:community` to exercise a local Worker. [Self-hosting and local setup](docs/self-hosting.md) · [Playback and admission test cases](docs/reliability.md) · [Supported services](docs/support-matrix.md) · [Data use](PRIVACY.md)

| Directory         | Contents                                                                         |
| ----------------- | -------------------------------------------------------------------------------- |
| `apps/extension`  | Browser popup, chat, calls, host connection, and player adapters                 |
| `apps/server`     | Cloudflare Worker, room coordination, invitations, and optional calls            |
| `apps/web`        | Group website, owner controls, install instructions, lobby, and interactive demo |
| `packages/shared` | Room protocol, playback rules, and shared design assets                          |
| `tests`           | Unit, Worker, and browser regression coverage                                    |

## License and credits

WatchSesh code is available under the [MIT License](LICENSE). The bundled Allo and JetBrains Mono fonts retain their [SIL Open Font License notices](apps/web/public/fonts/OFL.txt). The demo uses an excerpt of _Tears of Steel_ by the Blender Foundation under [CC BY 3.0](https://creativecommons.org/licenses/by/3.0/). Each website build and extension includes the notices for its bundled software in `THIRD-PARTY-LICENSES.txt`. [Media, font, and brand credits](docs/asset-credits.md)
