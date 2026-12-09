# YouTube test integration

This adapter supports desktop prerecorded watch pages. For current browser evidence and outstanding signed-in service checks, see the [support matrix](support-matrix.md). Older preview findings below document the player changes that motivated specific regression tests.

## Independent service design

- `player/youtube.ts` selects only the main YouTube video and owns play/pause/seek/rate commands. `youtube-content.ts` rejects ad clocks, mismatched displayed/video identity, live/DVR and incomplete content. After loading or same-element navigation, a content event or decoded data on a fresh resource establishes readiness; clearing an ad flag or a late canplay event alone does not trust the ad's clock. Same-blob reuse across different videos deliberately stays untrusted until new-resource evidence; verify this on actual YouTube before release.
- Every playback command is guarded, including pause and rate changes. Ads play normally; no ad removal/skipping. After an ad, content loading remains a buffering wait instead of releasing the room prematurely. Existing room wait deadlines apply.
- `overlay/youtube-overlay.ts` owns player/control roots, native opacity selection, reserved sidebar space and compact placement. Netflix selectors and layout stay in `netflix-overlay.ts`. The shared iframe lifecycle accepts an explicit adapter.
- Native chrome opacity is authoritative, including transition easing and immediate hides. Observed current YouTube fade durations varied between standard/theater/fullscreen (100–250 ms); no one duration is assumed. The 3-second idle fallback applies only when native chrome is unrecognized.
- Watch together is a native page button inside the channel/Subscribe/Join group, 8 px after its last native control. It scrolls and reflows with that group; no placeholder slot or fixed-position copy tracks it. Hover/press changes only transform and shadow, never the row's dimensions. YouTube retains its own action-row wrapping rules. A presentation-only parent message reveals setup in the existing extension iframe; room creation and verification remain in the extension. The in-player chat button is the shared one every service uses ([player controls](player-controls.md)); Open chat remains in the page row. The chat uses an isolated top-level layer, reserved page width and a single-column native page when the remaining width is narrow.
- Shared room transport, timeline and chat remain common. Sessions currently use normal speed (1×); local speed changes are corrected without becoming shared pause/seek intents. Room drift nudges remain distinct from user speed changes.
- URLs accept desktop watch links and canonicalize youtu.be links. Shorts, live URLs and embedded players are excluded. A live/DVR watch URL is also rejected by player readiness.
- New joins start in a blank tab and navigate to the room's actual service, avoiding a Netflix bootstrap visit. Tab steering checks both service and video identity.

## Branding and FAQ

Website, install copy, extension description, room states and generic errors identify WatchSesh as a watch-together extension. Supported services are listed separately. Common FAQ questions remain together, followed by keyboard-accessible Netflix/YouTube tabs for service-specific answers. Panels animate when switching; the accordion remains exclusive across all questions. Privacy text refers to the selected streaming service. Prelaunch noindex and the approved logo social image remain unchanged.

## Verification and release gate

Automated checks cover ad entry/exit, same-element navigation, stale clocks, loading after an ad, live/Shorts/embed exclusion, URL validation, rate correction, native ancestor opacity, bounded anchors and prior Netflix regressions. Real server integration adds two YouTube viewers, scheduled seek readiness and ad hold/resume. These tests exercise synthetic browser/media state and real server sockets; they are not two real YouTube players.

Current player DOM was inspected at a public Blender video in standard/theater/fullscreen, including displayed video identity and native control styles. The local layout fixture runs the production overlay, YouTube adapter and real chat component with mocked extension storage/messaging; it does not replicate YouTube's own layout engine.

Before promoting this build, verify on installed Safari and Chrome (Firefox after):

