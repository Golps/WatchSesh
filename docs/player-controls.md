# In-player chat button

Every service shows the same chat button inside its player: a plain outline chat bubble in the player's own control row. Before a sesh it starts one (labelled "Watch together"); in a sesh with the chat hidden it shows the chat again, with the unread count or a waiting call on a small badge. The chat frame itself only ever shows the open panel, toasts, the autoplay hint and the way back to the show.

The launcher sits in the native control row and uses a neighboring control as its reference.

- When the row fades, the launcher shares that same transition. When a service fades each control separately, WatchSesh follows the neighboring control’s opacity and hit testing.
- The player determines how long the controls stay visible. Some players keep the row awake under a still pointer. Others fade it. The launcher follows the policy of the native buttons, including YouTube layouts that keep transport controls visible for a tooltip.
- The launcher uses the native button’s size, icon size, color and styling classes for hover, press and keyboard focus.

The bubble is drawn with no background, border or shadow, so nothing can paint a square behind it.

## Adding a service

Most services play through their own `<video>` element and fill the window. Those need no code of their own: add the service's pages to `packages/shared/src/services`, an entry to `apps/extension/src/player/players.ts` (the player box, the video, the native buttons the chat button goes before, the seek controls and an ad marker), and a stand-in page as below. One shared playback adapter (`html5-player.ts`), one overlay adapter (`overlay/html5-overlay.ts`) and one content script (`streaming.content.ts`) serve every entry. References are looked up inside open shadow roots too (Disney+ draws its buttons in web components), and the chat button keeps a reference's styling classes but drops the ones that name that particular control. Netflix and YouTube keep their own adapters below because their players need more.

Shared code lives in `apps/extension/src/overlay/player-chat-button.ts`. A service's overlay adapter supplies only `controlSlot()`: a native button to match (`reference`), the element our button goes directly before (`before`), and optionally the service's generic button classes when the reference carries button-specific styles. The shared code copies the reference's wrapper and icon-holder nesting and repeats an empty spacer element if the row uses them. It returns `null` while the controls are not on the page; the button is re-inserted whenever the player redraws its row.

Then add a stand-in for the service's watch page in `tests/browser/players/` with its entry in `players/index.ts`. `player-overlay.spec.ts` runs the same checks against every entry: same glyph, same size and colour as the neighbouring native button, no backdrop pixels, the player's own hover motion, fading with the controls, staying awake while hovered, surviving a redraw, and opening the chat without key presses reaching the player. Both themes exercise entering and leaving fullscreen with a draft, clicking a native control, minimizing and reopening chat from the keyboard. The [support matrix](support-matrix.md) records each service’s field checks.

A stand-in matches the service's real class names and nesting as far as they are known. It does not prove the live site still uses them; check a new service, and Netflix after player updates, in a real browser.
