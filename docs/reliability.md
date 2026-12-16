# Reliability requirements

These requirements apply equally to UI cleanups and backend work. Keep the extension, website demo, server, and protocol changes consistent; a convincing demo alone does not validate real sessions.

## Playback

- A seek issued by synchronization belongs to that command. A service landing on a nearby keyframe must not become another room-wide viewer command.
- After positioning a paused player, allow playback to start even if the decoder lands outside the drift tolerance. Repeated correction must not prevent `play()` from being reached.
- A slow native seek must finish as the correction that initiated it. A late completion cannot become a fresh room seek. A new user gesture can still take control.
- Use the actual seekable window when it is known. A moving window can temporarily exclude the room timestamp. Recheck availability as it moves and avoid repeated impossible seeks.
- A player may decline small playback-rate adjustments. Repeating an unchanged adjustment every tick can itself interrupt playback.
- Trusted native seek gestures take precedence over automatic correction, including gestures overlapping a correction. Exclude chat inputs and browser shortcuts.
- Ad and buffering waits must release when ready and have bounded recovery when a player disappears. Test mixed playback states rather than only identical viewers.
- When a second player joins a solo viewer who is already in an ad or buffering, apply the existing wait immediately. Reevaluate the hold when the waiting viewer recovers or leaves.
- A newcomer joining must never start playback, whoever the hold is named after. A hold for someone who dropped out ends as a pause when they never return, and a held room never starts playing to nobody.
- A start somewhere else cues every connected player there, also while the room waits for an ad or buffering.
- The chat only says "Everyone is ready" when everyone is. When the room stops waiting it says it plays on, and a play pressed into a wait says what the room still waits for.
- A page's first wait reading is always reported, so a reload during an ad cannot leave the room waiting for it. The background keeps the reported wait across a suspension.

## Access and sessions

- Only the server owner can authorize creating a new room. Bind that authorization to the individual room and give it a short lifetime.
- A guest can join an existing room with its code and any room password. A code from another instance, an unknown code, and a closed room do not create a room.
- Member reconnect and legacy call authorization still require their scoped credentials. Keep owner keys, creation proofs, room passwords and reconnect tokens out of invite links and logs.
- Keep per-address connection and join limits in place. A public download or a failed room lookup confers no hosting privileges.
- Failed joins must clear partially saved membership and release the server seat without waiting for a goodbye acknowledgement. Cleanup errors must not replace the original failure.
- A terminal socket close must end offline departure retries; it must never spin on an immediately resolved promise. Website joins must retain explicit access and maintenance refusal codes.
- Restoring a saved session while offline must recover when connectivity returns. Terminal socket refusals settle pending joins promptly and stop reconnect loops.
- A rejoin whose answer was lost must work again with the same token; only tokens from before the last rejoin are refused. A rejoin cut off by another drop must not restart the socket that is already reconnecting.
- A join that cannot be stored leaves the connection, and the member's other connections, as they were.
- Whoever is no longer in the room has their call sessions queued for closure, whether they left, were removed or timed out.
- A full room makes space for a new connection by dropping one that never joined, and website viewers are capped so returning players fit.
- Rooms are told when access changes and otherwise re-check rarely. Room policy and maintenance remain the operator’s responsibility across hibernation. Do not reintroduce per-wake or timed polling of the control plane: each ask is a billed request.
- A room with people connected stays open past its idle time, never past its lifetime.
- One usage report the call budget never answered must not end a call, also after hibernation; calls stop once the budget has been silent for longer than two reports.

## Regression coverage

| User action                                                                                | Automated evidence                                                                                                                                                                             |
| ------------------------------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Owner creates a room, guests join by invite, and members reclaim seats after disconnecting | Local Worker and WebSocket journeys in `tests/self-host.integration.ts`                                                                                                                        |
| Join a playing room or seek across an ad                                                   | `tests/join-speed.test.ts` and the three installed viewers in `tests/browser/installed-extension.spec.ts`                                                                                      |
| Open chat, type spaces, send with Enter, enter fullscreen and return                       | `tests/browser/player-overlay.spec.ts` covers focus, native controls and draft continuity. The three-viewer test also checks the room timeline.                                                |
| Open chat on a host with calling enabled                                                   | `tests/browser/chat-only.spec.ts` checks the installed chat, message delivery and movie controls. `tests/browser/popup-settings.spec.ts` covers saved call state, profile actions and reloads. |

