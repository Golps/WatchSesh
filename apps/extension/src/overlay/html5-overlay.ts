import { floatingPanel, dockWidthFor } from './geometry';
import { FRAME_PADDING } from './frame-messages';
import { pageDock } from './page-dock';
import { isChatButton, type PlayerControlSlot } from './player-chat-button';
import type { OverlayAdapter } from './player-overlay';
import { playerAd, playerRoot, playerVideo, queryDeep, type PlayerSpec } from '../player/players';

/**
 * The classes the chat button takes from a native one: its styling classes,
 * without the ones that name that particular control (the ones the spec looks
 * for), so neither WatchSesh nor the player mistakes ours for it.
 */
function styleClasses(reference: Element, spec: PlayerSpec): string {
  if (spec.classes !== undefined) return spec.classes;
  const named = spec.references.join(' ');
  return Array.from(reference.classList)
    .filter((name) => !new RegExp(`\\.${name.replace(/[^\w-]/g, '\\$&')}(?![\\w-])`).test(named))
    .join(' ');
}

/** The chat button's place: directly before the first of the spec's native buttons that shows. */
export function html5ControlSlot(spec: PlayerSpec): PlayerControlSlot | null {
  const root = playerRoot(spec);
  if (!root) return null;
  for (const selector of spec.references) {
    const reference = queryDeep(
      root,
      selector,
      (button) => !isChatButton(button) && button.getClientRects().length > 0,
    );
    if (!reference) continue;
    // Players often wrap each button; the wrappers are what sit side by side in the row.
    let before: Element = reference;
    while (
      before.parentElement &&
      before.parentElement !== root &&
      before.parentElement.childElementCount === 1
    )
      before = before.parentElement;
    return { reference, before, classes: styleClasses(reference, spec) };
  }
  return null;
}

/**
 * The chat beside a player that fills the window, the same on every service
 * listed in players.ts: the button in the player's own controls, the panel
 * docked beside the player, the toast at the top.
 */
export function html5Overlay(spec: PlayerSpec): OverlayAdapter {
  const dock = pageDock(spec.player);
  return {
    host: () =>
      'showPopover' in HTMLElement.prototype && !('moveBefore' in Element.prototype)
        ? (playerRoot(spec) ?? document.body)
        : document.body,
    controlSlot: () => html5ControlSlot(spec),
    video: () => playerVideo(spec),
    available: () => playerRoot(spec) !== null,
    eligible: (video) => !playerAd(spec) && Number.isFinite(video.duration) && video.duration > 0,
    mediaKey: () => location.pathname,
    layoutKey: () => {
      if (!document.fullscreenElement) return '';
      const row = html5ControlSlot(spec)?.reference.getBoundingClientRect();
      return row ? String(row.top) + '/' + row.height : '';
    },
    layoutTargets: () => {
      const row = document.fullscreenElement && html5ControlSlot(spec)?.reference;
      return row ? [row] : [];
    },
    dockWidth: (width, preferred) =>
      document.fullscreenElement ? null : dockWidthFor(width, preferred),
    dock: dock.dock,
    undock: dock.undock,
    placement(layout, dockWidth, preferredWidth) {
      if (layout.kind === 'toast')
        return {
          top: `${24 - FRAME_PADDING}px`,
          left: '50%',
          transform: 'translateX(-50%)',
          width: `${Math.max(0, Math.ceil(layout.width))}px`,
          height: `${Math.max(0, Math.ceil(layout.height))}px`,
        };
      if (dockWidth !== null)
        return { top: '0', right: '0', width: `${dockWidth}px`, height: '100vh' };
      return floatingPanel(
        preferredWidth,
        html5ControlSlot(spec)?.reference.getBoundingClientRect(),
      );
    },
  };
}
