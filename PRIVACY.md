# WatchSesh data use

The extension reads playback state, media identifier/title, and controls the selected watch tab on a supported streaming service (Netflix, YouTube, Disney+, HBO Max, Hulu, Prime Video, Paramount+ or Peacock). It does not collect streaming-service credentials, cookies, or video. Login stays with each service. On Amazon it runs only on Prime Video pages, never the rest of the store.

The website stores a display-name preference locally. The extension stores display name and chosen avatar, room/session, selected tab identifier, and playback/connection state in local storage to survive background restarts. Leave the room to clear its active session; stale server sessions expire.

Cloudflare room storage contains names, chosen avatars, randomly assigned player identifiers, room code, media identifier/title, playback state, and expiration. Website lobby connections are observers; extension connections are players. Joining requires admission to this instance plus the room invitation and any configured room password. Names are self-selected, not verified identities.

Optional profile photos are processed in your browser. Only the thumbnail is saved in extension storage and shared with the room; the original file and its metadata are not sent. Other people in the sesh can see your avatar. No separate photo hosting is used.

Chat is broadcast, not stored server-side. Each website tab keeps at most 100 received messages in memory, and refresh loses them. The extension keeps the latest 150 messages and room activity lines (joins, leaves, play, pause, skips) in local storage so the chat survives page reloads, and clears them when you leave or the room ends. Late arrivals do not receive earlier messages. Transport uses HTTPS/WSS; end-to-end encryption is not implemented.

Voice and video are optional. When you join a call, the extension requests microphone permission and, if you enable video, camera permission. Call media is sent through Cloudflare's SFU and may use its TURN relay; it is separate from the Netflix movie stream. Other call participants receive the tracks you publish. WatchSesh does not record calls. These calls are not end-to-end encrypted; Cloudflare processes media and connection metadata. Room storage holds published track identifiers, mute state and SFU session ownership until room expiry. Leaving a call stops local capture and subscriptions.

Initial lobbies expire after 30 minutes. Membership/playback activity extends lifetime to six hours; last-player departure shortens it to two minutes. Heartbeats/chat do not extend it. Every room expires within 12 hours of creation. Cloudflare processes network requests and provides the host with platform metrics such as request counts. The supplied deployment configuration disables optional Workers Logs.

The operator of the WatchSesh site you connect to controls its Worker and room data. The community website and extensions send room traffic to that instance. Each group sets its own invitation policy within the invite-only service.

A community instance uses an owner-issued access pass to authorize room creation. Hosted deployments using Cloudflare Turnstile also check for automated abuse. Turnstile processes browser and network signals under the [Cloudflare Privacy Policy](https://www.cloudflare.com/privacypolicy/) and [Turnstile Privacy Addendum](https://www.cloudflare.com/turnstile-privacy-policy/). Verification tokens are single-use and checked on the server.

WatchSesh sends no website analytics or aggregated playback diagnostics. During a room, clients exchange playback, buffering, and connection state with their own host to keep viewers in sync. If the host enables calls, the call budget reads aggregate bandwidth used by that host’s Cloudflare Realtime account.