A bug fix should add a test that fails for the original symptom. Run both room and installed-browser checks even if the change appeared cosmetic when it touches one of these actions. Record live service and physical-device checks separately from local fixtures.

### Replaying timing failures

Every unit run includes a deterministic sample plus known problem sequences. On CI the commit also selects extra cases. `pnpm test:playback:peers` runs the larger sweep. Each failure prints a replay command with its seed.

- `playback-contract.test.ts` uses explicit media timestamps across two to ten viewers. It checks that an old ready signal, a premature alarm, or clearing only some blockers cannot start the film. A manual pause must survive recovery. These expectations do not call the playback clock or deadline helpers.
- `playback-peers.test.ts` connects four to ten simulated players to the shared room rules. It varies control and event delays, clock samples, seek landing and the order of recovery. It checks for commands nobody issued, lost gestures, incorrect holds, and player positions after 20 seconds of uninterrupted recovery. It checks both each decoder against elapsed time and the spread between the earliest and latest decoder. Its 120 ms tolerance is a fixture assertion. Real services may refuse rate changes or land farther from a seek target.
- `rejoin-press.test.ts` exercises repeated drops, expired presses, missing tab reads, late failures and time sampling. Replayed commands carry the timeline sequence observed on rejoin. A newer server timeline wins even when the old press was already in transit. Both the extension and server must support the optional `replaySeq` field for this protection.
- `playback-deadlines.test.ts` compares pairs of server rooms receiving an alarm on opposite sides of the same action at the same time. It checks the timeline seen by a lobby viewer against storage as well as control, waiting and reconnect behavior.

For a playback change, run the larger sweep on the combined candidate. If a failure appears, replay that seed on the target branch, the candidate and the proposed fix. Keep a minimal failing test in the regular suite. Record the commit, seed, first unexpected command or timestamp, and whether it also occurred on the target branch. Check the opposite case too, such as one remaining viewer alongside the all-disconnected case. Retest the combined revision after the last change.

The regular CI run keeps 512 fixed peer schedules, known regressions and 2,048 schedules selected by commit. A pass applies to the exercised media behavior. Record browser, provider and real-device evidence separately.

## Verification and handoff

Two GitHub Actions jobs must pass before a pull request can merge into main.

- `community` checks formatting, types, unit tests, the release build, a Worker deployment dry run, room integration, and website and demo interactions.
- `browser-regressions` builds the browser packages and exercises the Chrome extension against isolated Workers. It tests multiple viewers, the eight service layouts, fullscreen keyboard behavior and text chat with older peers.

To run the same checks locally, install Chromium with `pnpm exec playwright install chromium`, then run `pnpm check`, `pnpm test`, `pnpm build`, `pnpm run deploy --dry-run`, `pnpm test:integration`, `pnpm test:community`, and `pnpm test:community:browser`. The release build produces all three browser archives.

The installed-extension tests use actual background messaging and a local Worker with controlled watch pages for every catalog service. The [support matrix](support-matrix.md) lists the signed-in checks and playback limits for each provider. They cover multiple viewers, seeks, ads, buffering, reloads, access restoration, and departures. They do not certify every native Safari behavior, or real subscription-service ad transition.

For legacy compatibility only, run `node scripts/test-community-browser.mjs --legacy-calls /path/to/1.5.1/watchsesh-chrome.zip` with a trusted local 1.5.1 build. This exercises an older client with a synthetic microphone and local WebRTC peer. The normal suite checks current downloads for the absence of call pages and controls. The retained call lifecycle and server tests still run.

Before publication, review source and built artifacts for private data, verify the approved Git identities, and inspect screenshots. After deployment, verify the live build identifier and all three downloadable archives. Keep one canonical checkout; record current status in the ignored local handoff, not in a new project copy. Use GitHub PRs and this document for shareable decisions, not private session transcripts.