1. Start/join from YouTube and from the website; link opens the correct service, browser check loads, profile/theme/chat/calls work.
2. Two actual viewers: play/pause, forward/back seek, different buffers, hidden tabs, reconnect and host-only permissions.
3. Different ads: preroll/midroll, skipped/completed ad, post-ad content load, no ad clock or ad commands reaching the room.
4. Native playback speed controls, normal/theater/fullscreen and resize/scroll, recommendations and next-video navigation. Native captions/settings/transport must remain visible beside the chat.
5. The in-player chat button waits for playback on Netflix and is available with YouTube's native control row; it fades with the native controls, and panel width persists.
6. Live/DVR/Shorts/embed exclusions communicate their limit; confirm no false live classification on ordinary videos.

Record the browser, plan combination and result when checking real ad inventory, paid titles and account-specific layouts. Keep those results separate from the installed fixture suite.

## Earlier preview findings

The installed Safari user test found real overlap, dead start-button clicks, oversized launcher and asymmetric hover behavior that the earlier simplified fixture did not expose. Previous fixture acceptance must not be treated as installed-browser validation. The chat frame was in the player's z-index/overflow context; it now mounts in a top-level isolated, pointer-transparent host with an explicitly interactive iframe. The native launcher replaces the iframe launcher on YouTube only; page code can request chat presentation, never room/playback/call actions. Tests cover native button placement, opening, drag suppression/persistence and delegated opacity. Live YouTube DOM and CSS were inspected, but only the in-app browser is exposed; installed Safari playback/calls remain unverified.

The early preview used a narrowly scoped response-header rule for the browser check. The current deployed policy should be verified against the repository’s headers before changing that rule.

## Follow-up after installed Safari feedback

The user confirmed the current preview was reloaded and blur occurred only with chat open. Removed forced video dimensions/object-fit and docked-page isolation/overflow clipping that could disturb Safari compositing; native YouTube owns video geometry. During a sidebar drag only iframe width changes once per display frame; native page width stays at the drag-start width and reflows once on release. No installed-browser frame-rate or sharpness result is claimed.

Visible metadata selection skips retained hidden pages; row identity and native launcher attachment changes invalidate placement, even at identical geometry. The minimized control no longer depends on observing an earlier playback event. Watch together belongs to the owner/Subscribe/Join group, before its end margin. The native action row retains YouTube's own responsive rules; the extension no longer forces either group to wrap.

Visible native modal dialogs suppress both overlay and native launcher while preserving the chat document/session; they restore when the dialog closes. Inspected a real YouTube purchase sign-in popup's modal renderer, and reproduced show/hide behavior in the component fixture. This does not grant access to paid titles or establish that every subscription dialog variant is covered. Paywall entitlement and real ads still need installed acceptance. Automated coverage includes deferred page resize, native launcher replacement, stale hidden metadata and visible modal detection.

### P02 readiness follow-up

The user reports P02 on the first video after reloading and after switching videos. Fixed two reproducible loading latches: the shared watch-page reader no longer requires a second metadata event after YouTube's own content-identity gate confirms readiness, and the YouTube gate can recover ordinary loading from current decoded data even when an event was missed. Navigation still rejects the previous source; ad sources, mismatched IDs, nonfinite durations and live/DVR remain rejected. Ambiguous same-blob reuse is still conservative. Regression tests run the production watch-page reader through startup without metadata, navigation to a fresh source, ad entry/exit and buffering recovery. This reproduces a possible P02 cause; the user's actual Safari failure has no captured player trace yet.

### Minimized chat discovery

On YouTube, minimizing a joined chat now retains an `Open chat` button in the original channel/Subscribe area. It opens the existing chat document/session; it never starts a second room. The labeled page action stays available when player controls fade, repairs metadata replacement and disappears while chat is open or a native modal blocks the page. The native player bubble remains a shortcut. It shares the visible captions/settings control's group and measured dimensions instead of a fixed 32 px box; persisted drag positions use the measured center. The live inspected layout has nested left/right groups and 48×40 px native buttons. Other YouTube layouts are measured at runtime.

