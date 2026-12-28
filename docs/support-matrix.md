# Browser support

| Browser                      | Build       | Needs                                                            | Verification                                                                                            |
| ---------------------------- | ----------- | ---------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------- |
| Chrome / Chromium            | chrome-mv3  | Chrome 120+                                                      | Installed extension in Chromium on eight controlled players and a public YouTube video.                 |
| Firefox                      | firefox-mv2 | Firefox 128+                                                     | Temporary ZIP install in Firefox 157 via WebDriver. Signed-in playback and audio still need testing.    |
| Safari on macOS              | safari-mv2  | Safari 18+ with an app wrapper, or 18.4+ for a temporary install | Earlier user testing on Netflix. Recheck fullscreen and audio in the installed app after these changes. |
| Edge                         | chrome-mv3  | Chromium 120+                                                    | Uses the Chromium package. An Edge-specific viewing session is pending.                                 |
| Mobile and TV streaming apps | —           | —                                                                | Desktop browser extension only.                                                                         |

Seeking on Netflix goes through Netflix's own player from a script in the page's world, which needs `world: 'MAIN'` content scripts (Chrome 111, Firefox 128, Safari 18). The build sets Chrome 120 as its minimum. The extension talks to the website through a content script on the host address the user approves. The community build can connect to any supported HTTPS host.

Netflix's player is not a public API and may change; when it can't be reached, WatchSesh can still play and pause but does not seek. Netflix ads are not detected yet. Titles differ by region, so everyone in a sesh needs access to the same one. A browser may ask for a click before it lets a page play with sound.

## What the installed extension exercises

The default browser suite runs the packaged extension in Chromium with test access to local hosts, a local room server and eight controlled watch pages. In both themes it compares the chat launcher with a native control, starts a room, enters and exits element fullscreen, clicks the adjacent native control, types spaces in chat, reopens chat with the keyboard and replaces the native control row. A catalog check requires a fixture for every supported service.

For each controlled player, two separate Chromium profiles join the same room. The test compares the videos' playback positions after a ten-second seek, a guest reload, play and pause. It also checks that the invite opens the correct watch page, including the handoff from Amazon to Prime Video. The Netflix fixture records seeks through its player session. On the six early-access players, the guest's video is replaced mid-playback and the old video's pause must leave both viewers playing. Signed-in playback still needs separate verification.

These player tests use local host permissions in a disposable copy. The separate Linux CI check uses the unmodified Chrome ZIP and the native site permission prompt on a loopback copy of WatchSesh.com. It checks that denying access keeps the invite without joining, then tests connecting to that site and returning to the room after approval.

Three installed viewers also join a running YouTube fixture, compare their decoded playback positions, seek, and recover from an ad. On the six early-access players, each fixture shows a visible ad indicator alongside an earlier hidden one. The room should wait, the extension should withhold the ad clock, and content should become readable again when the visible indicator disappears. The room and playback suites separately exercise uneven buffering, a suspended viewer, reconnects and departures.

Two clean, signed-out Chromium profiles also played a public YouTube video in one local WatchSesh room. Their measured clocks converged within half a second. A guest’s native forward seek and the host’s rewind reached both players. The real fullscreen toolbar stayed clear of the panel, typing preserved the draft and sending a message left the playback sequence unchanged. This check exercised the public player with a local backend; subscription playback and mixed ad tiers require separate acceptance.

## Checking a live player

After `pnpm build`, run `pnpm test:player:live` to open two fresh Chromium profiles on a public YouTube video. The installed extension connects both viewers to a disposable local room. The check compares the launcher with a native control during the player’s own idle timer, confirms the two videos are playing within 0.6 seconds of one another, and verifies that clicking in chat and sending a message leaves the room timeline unchanged. It needs an internet connection and playable media.

An HTTPS watch URL for another supported service can be supplied in `WATCHSESH_TEST_WATCH_URL` if that title plays in a fresh signed-out browser. A sign-in wall, unavailable title or DRM requirement prevents a live result. The required merge checks use isolated player fixtures for all eight services so they run without streaming accounts.

On a signed-out public Paramount+ episode page, Playwright WebKit played the opening on a 55:36 timeline. The production WatchSesh launcher ran directly in the page and was compared with Paramount’s fullscreen button frame by frame. Both stayed visible on hover and faded on idle, with a maximum opacity difference of 0.003. This check covered the launcher only. A seek past 15:00 timed out, so the footage in the opening could include a stitched ad. Installed Safari and two-viewer Paramount+ playback still need verification.

## Service acceptance

| Service     | What to check with two signed-in viewers                                                                                                                                                                                                              |
| ----------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Netflix     | Check native transport, subtitle and audio menus with chat open in fullscreen. Seek, switch episodes and leave during buffering. Netflix ad detection is unavailable; use an ad-free title for synchronized sessions.                                 |
| YouTube     | Pair Premium with an ad-supported viewer on a prerecorded watch page. Check prerolls, midrolls, post-ad loading, same-tab navigation and normal, theater and fullscreen layouts. Shorts, embeds and live/DVR are outside the supported playback flow. |
| Hulu        | Check the separate ad and content video elements during an entire break, especially when the content element disappears. Seek and advance to the next episode after the break.                                                                        |
| Disney+     | Reopen chat after the player replaces its web-component controls. Check the captions menu, next episode and the first playable content frame after an ad.                                                                                             |
| HBO Max     | Open a shared watch link via both supported domains. Check scrubber, skip controls, next-episode identity and return from an ad.                                                                                                                      |
| Prime Video | Check the top control row and subtitle menu on both Amazon video and Prime Video title pages. The URL can identify a series rather than its episode, so viewers must select the same episode.                                                         |
| Paramount+  | Check that replacing the controls retains chat and keyboard focus. Verify seek, episode autoplay and ad recovery on both viewers.                                                                                                                     |
| Peacock     | Check that invite links retain the on-demand title and playback variant. Verify fullscreen controls, seek, and the transition back to content after ads. Live channels are outside the on-demand adapter.                                             |

Disney+, HBO Max, Hulu, Prime Video, Paramount+ and Peacock remain early access. Use ad-free plans for these services until two real accounts validate their ad inventory. Stream-stitched ads can lack any visible marker, and regional catalogs, DRM seeks and device audio policies require real-provider checks. A pass on a controlled player establishes behavior for that fixture. Record signed-in service, browser, plan and observed behavior separately when those checks are available.

For the room suite and browser commands, see [development](self-hosting.md) and [reliability](reliability.md). The service-specific YouTube checks are in [YouTube acceptance](youtube.md).
