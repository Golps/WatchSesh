import { panelWidth, dockWidthFor, floatingPanel } from './geometry';
import type { OverlayAdapter } from './player-overlay';
import { youtubeAd, youtubeSample, youtubeVideo } from '../player/youtube';
import { createYouTubePageAction, YOUTUBE_REOPEN } from './youtube-page-action';
import { CHAT_BUTTON_CLASS, isChatButton, type PlayerControlSlot } from './player-chat-button';
import { FRAME_PADDING } from './frame-messages';

const ATTRIBUTE = 'data-watchsesh-youtube-docked';
const WIDTH = '--watchsesh-youtube-width';
const STYLE = 'watchsesh-youtube-layout';
// YouTube registers tooltips directly on its controls. The current layout keeps
// the transport visible for a tooltip, but has no public way to register our button.
function visibleTransport(engagement: 'hover' | 'focus-visible'): string {
  const player = `#movie_player.ytp-autohide:has(.ytp-right-controls .ytp-settings-button[data-tooltip-target-id]):has(.ytp-right-controls .${CHAT_BUTTON_CLASS}:${engagement})`;
  return `
${player} .ytp-chrome-bottom:not([aria-hidden="true"]),
${player} .ytp-chrome-bottom:not([aria-hidden="true"]) .ytp-autohide-fade-transition { opacity: 1; }
${player}:not(.ytp-grid-scrolling, .ytp-fullscreen-grid-active) .ytp-gradient-bottom:not([aria-hidden="true"]) { opacity: 1; display: block; }
`;
}

// Reserve space throughout the native page instead of covering transport controls.
export const YOUTUBE_DOCK_CSS = `
@media (hover: hover) { ${visibleTransport('hover')} }
${visibleTransport('focus-visible')}
#${YOUTUBE_REOPEN} { flex: 0 0 auto; align-self: center; display: inline-flex; align-items: center; justify-content: center; gap: 8px; margin: 0 0 0 8px; padding: 0 14px; height: 40px; box-sizing: border-box; border: 2px solid #1c1712; border-radius: 999px; background: #fff4e0; color: #1c1712; box-shadow: 3px 3px 0 #1c1712; font: 700 14px/1 Arial, sans-serif; cursor: pointer; transition: transform 120ms ease, box-shadow 120ms ease; }
#${YOUTUBE_REOPEN}:hover { transform: translate(1.5px,1.5px); box-shadow: 1.5px 1.5px 0 #1c1712; }
#${YOUTUBE_REOPEN}:active { transform: translate(3px,3px); box-shadow: 0 0 0 #1c1712; }
#${YOUTUBE_REOPEN}:focus-visible { outline: 2px solid #ffba3b; outline-offset: 4px; }
@media(prefers-reduced-motion:reduce) { #${YOUTUBE_REOPEN} { transition: none; } }
/* Preserve YouTube's own responsive action row. A hover changes only paint. */
#${YOUTUBE_REOPEN} { white-space: nowrap; }
#${YOUTUBE_REOPEN} svg { flex: none; }
html[${ATTRIBUTE}] ytd-app { width: calc(100% - var(${WIDTH})) !important; min-width: 0 !important; }
html[${ATTRIBUTE}] ytd-watch-flexy { min-width: 0 !important; }
html[${ATTRIBUTE}] #movie_player { width: 100% !important; }
html[data-watchsesh-youtube-narrow] ytd-watch-flexy #columns { flex-direction: column !important; min-width: 0 !important; max-width: 100% !important; box-sizing: border-box !important; }
html[data-watchsesh-youtube-narrow] ytd-watch-flexy #primary { box-sizing: border-box !important; width: 100% !important; max-width: 100% !important; min-width: 0 !important; padding-right: 0 !important; }
html[data-watchsesh-youtube-narrow] ytd-watch-flexy #secondary { width: 100% !important; max-width: 100% !important; min-width: 0 !important; padding: 0 !important; }
html[${ATTRIBUTE}] ytd-masthead { width: calc(100% - var(${WIDTH})) !important; }

`;

/** Center the visible button in the transport row, directly before its right controls.
 * Frame padding is transparent space, not part of the button's alignment. */