Automated tests cover nested control placement, changed native dimensions, drag/cancellation center handling, page reopen clicks, opacity-independent page access, metadata replacement and modal/open-panel cleanup. Production-component fixture measurements show equal bubble/settings bounds and center; clicking Open chat while the player control opacity is zero restores the same mock session. This remains fixture validation, not installed Safari acceptance.

### Player and setup quality follow-up

The YouTube shortcut now always belongs to the actual native control group. It ignores saved viewport floating coordinates and has no drag-to-body path, fixing both scrolling over the description and misplaced fullscreen positions. Its hit box follows the native button; its visible stroked glyph matches the measured native settings-path height rather than the entire SVG canvas. Saved floating preferences are not erased.

Starting a session opens the existing chat iframe as a themed setup panel before naming/verification. The normal 300×65 Turnstile widget lives inside that panel, with a 332px minimum dock width, cancel while checking, fresh-token retry after failure, and retained inline errors. Verification, keys, server siteverify, and production Cloudflare configuration are unchanged. Widget internals are Cloudflare-controlled; no cross-origin restyling or bypass. Protected room creation still requires real token validation. The local component fixture uses an explicitly labeled mock check, so successful production token submission/replay remains unverified.

Leave confirmation opens a centered, themed native dialog inside chat with equal Stay/Leave sesh buttons; the invite row keeps identical bounds. Stay receives initial focus, Escape cancels, and focus returns to the Leave trigger. Only explicit confirmation sends a leave request; duplicate pending submissions are blocked and failures remain visible for retry. At narrow widths the redundant Invite text hides to preserve code/copy space. Popup service badges use bundled official favicons: YouTube 144px from its public page icon link (https://www.youtube.com/s/desktop/4427e880/img/favicon_144x144.png), Netflix 64px from https://assets.nflxext.com/us/ffe/siteui/common/icons/nficon2016.ico. No remote icon requests at runtime.

Quality pass: production-component fixture checks verification open/fail/retry/cancel, 300px check fitting 304px inner width without horizontal overflow, unchanged invite bounds with leave confirmation open, player-relative scrolling with invariant 4px bottom offset, fullscreen control-row alignment and reopening, and both icon loads at 24px display width. Unit tests cover a pre-existing floating preference, native control replacement, measured glyph/box changes, and bounded setup minimum widths. Evidence: work/youtube/setup-sidebar.png, leave-dialog-light.png, fullscreen-shortcut.png and service-header PNGs. This is not installed Safari certification; real media/ad transitions, SVG appearance under YouTube variants, native mode transitions and verification token flows still require installed acceptance before promotion.

Leave-flow component acceptance: opening confirmation preserves invite top/height/code width exactly (122.42/63.20/262 px in the checked layout). Stay and Escape send no leave request; Stay restores focus to the trigger. A mocked failure leaves the dialog open with an error after one request; explicit retry makes the second request and closes. Buttons are equal 127px at normal width and 90px at the narrow width, without dialog overflow. Request tests use a mock transport and do not disconnect a real session.

## Native page action correction (16 October 2026)

The supplied 18-second Safari recording shows the start button separating vertically from Subscribe during scrolling, with the native right actions on a lower row. The former fixed iframe followed a measured placeholder, and injected flex-wrap rules changed YouTube's row layout. Start now uses the same real page-button lifecycle as Open chat. Its click reveals setup in the existing frame without directly sending room/playback commands. Removed the placeholder sizing/anchor path and forced row/owner wrapping.

Production-component fixture checks: right actions retained identical x/y/width/height through hover; the only movement was the button's 1.5 px press transform. Long channel, owner, action-group and button vertical centers all matched at311.25px; scrolling retained owner/button alignment. Start opened the actual setup component; cancel restored the page button; a visible native dialog removed the button and closing it restored it. The iframe was1×1px while the native start action was displayed. These are fixture checks plus inspection of real YouTube layout, not installed Safari acceptance. New regression coverage exercises start/reopen reuse, measurement-independent native attachment, setup-message sender validation and metadata replacement.
