# Playback and text chat verification

Each participant plays a separate copy of the stream. The room coordinates the shared timestamp, while the extension measures and corrects the position of each participant’s player.

## Behavior

- Pending starts follow clock corrections. A new pause and play can start promptly even if the previous play command was recent.
- A visible group player that stays 40–80 ms ahead or behind for one second gets at most one extra speed correction per timeline. Alternating readings and gaps over 500 ms restart that observation. Larger errors keep the existing correction rules. These are tuning thresholds, not a guarantee of frame timing on different screens.
- The start of a continuous interruption anchors a new guest’s position even when an ad turns into buffering. Each reason still gets its own timeout. The room runs due playback work before contacting the call provider to clean up old sessions.
- A YouTube ad holds the shared content timeline. Chat identifies whose ad is running. The ad viewer's own service controls the ad; WatchSesh never seeks or pauses the ad resource. Playback resumes through the room's existing readiness coordination.
- When YouTube reuses a media URL, the extension checks the decoded player against the service’s content identity and timing. A stable, nearly equal-duration title or the resumption of a previously trusted movie can recover. When the evidence remains ambiguous, the viewer gets a refresh hint and their player withholds the uncertain timestamp from the room.
- A paused Safari player with real buffered content can clear a buffering hold even when it reports readyState 2. The first post-ad autoplay event reconciles with the room instead of replacing it.
- A trusted gesture on YouTube's native seek controls takes priority over a pending correction. Host-only playback still applies. Seek activity includes direction and destination, including jumps that also pause or cue playback. Subsecond adjustments are not described as skips.
- If a friend pauses one video just as someone else chooses the next, the room keeps the new video. Playback commands identify the room and the specific visit to a title, including when the group returns to a video it already watched. A recent offline play or pause can be replayed after reconnecting to that same visit. Update both the extension and the host’s Worker for this check.
- Following another YouTube video tries native routing and confirms URL adoption before normal navigation. Native routing preserves the chat document.
- Older clients can still send call state in a room snapshot. This must never open a device, interrupt a draft, display a call badge or ring the current extension.
- The two lines beside the avatars describe playback, an ad, buffering or reconnection. They keep the chat in place during interruptions. Invite reveals the room code and copy action. Session settings group theme, sound, host controls and leaving.
- The extension and demo use text chat on all hosts. The browser packages exclude the call and permission pages. An extension update clears saved call intent while preserving the paired host and room membership.
- The player adapts to the window, chat width and fullscreen mode while preserving aspect ratio. Sound settings control the movie volume and away-tab chat pings.
- Profile pictures identify people in the header, roster and messages. Your own picture opens the editor. Other profiles show name, picture, presence and host status. The crown and Host label follow changes of host. A departed member without a current profile uses their initial.

### Compatibility for server operators

The dashboard creates rooms and leaves existing server policies unchanged. On Cloudflare servers that previously enabled calling, older installations may still use the configured provider and incur bandwidth charges. This does not affect the current text-only client. [Privacy details for older extensions](../apps/web/public/older-versions.txt)

To turn off the old service on a server you manage, send an authenticated POST to that server’s [owner endpoint](../apps/server/src/access-http.ts) at `/api/admin/access` with JSON `{"do":"setCalls","enabled":false}`. Use the existing owner key as a bearer credential over HTTPS and keep it out of logs and command history. Verify `calls` is false at `/api/instance`. The command leaves the room mode and stored rooms intact. The server rejects this change in maintenance mode.

## Verification boundary

Automated tests cover ad and source identity, buffer recovery, explicit scrubbing and permissions, post-ad autoplay, native navigation fallback, movie volume and directional seek activity. Separate compatibility tests cover the retained call modules and server. The demo uses simulated people and messages.

Before promoting a release, check Premium Safari and ad-supported Chrome with matching builds. Exercise preroll and midroll ads, seeks before and after ads, resizing, fullscreen, chat minimize and reopen, movie volume and chat pings. Record any missing real-device or provider coverage.

## Session preferences and moderation

The host can add/change/remove a session password from Preferences before sharing an invite. Passwords are 4–128 characters, case-sensitive, and never included in invite URLs, room views, or membership storage. The Worker stores a random-salt PBKDF2-SHA256 verifier (100,000 iterations), allows five wrong passwords per connection (new connections are rate limited per address), and separately limits join attempts per socket. There is no room-wide lockout, so a guesser can't keep friends out. Website lobby admission and extension membership both require the password. Current membership tokens can reconnect without retyping it. Changing a password keeps members connected and disconnects lobby seats, which must authenticate again.

Only the current host may remove another member. Removal persists the reducer's leave event before notifying/closing that member's sockets, removes their call metadata/token authorization, durably queues force-closure of their SFU publications and subscriptions, and releases waits. A stale token is rejected rather than silently creating a new member. Provider cleanup runs outside the playback/chat queue, retries with backoff after failures, survives room closure and uses generation checks so a late allocation cannot be erased by an earlier cleanup. In-flight SFU replies recheck membership and queue late resources rather than returning them to a removed caller. Closure is eventual if the provider is unavailable; mock upstream tests do not certify live SFU behavior. This is removal, not a permanent ban: an explicit new join with a valid invite/password is permitted. Host permissions are checked server-side at execution time and follow normal host succession.

Replies are flat messages in the main chat with one server-generated quote of a recent parent. Replying to a reply quotes only that message's text, never a recursive chain. The parent ID must exist in the room's bounded recent history; stale references return a clear error. Quoted text renders through Svelte escaping or DOM textContent. Existing chat retention limits still apply.

Away-tab message pings default to on. The extension respects saved preferences. Only changes to who is watching trigger join or leave sounds. Browsers can block sounds until the viewer interacts.

Local regression evidence includes salted-verifier/malformed-color tests, real workerd/WebSocket password admission, per-connection guessing limits that leave other joiners unaffected, unauthorized moderation/settings refusal, stale-token and call-access rejection after removal, and flat reply validation. Component QA verifies compact chat bubbles, quote composer, movie volume, themed preferences and reduced-motion-aware disclosures. Mobile layout is tested at phone width. This does not certify a physical Safari keyboard.
