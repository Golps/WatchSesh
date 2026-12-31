# WatchSesh data use

Your host chooses where to run WatchSesh. Here’s what the published software shares with that host and what stays in your browser.

## Who runs your room

The address in your invite identifies the host. Your browser connects to that address for the room, chat, and playback sync. Your friend’s invitation takes you to the server they chose. Hosting a room does not by itself give WatchSesh maintainers access to that room or its hosting account.

## Your dashboard key

The owner key unlocks the host dashboard. Enter it only at /owner on the address you deployed. The dashboard keeps the entered key in the page’s memory and sends it over HTTPS to that same server to verify owner actions. Locking the dashboard or leaving the page clears its copy. Friends only need their room invite and any room password.

On Railway, the service reads the owner key from its private variables. People who can administer the service may be able to see the key or change how it is used. Railway operates the network and the volume that stores the site’s room data. When you unlock the host dashboard, a Railway site asks WatchSesh.com which release is newest. The question contains no key, room or visitor details. On Cloudflare, the key is an encrypted Worker secret. Your Worker can read it to check requests.

The optional Cloudflare command-line helper runs on your computer. Cloudflare’s Wrangler tool requests account read and Workers script access, which may cover more than one account. Wrangler stores temporary sign-in credentials in a private folder on your device. The helper requests logout and removes that folder on exit. A crash may leave a folder or authorization behind. Your checkout keeps the site address, account and Worker identifiers, release and progress for safe retries. The helper sends your dashboard password to Cloudflare as a Worker secret. No WatchSesh setup service receives your password or credentials. Invite links never include it. Anyone you authorize to deploy different code to your Worker can change how it handles secrets.

## Playback and profiles

The extension reads the title, media identifier, and playback state of the streaming tab you select. Each person streams the video directly from their own streaming service. WatchSesh does not collect streaming-service passwords, cookies, or the video itself.

Your browser remembers your display name and theme. The extension saves your paired server, profile, selected tab, and active room so it can reconnect. If you choose a profile photo, your browser crops it to a thumbnail and shares that with the room. The original file and its metadata stay on your device.

## Room access and chat

People with the invite link or room code can join an open room on its host’s server. If the room has a password, the server checks it against a salted hash. The room holds display names, avatars, player IDs, and playback state. Members choose their own names.

The host’s server stores the latest 50 chat messages, including quoted text in replies, for extension users who join or reconnect and website lobby tabs that reconnect. It deletes the room’s chat when the room closes. A website lobby tab keeps up to 100 entries in memory. The extension saves up to 150 messages and activity entries on the device and clears them when you explicitly leave. Chat is encrypted in transit. The host’s server can read it.

The extension and demo use text chat. Demo messages stay in this tab and are never sent to a room. The people in the demo are fictional.

## Room lifetime and diagnostics

A new room waits up to 30 minutes for its first player. Once the last player leaves, the room closes after two minutes unless someone rejoins. Connected players can keep a room open for up to 12 hours from creation.

The published software sends no visitor analytics or playback diagnostics to the maintainers. WatchSesh.com itself can keep [anonymous counts](#counts-on-watchseshcom). Your host’s provider processes network requests and may retain request logs and usage metrics. Optional Cloudflare Worker logs are off in the supplied configuration. A Railway site’s own log records server faults without room codes, links, IP addresses, or keys. Hosts control their own logging settings.

## Counts on WatchSesh.com

This section is about the official WatchSesh.com site only. Its [privacy page](https://watchsesh.com/privacy) shows the same section whenever counting is on. A separate switch limits it to the official build.

**We can’t read anything in your extension.** It sends us no counts, and it shares your room only with the site that hosts it. If that is WatchSesh.com, our server handles your chat and playback to run the room, as described above. None of it goes into these counts. Sites that other people host, on Railway, Cloudflare or anywhere else, send us no counts either.

On WatchSesh.com itself, we keep anonymous counts to learn what gets used:

| Event           | Counted when                                                                                                  |
| --------------- | ------------------------------------------------------------------------------------------------------------- |
| `demo-controls` | Someone uses the movie controls in the homepage demo. At most once per page load.                             |
| `demo-chat`     | Someone sends a message in the demo chat, never what it says. At most once per page load.                     |
| `room-created`  | A room is created on WatchSesh.com.                                                                           |
| `room-joined`   | The extension joins a room from a WatchSesh.com page. Reconnecting doesn’t count. At most once per page load. |
| `room-closed`   | A room closes, with how long it was open: `under-1h`, `1h-3h`, `3h-6h` or `over-6h`.                          |

Each count holds the name of the event, the time and, for a closed room, that range. It holds no IP address, room code, invite link, name, chat, movie title, streaming service or ID for you, your browser or the room. Counting uses no cookies or browser storage. To limit abuse, Cloudflare’s rate limiter checks your IP address when a page sends a count. The address is not saved with the count.

**Do Not Track.** If your browser has Do Not Track on, WatchSesh.com doesn’t count your demo use, your joins or the rooms you create. There is nothing to set on the site. A guest’s Do Not Track doesn’t remove the count of a room someone else created. The extension’s own connection doesn’t carry this browser setting, so only a WatchSesh.com page counts a join. Joins started anywhere else aren’t counted.

**Retention.** Cloudflare stores each count for three months. Nothing in a count says whose it was, so nobody can look up or delete yours.
