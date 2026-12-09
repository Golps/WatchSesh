import { floatingPanel } from './geometry';
import { dockPlayer, dockWidthFor, hasNetflixPlayer, undockPlayer } from './netflix-layout';
import { FRAME_PADDING } from './frame-messages';
import { isChatButton, type PlayerControlSlot } from './player-chat-button';
import type { OverlayAdapter } from './player-overlay';

const BOTTOM_CONTROLS = '.watch-video--bottom-controls-container';
/**
 * Netflix's right-hand controls, left to right. The chat button leads the
 * group, so it goes before the first of these the title has: films have no
 * next-episode or episodes button.
 */
const RIGHT_CONTROLS = [
  'control-next',
  'control-episodes',
  'control-audio-subtitle',
  'control-speed',
  'control-fullscreen-enter',
  'control-fullscreen-exit',
];

/** The chat button's place in Netflix's bottom control row, while that row is on the page. */
export function netflixControlSlot(scope: ParentNode = document): PlayerControlSlot | null {
  const bar = scope.querySelector(BOTTOM_CONTROLS);
  if (!bar) return null;
  for (const id of RIGHT_CONTROLS) {
    const reference = bar.querySelector<HTMLElement>(`button[data-uia="${id}"]`);
    if (!reference || isChatButton(reference) || !reference.getClientRects().length) continue;
    // Netflix wraps each button; the wrappers are what sit side by side in the row.
    let before: Element = reference;
    while (
      before.parentElement &&
      before.parentElement !== bar &&
      before.parentElement.childElementCount === 1
    )
      before = before.parentElement;
    return { reference, before };
  }
  return null;
}

export function netflixOverlay(): OverlayAdapter {
  return {
    // Start inside the fullscreen player so even nested call frames keep their
    // original document, microphone and keyboard focus through the transition.
    host: () =>
      'showPopover' in HTMLElement.prototype
        ? (document.querySelector('.watch-video') ?? document.body)
        : document.body,
    controlSlot: () => netflixControlSlot(),
    video: () => document.querySelector<HTMLVideoElement>('.watch-video video'),
    available: hasNetflixPlayer,
    eligible: () => true,
    mediaKey: () => location.pathname,
    layoutKey: () => {
      if (!document.fullscreenElement) return '';
      const box = document.querySelector(BOTTOM_CONTROLS)?.getBoundingClientRect();
      return box ? `${Math.round(box.top)}:${Math.round(box.height)}` : '';
    },
    layoutTargets: () => Array.from(document.querySelectorAll(BOTTOM_CONTROLS)),
    dockWidth: (width, preferred) => {
      // A fullscreen player owns the viewport. Float between its controls.
      return document.fullscreenElement ? null : dockWidthFor(width, preferred);
    },
    dock: dockPlayer,
    undock: undockPlayer,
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
        document.querySelector(BOTTOM_CONTROLS)?.getBoundingClientRect(),
      );
    },
  };
}
