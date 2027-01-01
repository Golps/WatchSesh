# Reliability requirements

These requirements apply equally to UI cleanups and backend work. Keep the extension, website demo, server, and protocol changes consistent; a convincing demo alone does not validate real sessions.

## Playback

- A seek issued by synchronization belongs to that command. A service landing on a nearby keyframe must not become another room-wide viewer command.
- After positioning a paused player, allow playback to start even if the decoder lands outside the drift tolerance. Repeated correction must not prevent `play()` from being reached.
- A slow native seek must finish as the correction that initiated it. A late completion cannot become a fresh room seek. A new user gesture can still take control.
- A viewer's newest seek wins. The answer to an earlier one must not take their player back, and seeking again while the room lines everyone up is not a pause.
- A tapped, held or dragged seek control can seek many times a second. Send the first few at once and then only the newest, and let the room accept that pace.
- Use the actual seekable window when it is known. A moving window can temporarily exclude the room timestamp. Recheck availability as it moves and avoid repeated impossible seeks.
- A player may decline small playback-rate adjustments. Repeating an unchanged adjustment every tick can itself interrupt playback.
- Trusted native seek gestures take precedence over automatic correction, including gestures overlapping a correction. Exclude chat inputs and browser shortcuts.
- Ad and buffering waits must release when ready and have bounded recovery when a player disappears. Test mixed playback states rather than only identical viewers.
- A wait the room stopped waiting for stays given up when its viewer reconnects and reports it again. If it ended offline, the next ad or buffering holds the room as usual.
- When a second player joins a solo viewer who is already in an ad or buffering, apply the existing wait immediately. Reevaluate the hold when the waiting viewer recovers or leaves.
- A newcomer joining must never start playback, whoever the hold is named after. A hold for someone who dropped out ends as a pause when they never return, and a held room never starts playing to nobody.
- A start somewhere else cues every connected player there, also while the room waits for an ad or buffering.
- Pressing Play again near a pending start must respect the original readiness deadline. Only the exact same target can reuse earlier ready signals. A Pause in between doesn’t end that wait: Play before the deadline asks every player again.
- A queued playback command needs uninterrupted control. In host-only mode, handing over control invalidates the old host's queued command even if they become host again.
- The chat only says "Everyone is ready" when everyone is. When the room stops waiting it says it plays on, and a play pressed into a wait says what the room still waits for.
- A page's first wait reading is always reported, so a reload during an ad cannot leave the room waiting for it. The background keeps the reported wait across a suspension.

## Access and sessions

- Only the server owner can authorize creating a new room. Bind that authorization to the individual room and give it a short lifetime.
- A code the owner was never given, or whose room must have closed, is answered before a room object wakes. Only a code from the owner may wake one.
- A guest can join an existing room with its code and any room password. A code from another instance, an unknown code, and a closed room do not create a room.
- A member needs their own token to reconnect. Keep owner keys, creation proofs, room passwords and reconnect tokens out of invite links and logs.
- Keep per-address connection and join limits in place. An IPv6 /64 counts as one address. A public download or a failed room lookup confers no hosting privileges.
- Failed joins must clear partially saved membership and release the server seat without waiting for a goodbye acknowledgement. Cleanup errors must not replace the original failure.
- A terminal socket close must end offline departure retries; it must never spin on an immediately resolved promise. Website joins must retain explicit access and maintenance refusal codes.
- Restoring a saved session while offline must recover when connectivity returns. Terminal socket refusals settle pending joins promptly and stop reconnect loops.
- A rejoin whose answer was lost must work again with the same token; only tokens from before the last rejoin are refused. A rejoin cut off by another drop must not restart the socket that is already reconnecting.
- Being closed for sending too much is a drop to recover from, not a departure.
- Sleep, a locked phone or a new network can kill a connection without closing it. The extension and the website check theirs with keep-alives, and reconnect when the room doesn't answer. The new connection replaces the dead one at once. When nobody comes back, the room drops a member whose keep-alives stopped two and a half minutes ago. It looks when something else wakes it and needs no timer of its own. A silent website page may only be asleep and still gets its chat when it wakes, so the room keeps it until another viewer needs the place.
- A browser can put a hidden watch tab to sleep. Neither leaving nor the rest of the sesh waits for it to wake.
- A join that cannot be stored leaves the connection, and the member's other connections, as they were.
- A full room makes space for a new connection by dropping one that never joined, and website viewers are capped so returning players fit.
- Rooms are told when access changes and otherwise re-check rarely. Room policy and maintenance remain the operator’s responsibility across hibernation. Do not reintroduce per-wake or timed polling of the control plane: each ask is a billed request.
- A room with people connected stays open past its idle time, never past its lifetime.

## Regression coverage

| User action                                                                                | Automated evidence                                                                                                                              |
| ------------------------------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------- |
| Owner creates a room, guests join by invite, and members reclaim seats after disconnecting | Local Worker and WebSocket journeys in `tests/self-host.integration.ts`                                                                         |
| Join a playing room or seek across an ad                                                   | `tests/join-speed.test.ts` and the three installed viewers in `tests/browser/installed-extension.spec.ts`                                       |
| Open chat, type spaces, send with Enter, enter fullscreen and return                       | `tests/browser/player-overlay.spec.ts` covers focus, native controls and draft continuity. The three-viewer test also checks the room timeline. |
| Tap, hold or drag a seek control                                                           | `tests/seek-burst.test.ts` and `tests/sesh-recovery.test.ts`, plus runs of quick skips in `tests/playback-peers.test.ts`                        |
| Lose the connection without it closing, on the website or in the extension                 | `tests/room-client.test.ts`, `tests/room-link.test.ts`, `tests/room-ownership.test.ts` and `tests/room-server.test.ts`                          |
| Send a message and adjust the movie volume                                                 | `tests/browser/chat-only.spec.ts` checks delivery and volume controls. `tests/browser/popup-settings.spec.ts` covers profiles and reloads.      |