export function youtubeAnchor(
  controls: { left: number; top: number; bottom: number },
  width: number,
  height: number,
): { left: number; top: number } {
  return {
    left: controls.left - width + FRAME_PADDING - 8,
    top:
      height > controls.bottom - controls.top + FRAME_PADDING * 2
        ? controls.bottom - height + FRAME_PADDING
        : (controls.top + controls.bottom - height) / 2,
  };
}

/** YouTube can retain hidden metadata from the previous watch page. */
export function youtubeActionRow(scope: ParentNode = document): Element | null {
  for (const row of scope.querySelectorAll('ytd-watch-metadata #top-row')) {
    if (row.getClientRects().length && row.querySelector('#owner')) return row;
  }
  return null;
}

function ensureStyle(): void {
  if (document.getElementById(STYLE)) return;
  const style = document.createElement('style');
  style.id = STYLE;
  style.textContent = YOUTUBE_DOCK_CSS;
  (document.head ?? document.documentElement).append(style);
}

const MODALS =
  'ytd-popup-container [modal], ytd-popup-container [role="dialog"], ytd-popup-container tp-yt-paper-dialog, dialog[open], [aria-modal="true"]';
export function youtubeObscured(scope: ParentNode = document): boolean {
  return Array.from(scope.querySelectorAll(MODALS)).some((element) => {
    const rect = element.getBoundingClientRect();
    const style = getComputedStyle(element);
    return (
      rect.width > 0 && rect.height > 0 && style.display !== 'none' && style.visibility !== 'hidden'
    );
  });
}

const root = () => document.querySelector('#movie_player');

/** The chat button leads YouTube's right-hand player controls, sized like Settings. */
export function youtubeControlSlot(scope: ParentNode = document): PlayerControlSlot | null {
  const candidates = Array.from(scope.querySelectorAll('#movie_player .ytp-right-controls'));
  const controls = candidates.find((element) => element.getClientRects().length > 0);
  if (!controls) return null;
  const reference = ['.ytp-settings-button', '.ytp-subtitles-button', '.ytp-fullscreen-button']
    .map((selector) => controls.querySelector<HTMLElement>(selector))
    .find((element) => element && element.getBoundingClientRect().height > 0);
  const group = reference?.parentElement;
  const before = group && Array.from(group.children).find((child) => !isChatButton(child));
  // Settings carries its own badge styles; every player button shares ytp-button.
  return reference && before ? { reference, before, classes: 'ytp-button' } : null;
}
const available = () =>
  location.pathname === '/watch' && root() !== null && youtubeVideo() !== null;

