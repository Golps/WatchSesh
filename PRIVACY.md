# WatchSesh data use

Your host chooses where to run WatchSesh. Here’s what the published software shares with that host and what stays in your browser.

## Who runs your room

The address in your invite identifies the host. Your browser connects to that address for the room, chat, and playback sync. Your friend’s invitation takes you to the server they chose. Hosting a room does not by itself give WatchSesh maintainers access to that room or its hosting account.

## Your dashboard key

The owner key unlocks the host dashboard. Enter it only at /owner on the address you deployed. The dashboard keeps the entered key in the page’s memory and sends it over HTTPS to that same server to verify owner actions. Locking the dashboard or leaving the page clears its copy. Friends only need their room invite and any room password.

On Railway, the service reads the owner key from its private variables. People who can administer the service may be able to see the key or change how it is used. Railway operates the network and the volume that stores the site’s room data. On Cloudflare, the key is an encrypted Worker secret. Your Worker can read it to check requests.

The optional Cloudflare command-line helper runs on your computer. Cloudflare’s Wrangler tool requests account read and Workers script access, which may cover more than one account. Wrangler stores temporary sign-in credentials in a private folder on your device. The helper requests logout and removes that folder on exit. A crash may leave a folder or authorization behind. Your checkout keeps the site address, account and Worker identifiers, release and progress for safe retries. The helper sends your dashboard password to Cloudflare as a Worker secret. No WatchSesh setup service receives your password or credentials. Invite links never include it. Anyone you authorize to deploy different code to your Worker can change how it handles secrets.

## Playback and profiles

The extension reads the title, media identifier, and playback state of the streaming tab you select. Each person streams the video directly from their own streaming service. WatchSesh does not collect streaming-service passwords, cookies, or the video itself.

Your browser remembers your display name and theme. The extension saves your paired server, profile, selected tab, and active room so it can reconnect. If you choose a profile photo, your browser crops it to a thumbnail and shares that with the room. The original file and its metadata stay on your device.

## Room access and chat

People with the invite link or room code can join an open room on its host’s server. If the room has a password, the server checks it against a salted hash. The room holds display names, avatars, player IDs, and playback state. Members choose their own names.

The host’s server stores the latest 50 chat messages, including quoted text in replies, for extension users who join or reconnect. It deletes the room’s chat when the room closes. A website lobby tab keeps up to 100 entries in memory. The extension saves up to 150 messages and activity entries on the device and clears them when you explicitly leave. Chat is encrypted in transit. The host’s server can read it.

## Voice and video

The current extension and the website demo use text chat. Neither requests access to your microphone or camera. A profile picture is a still image you choose to share.

Older extensions can still use voice and video on configured Cloudflare hosts. The Railway template does not support calls. If a Cloudflare host enables calls for those older versions, their Worker uses their Cloudflare API credentials to set up media connections. Those credentials are kept out of browser downloads and room invites. Joining a call requests microphone access. Turning on video requests camera access. Cloudflare Realtime forwards your published tracks to other participants and may use a TURN relay. Calls are encrypted in transit. They have no end-to-end encryption between participants. The room tracks call membership, mute status, and track identifiers to connect participants. Leaving a call stops local capture. WatchSesh does not record calls.

## Room lifetime and diagnostics

A new room waits up to 30 minutes for its first player. Once the last player leaves, the room closes after two minutes unless someone rejoins. Connected players can keep a room open for up to 12 hours from creation.

The published software sends no visitor analytics or playback diagnostics to the maintainers. Your host’s provider processes network requests and may retain request logs and usage metrics. Optional Cloudflare Worker logs are off in the supplied configuration. Hosts control their own logging settings. For legacy calls, the call budget uses the host’s aggregate Cloudflare bandwidth usage.