A bug fix should add a test that fails for the original symptom. Run both room and installed-browser checks even if the change appeared cosmetic when it touches one of these actions. Record live service and physical-device checks separately from local fixtures.

### Checking event order

`pnpm test` checks every ordering, including repeats, within these short scenarios.

- `playback-order.test.ts` starts with a seek or a change of title. It checks four events at a time against a separate model of pending players, waits and pauses, then advances the clock to either side of the start deadline.
- `host-handoff.test.ts` checks whether a temporary host's queued Play still applies after each step of a four-event sequence of reconnects, departures and clock advances. It runs with host-only and shared controls.
- `guest-invite.test.ts` checks six extension status reports after leaving. Missing a report must never trigger another join. An explicit retry must still work.

Run these cases alone with `node --import tsx --test tests/{playback-order,host-handoff,guest-invite}.test.ts`. On failure, `checkSequences` prints the original order and a shortest subsequence that reproduced the error name and message. Start each replay from a fresh fixture and keep assertion messages stable so removing events can reproduce the failure.

### Replaying timing failures

Every unit run includes a deterministic sample plus known problem sequences. On CI the commit also selects extra cases. `pnpm test:playback:peers` runs the larger sweep. Each failure prints a replay command with its seed.

- `playback-contract.test.ts` uses explicit media timestamps across two to ten viewers. It checks that an old ready signal, a premature alarm, or clearing only some blockers cannot start the film. A manual pause must survive recovery. These expectations do not call the playback clock or deadline helpers.
- `playback-peers.test.ts` connects four to ten simulated players to the shared room rules. It varies control and event delays, clock samples, seek landing and the order of recovery. It checks for commands nobody issued, lost gestures, incorrect holds, and player positions after 20 seconds of uninterrupted recovery. It checks both each decoder against elapsed time and the spread between the earliest and latest decoder. Its 120 ms tolerance is a fixture assertion. Real services may refuse rate changes or land farther from a seek target.
- `rejoin-press.test.ts` exercises repeated drops, expired presses, missing tab reads, late failures, host transfers and time sampling. A reconnect replay carries the timeline sequence observed on rejoin (`replaySeq`). A change of control can leave playback unchanged, so room snapshots also include a `controlSeq` counter when control changes. Replays and delayed presses carry that counter as `replayControlSeq`. The server checks these values when the command arrives. Older peers can still connect, but both the extension and server need the new fields to protect against a temporary handoff.
- `playback-deadlines.test.ts` compares pairs of server rooms receiving an alarm on opposite sides of the same action at the same time. It checks the timeline seen by a lobby viewer against storage as well as control, waiting and reconnect behavior.

For a playback change, run the larger sweep on the combined candidate. If a failure appears, replay that seed on the target branch, the candidate and the proposed fix. Keep a minimal failing test in the regular suite. Record the commit, seed, first unexpected command or timestamp, and whether it also occurred on the target branch. Check the opposite case too, such as one remaining viewer alongside the all-disconnected case. Retest the combined revision after the last change.

The regular CI run keeps 512 fixed peer schedules, known regressions and 2,048 schedules selected by commit. A pass applies to the exercised media behavior. Record browser, provider and real-device evidence separately.

## Verification and handoff

Two GitHub Actions jobs must pass before a pull request can merge into main.

- `community` checks formatting, types, unit tests, the release build, a Worker deployment dry run, room integration, and website and demo interactions.
- `browser-regressions` builds the browser packages and exercises the Chrome extension against isolated Workers. It tests multiple viewers, the eight service layouts, fullscreen keyboard behavior and text chat.

Each one sums up smaller jobs that run at the same time. The extension tests are split into four parts on separate machines, and every test runs in exactly one part. A pull request that only edits `README.md` or guides in `docs/` runs just the formatting, type and unit checks. Every push to main runs everything, because a release needs that result. Branch pushes without a pull request aren't tested; start the workflow by hand if you need one.

To run the same checks locally, install Chromium with `pnpm exec playwright install chromium`, then run `pnpm check`, `pnpm test`, `pnpm build`, `pnpm run deploy --dry-run`, `pnpm test:integration`, `pnpm test:community`, and `pnpm test:community:browser`. The release build produces all three browser archives.

The installed-extension tests use actual background messaging and a local Worker with controlled watch pages for every catalog service. The [support matrix](support-matrix.md) lists the signed-in checks and playback limits for each provider. They cover multiple viewers, seeks, ads, buffering, reloads, access restoration, and departures. They do not certify every native Safari behavior, or real subscription-service ad transition.

Before publication, review source and built artifacts for private data, verify the approved Git identities, and inspect screenshots. After deployment, verify the live build identifier and all three downloadable archives. Keep one canonical checkout; record current status in the ignored local handoff, not in a new project copy. Use GitHub PRs and this document for shareable decisions, not private session transcripts.