export function youtubeOverlay(): OverlayAdapter {
  const pageAction = createYouTubePageAction(
    () => youtubeActionRow()?.querySelector('#owner') ?? null,
  );
  const rowIds = new WeakMap<Element, number>();
  let sequence = 0;
  return {
    // A popover escapes the player's clipping on engines that cannot move a
    // running iframe intact. Other engines keep the frame across page navigation.
    host: () =>
      'showPopover' in HTMLElement.prototype && !('moveBefore' in Element.prototype)
        ? (root() ?? document.body)
        : document.body,
    controlSlot: () => {
      ensureStyle();
      return youtubeControlSlot();
    },
    // YouTube's controls are usable before the video starts.
    controlsReady: available,
    pageAction(layout, state) {
      pageAction.render(layout, state);
      return pageAction.button;
    },
    deferDockResize: true,
    obscured: youtubeObscured,
    observeObstructions(refresh) {
      // Observe native popup changes only; never subscribe to our drag styles.
      const observer = new MutationObserver((records) => {
        if (
          records.some(
            (record) =>
              record.target instanceof Element &&
              (record.attributeName === 'aria-modal' ||
                record.target.closest('ytd-popup-container, dialog, [aria-modal="true"]') ||
                Array.from(record.addedNodes).some(
                  (node) =>
                    node instanceof Element &&
                    node.matches('ytd-popup-container, dialog, [aria-modal="true"]'),
                )),
          )
        )
          refresh();
      });
      observer.observe(document.body, {
        subtree: true,
        childList: true,
        attributes: true,
        attributeFilter: [
          'style',
          'class',
          'hidden',
          'aria-hidden',
          'aria-modal',
          'open',
          'opened',
          'modal',
        ],
      });
      return () => observer.disconnect();
    },
    dispose: () => pageAction.dispose(),
    video: youtubeVideo,
    available,
    eligible(video) {
      const sample = youtubeSample(video);
      return (
        available() &&
        !youtubeAd() &&
        !sample.live &&
        sample.media === sample.displayedMedia &&
        Number.isFinite(video.duration) &&
        video.duration > 0
      );
    },
    layoutTargets: () => {
      const row = youtubeActionRow();
      return [
        root(),
        row,
        row?.querySelector('#owner') ?? null,
        row?.querySelector('#actions') ?? null,
      ].filter((element): element is Element => element !== null);
    },
    mediaKey: () =>
      `${new URL(location.href).searchParams.get('v') ?? ''}:${youtubeVideo()?.currentSrc ?? ''}`,
    layoutKey: () => {
      const r = root()?.getBoundingClientRect();
      const c = root()?.querySelector('.ytp-right-controls')?.getBoundingClientRect();
      const row = youtubeActionRow();
      if (row && !rowIds.has(row)) rowIds.set(row, ++sequence);
      const rowRect = row?.getBoundingClientRect();
      const owner = row?.querySelector('#owner')?.getBoundingClientRect();
      // Identity/attachment matters even if a replacement has identical bounds.
      return `${youtubeObscured()}:${r?.left}:${r?.top}:${r?.width}:${r?.height}:${c?.left}:${c?.top}:${c?.height}:${row ? rowIds.get(row) : 0}:${rowRect?.top}:${rowRect?.width}:${rowRect?.height}:${owner?.height}:${pageAction.layoutKey()}`;
    },
    dockWidth: (width, preferred) =>
      document.fullscreenElement ? null : dockWidthFor(width, preferred),
    dock(width) {
      ensureStyle();
      const html = document.documentElement;
      html.toggleAttribute('data-watchsesh-youtube-narrow', innerWidth - width < 1000);
      if (html.getAttribute(ATTRIBUTE) === String(width)) return;
      html.setAttribute(ATTRIBUTE, String(width));
      html.style.setProperty(WIDTH, `${width}px`);
      window.dispatchEvent(new Event('resize'));
    },
    undock() {
      const html = document.documentElement;
      if (!html.hasAttribute(ATTRIBUTE)) return;
      html.removeAttribute(ATTRIBUTE);
      html.removeAttribute('data-watchsesh-youtube-narrow');
      html.style.removeProperty(WIDTH);
      window.dispatchEvent(new Event('resize'));
    },
    placement(layout, dock, preferred) {
      ensureStyle();
      const player = root();
      if (layout.kind === 'panel') {
        if (document.fullscreenElement)
          return floatingPanel(
            preferred,
            player?.querySelector('.ytp-chrome-bottom')?.getBoundingClientRect(),
          );
        if (dock !== null) return { top: '0', right: '0', width: `${dock}px`, height: '100vh' };
        const rect = player?.getBoundingClientRect();
        const below = rect && innerHeight - rect.bottom > 260;
        const top = below ? rect.bottom + 12 : Math.max(0, (rect?.top ?? 0) + 48);
        const bottom = below
          ? innerHeight - 12
          : Math.min(innerHeight - 12, (rect?.bottom ?? innerHeight) - 72);
        return {
          top: `${top}px`,
          right: '12px',
          width: `${panelWidth(innerWidth, preferred, false)}px`,
          height: `${Math.max(0, bottom - top)}px`,
          'border-radius': '16px',
        };
      }
      // The toast sits beside the right-hand controls, never over the page header.
      const size = {
        width: `${Math.ceil(layout.width)}px`,
        height: `${Math.ceil(layout.height)}px`,
      };
      const controls = player?.querySelector('.ytp-right-controls')?.getBoundingClientRect();
      const placed = controls && youtubeAnchor(controls, layout.width, layout.height);
      if (!placed || !controls || controls.height === 0 || placed.top + FRAME_PADDING < 0)
        return { ...size, top: '0', left: '0', opacity: '0', 'pointer-events': 'none' };
      return { ...size, left: `${placed.left}px`, top: `${placed.top}px` };
    },
  };
}
