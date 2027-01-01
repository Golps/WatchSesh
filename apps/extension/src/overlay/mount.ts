import type { ContentScriptContext } from 'wxt/utils/content-script-context';
import { createIframeUi } from 'wxt/utils/content-script-ui/iframe';

import { seshState } from '../sesh/state';
import { sendMessage } from '../messaging';
import { EASE_IN, EASE_OUT, ENTER_MS, EXIT_MS, prefersReducedMotion } from '../utils/motion';
import {
  FRAME_PADDING,
  postPlacement,
  readLayout,
  readGesture,
  readMediaUi,
  type ChatLayout,
} from './frame-messages';
import { panelWidthItem } from '../storage/overlay';
import { panelWidth } from './geometry';
import { FRAME_BASE, toCss } from './frame-style';
import { createPlayerChatButton, type ChatButtonView } from './player-chat-button';
import type { OverlayAdapter } from './player-overlay';

/** Kept rendered, one invisible pixel inside the viewport: Safari stops
 * updating frames that are hidden or off screen, and the frame has to keep
 * running to say when it next has something to show. */
const PARKED: Record<string, string> = {
  top: '0',
  left: '0',
  width: '1px',
  height: '1px',
  opacity: '0',
  'pointer-events': 'none',
};

/**
 * Puts the sesh chat on the watch page as an extension page in a frame. Keys
 * and clicks inside a frame belong to the frame's own document, so the player's
 * shortcuts (space, f, m, arrows) and click handlers never see them, in every
 * browser. This side sizes and places the frame, docks the player beside it,
 * and keeps it visible in fullscreen. The frame renders only in the tab the
 * sesh controls. While the chat is hidden, the way back in is a chat button
 * inside the player's own controls (player-chat-button.ts), not the frame.
 */
export function mountChatOverlay(
  ctx: ContentScriptContext,
  adapter: OverlayAdapter,
): { playRefused(refused: boolean): void; reloadHint(visible: boolean): void } {
  const ui = createIframeUi(ctx, {
    page: '/chat.html',
    position: 'inline',
    anchor: () => adapter.host?.() ?? document.body,
    onBeforeMount: (wrapper, iframe) => {
      // A top-level stacking layer prevents player clipping and page content
      // painting above the chat. The empty wrapper never catches page clicks.
      wrapper.style.cssText =
        'position: fixed; inset: 0 auto auto 0; width: 0; height: 0; margin: 0; padding: 0; border: 0; overflow: visible; background: transparent; z-index: 2147483647; isolation: isolate; pointer-events: none;';
      iframe.setAttribute('aria-label', 'WatchSesh chat');
      iframe.allow = 'autoplay';
    },
  });
  ui.mount();
  const frame = ui.iframe;

  let layout: ChatLayout = { kind: 'hidden' };
  let playerPresent = adapter.available();
  let video = adapter.video();
  const playedVideos = new WeakMap<HTMLVideoElement, string>();
  if (video && video.played.length > 0) playedVideos.set(video, adapter.mediaKey());
  const hasPlayed = (): boolean =>
    video !== null && adapter.eligible(video) && playedVideos.get(video) === adapter.mediaKey();

  let gestureFrame: number | null = null;
  let docked = false;
  let controlled = false;
  let playRefused = false;
  let reloadHint = false;
  let motion: Animation | null = null;
  let preferredWidth: number | null = null;
  let geometryEdited = false;
  let pointerDrag: { x: number; width: number } | null = null;
  const chatButton = createPlayerChatButton(() => adapter.controlSlot());

  const placement = () => ({
    controlled,
    docked,
    watchPage: playerPresent,
    playRefused,
    reloadHint,
    ...(video && typeof video.volume === 'number'
      ? { movieVolume: video.muted ? 0 : video.volume }
      : {}),
  });

  let openedFromPage = false;
  // The viewer pressed on the page since the chat last had focus. The window
  // blurs whenever focus enters the chat frame.
  let pagePressed = false;
  ctx.addEventListener(document, 'pointerdown', () => (pagePressed = true), { capture: true });
  ctx.addEventListener(window, 'blur', () => (pagePressed = false));
  const open = (start: boolean, fromPage = false): void => {
    if (adapter.obscured?.()) return;
    openedFromPage = fromPage;
    frame.focus({ preventScroll: true });
    postPlacement(frame, {
      ...placement(),
      ...(start ? { revealStart: true } : { revealChat: true }),
    });
  };

  /** The chat button in the player, and any page action, for the current layout. */
  const showControls = (view: ChatButtonView | null, restoreFocus = false): void => {
    const ready = adapter.controlsReady?.() ?? hasPlayed();
    chatButton.render(view, ready, () => open(view?.kind === 'start'));
    const pageButton = adapter.pageAction?.(view ?? { kind: 'hidden' }, {
      ready,
      open: () => open(view?.kind === 'start', true),
    });
    if (!restoreFocus || !document.hasFocus()) return;
    // Entering fullscreen while the panel closes drops focus to the page body.
    // A press on the page does too, but then the viewer has moved on.
    const focused = document.activeElement;
    if (focused !== frame && (focused !== document.body || pagePressed)) return;
    // Both launchers are rebuilt on close. Prefer the opener unless the page
    // moved, hid its controls or entered fullscreen while the panel was open.
    const buttons = [chatButton.button, pageButton];
    if (openedFromPage) buttons.reverse();
    for (const button of buttons) {
      if (
        !button?.isConnected ||
        button.checkVisibility?.({ checkOpacity: true, checkVisibilityCSS: true }) === false
      )
        continue;
      const box = button.getBoundingClientRect();
      if (
        !box.width ||
        !box.height ||
        box.bottom <= 0 ||
        box.top >= innerHeight ||
        box.right <= 0 ||
        box.left >= innerWidth
      )
        continue;
      button.focus({ preventScroll: true });
      if (document.activeElement === button) break;
    }
  };

  const render = (restoreFocus = false): void => {
    // Pointer-events alone lets a hidden chat draft keep receiving keystrokes.
    // A launcher still needs to focus the frame while its open message is in flight.
    const obscured = adapter.obscured?.() ?? false;
    frame.inert = obscured || layout.kind === 'hidden';
    frame.tabIndex =
      layout.kind === 'panel' || layout.kind === 'away' || layout.kind === 'toast' ? 0 : -1;
    if (obscured) {
      adapter.undock();
      showControls(null);
      frame.style.cssText = toCss({ ...FRAME_BASE, ...PARKED });
      return;
    }
    // Off the watch page there is no player to sit beside: the way back to
    // the show floats at the bottom center, always visible.
    if (layout.kind === 'away') {
      adapter.undock();
      showControls(null);
      docked = false;
      frame.style.cssText = toCss({
        ...FRAME_BASE,
        left: '50%',
        bottom: `${24 - FRAME_PADDING}px`,
        width: `${Math.max(0, Math.ceil(layout.width))}px`,
        height: `${Math.max(0, Math.ceil(layout.height))}px`,
        transform: 'translateX(-50%)',
      });
      postPlacement(frame, placement());
      return;
    }
    // The hint sits over the middle of the video and lets every click through,
    // so clicking it starts the video the way the browser requires.
    if (layout.kind === 'hint') {
      // An autoplay hint must not remove the user's way back into chat.
      showControls({ kind: 'launcher', unread: 0 }, restoreFocus);
      const box = adapter.video()?.getBoundingClientRect();
      const centerX = box && box.width > 0 ? box.left + box.width / 2 : innerWidth / 2;
      const centerY = box && box.height > 0 ? box.top + box.height / 2 : innerHeight / 2;
      frame.style.cssText = toCss({
        ...FRAME_BASE,
        left: `${centerX}px`,
        top: `${centerY}px`,
        width: `${Math.max(0, Math.ceil(layout.width))}px`,
        height: `${Math.max(0, Math.ceil(layout.height))}px`,
        transform: 'translate(-50%, -50%)',
        'pointer-events': 'none',
      });
      postPlacement(frame, placement());
      return;
    }
    let dockWidth =
      layout.kind === 'panel' && playerPresent
        ? adapter.dockWidth(window.innerWidth, preferredWidth)
        : null;
    if (dockWidth !== null && layout.kind === 'panel' && Number.isFinite(layout.minWidth))
      dockWidth = Math.min(window.innerWidth, Math.max(dockWidth, Math.min(380, layout.minWidth!)));
    // A closing sidebar slides away over the player, which takes its full
    // width back at once instead of leaving a gap behind the sidebar.
    const pageDockWidth =
      adapter.deferDockResize && pointerDrag && dockWidth !== null ? pointerDrag.width : dockWidth;
    if (pageDockWidth === null || (layout.kind === 'panel' && layout.closing)) adapter.undock();
    else adapter.dock(pageDockWidth);
    docked = dockWidth !== null;
    showControls(
      layout.kind === 'start'
        ? { kind: 'start' }
        : layout.kind === 'launcher'
          ? {
              kind: 'launcher',
              unread: layout.unread ?? 0,
            }
          : null,
      restoreFocus,
    );
    frame.style.cssText = toCss({
      ...FRAME_BASE,
      ...(layout.kind === 'panel' || layout.kind === 'toast'
        ? adapter.placement(layout, dockWidth, preferredWidth)
        : PARKED),
    });
    postPlacement(frame, placement());
  };

  void panelWidthItem.getValue().then((width) => {
    if (ctx.isInvalid || geometryEdited) return;
    preferredWidth = typeof width === 'number' && Number.isFinite(width) ? width : null;
    render();
  });

  // The panel's shadow and frosted glass belong to the frame element, so the
  // frame itself moves when the panel opens and closes.
  const animatePanel = (previous: ChatLayout): void => {
    const wasPanel = previous.kind === 'panel' && !previous.closing;
    const isPanel = layout.kind === 'panel' && !layout.closing;
    if (layout.kind === 'panel' && wasPanel === isPanel) return;
    motion?.cancel();
    motion = null;
    if (layout.kind !== 'panel') return;
    const reduced = prefersReducedMotion();
    const away: Keyframe = reduced
      ? { opacity: 0 }
      : docked
        ? { opacity: 0, translate: '24px 0' }
        : { opacity: 0, translate: '0 8px', scale: '0.98' };
    motion = isPanel
      ? frame.animate([away, { opacity: 1, translate: '0 0', scale: '1' }], {
          duration: reduced ? 120 : ENTER_MS,
          easing: EASE_OUT,
        })
      : frame.animate([{ opacity: 1, translate: '0 0', scale: '1' }, away], {
          duration: reduced ? 100 : EXIT_MS,
          easing: EASE_IN,
          fill: 'forwards',
        });
  };

  // A first lookup can fail while Safari wakes the background. Retry it,
  // and refresh after membership changes or a frame reload. Older async
  // answers must not hide the panel after a newer lookup has succeeded.
  let identityCheck = 0;
  let identityRetry: ReturnType<typeof setTimeout> | undefined;
  const checkControlled = async (): Promise<void> => {
    const check = ++identityCheck;
    clearTimeout(identityRetry);
    try {
      const tabId = await sendMessage('page:tab-id', undefined);
      if (tabId === null) throw new Error('No tab id yet');
      const state = await seshState.getValue();
      if (check !== identityCheck || ctx.isInvalid) return;
      controlled = state.tabId === tabId;
      render();
    } catch {
      if (check !== identityCheck || ctx.isInvalid) return;
      identityRetry = setTimeout(() => void checkControlled(), 1_000);
    }
  };
  const unwatch = seshState.watch((next, previous) => {
    if (
      next.tabId !== previous?.tabId ||
      next.membership?.memberId !== previous?.membership?.memberId ||
      next.link !== previous?.link
    )
      void checkControlled();
  });
  ctx.addEventListener(frame, 'load', () => void checkControlled());
  // Size even the initial hidden frame before waiting for its first message.
  render();
  void checkControlled();

  ctx.addEventListener(window, 'message', (event) => {
    const volume = readMediaUi(event as MessageEvent, frame);
    if (volume !== null) {
      const current = adapter.video();
      if (current) {
        current.volume = volume;
        current.muted = volume === 0;
        postPlacement(frame, placement());
      }
      return;
    }
    const gesture = readGesture(event, frame);
    if (gesture) {
      if (layout.kind !== 'panel' || layout.closing) return;
      const vw = window.innerWidth;
      const frameRect = frame.getBoundingClientRect();
      if (gesture.start) {
        pointerDrag = { x: frameRect.left + gesture.dx, width: frameRect.width };
        return;
      }
      geometryEdited = true;
      const deltaX =
        gesture.pointer && pointerDrag ? frameRect.left + gesture.dx - pointerDrag.x : gesture.dx;
      preferredWidth = panelWidth(
        vw,
        (gesture.pointer && pointerDrag
          ? pointerDrag.width
          : panelWidth(vw, preferredWidth, docked)) - deltaX,
        docked,
      );
      if (gesture.done) {
        void panelWidthItem.setValue(preferredWidth);
        pointerDrag = null;
      }
      // Pointer events can arrive much faster than the display refreshes.
      // Resize the player and the iframe together only once per animation frame.
      if (gesture.done) {
        if (gestureFrame !== null) cancelAnimationFrame(gestureFrame);
        gestureFrame = null;
        render();
      } else {
        gestureFrame ??= requestAnimationFrame(() => {
          gestureFrame = null;
          if (adapter.deferDockResize && docked) {
            const width = adapter.dockWidth(window.innerWidth, preferredWidth);
            if (width !== null) frame.style.setProperty('width', `${width}px`, 'important');
          } else render();
        });
      }
      return;
    }
    const next = readLayout(event, frame);
    if (!next) return;
    const previous = layout;
    layout = next;
    const closed =
      previous.kind === 'panel' &&
      (next.kind === 'launcher' || next.kind === 'start' || next.kind === 'hint');
    render(closed && next.restoreFocus === true);
    if (closed && document.activeElement === frame) frame.blur();
    animatePanel(previous);
  });
  ctx.addEventListener(window, 'resize', (event) => {
    // Docking dispatches its own resize so the player re-measures; skip those.
    if (event.isTrusted) render();
  });

  // the player swaps pages without reloading; look for the player after DOM changes.
  let pending: number | null = null;
  let previousKey = adapter.mediaKey();
  let previousHost = adapter.host?.() ?? null;
  const geometryKey = (): string => `${adapter.layoutKey()}|${chatButton.layoutKey()}`;
  let previousGeometry = geometryKey();
  let previousEligibility = video !== null && adapter.eligible(video);
  const refresh = (): void => {
    pending ??= requestAnimationFrame(() => {
      pending = null;
      syncGeometryTargets();
      const nextVideo = adapter.video();
      const nextPlayerPresent = adapter.available();
      const key = adapter.mediaKey();
      const geometry = geometryKey();
      const eligible = nextVideo !== null && adapter.eligible(nextVideo);
      if (
        ui.wrapper.isConnected &&
        (!adapter.host || previousHost === adapter.host()) &&
        nextPlayerPresent === playerPresent &&
        nextVideo === video &&
        previousKey === key &&
        previousGeometry === geometry &&
        previousEligibility === eligible
      )
        return;
      previousKey = key;
      previousGeometry = geometry;
      previousEligibility = eligible;
      video = nextVideo;
      playerPresent = nextPlayerPresent;
      if (!ui.wrapper.isConnected || (adapter.host && previousHost !== adapter.host())) {
        previousHost = adapter.host?.() ?? null;
        follow();
      } else render();
    });
  };
  // Native rows can reflow without a window resize (channel names, fonts,
  // action availability). Observe their actual boxes rather than polling.
  const observed = new Set<Element>();
  const boxObserver = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(refresh);
  function syncGeometryTargets(): void {
    if (!boxObserver) return;
    const targets = new Set(adapter.layoutTargets?.() ?? []);
    for (const element of observed)
      if (!targets.has(element)) {
        boxObserver.unobserve(element);
        observed.delete(element);
      }
    for (const element of targets)
      if (!observed.has(element)) {
        boxObserver.observe(element);
        observed.add(element);
      }
  }
  syncGeometryTargets();
  const stopObstructions = adapter.observeObstructions?.(refresh);
  ctx.onInvalidated(() => stopObstructions?.());
  const observer = new MutationObserver(refresh);
  observer.observe(document.body, {
    childList: true,
    subtree: true,
    attributes: true,
    attributeFilter: ['class', 'video-id', 'theater'],
  });
  for (const event of ['wxt:locationchange', 'popstate', 'yt-navigate-start', 'yt-navigate-finish'])
    ctx.addEventListener(window, event, refresh);
  ctx.addEventListener(window, 'scroll', refresh, { passive: true });
  ctx.addEventListener(document, 'volumechange', () => postPlacement(frame, placement()), {
    capture: true,
  });

  // Capture the real playback event, not a click on the poster or Play button.
  // Keep controls available after pausing, and reset for a new video element.
  ctx.addEventListener(
    document,
    'playing',
    (event) => {
      video = adapter.video();
      if (event.target !== video || !video) return;
      if (adapter.eligible(video)) playedVideos.set(video, adapter.mediaKey());
      render();
    },
    { capture: true },
  );
  ctx.addEventListener(
    document,
    'emptied',
    (event) => {
      if (event.target !== video || !video) return;
      playedVideos.delete(video);
      render();
    },
    { capture: true },
  );

  // the player requests fullscreen on the whole document, but if a fullscreen
  // element is ever a player element, anything outside it is hidden. Follow
  // the fullscreen element so the chat stays visible either way.
  const follow = (): void => {
    render();
    const full = document.fullscreenElement;
    const preferred = adapter.host?.() ?? document.body;
    const wrapper = ui.wrapper;
    // Browsers make siblings of a fullscreen element inert, even if a popover
    // paints above it. The frame must be a descendant to receive pointer/keys.
    const host =
      full && full !== document.documentElement && full !== document.body ? full : preferred;
    if (wrapper.parentElement !== host && !(full && full.contains?.(wrapper))) {
      if ('moveBefore' in Element.prototype && wrapper.isConnected) host.moveBefore(wrapper, null);
      else host.append(wrapper);
    }
    if (typeof wrapper.showPopover !== 'function') return;
    if (wrapper.parentElement !== document.body) {
      // Escape overflow and transforms on the narrowed player, keeping the same
      // iframe document. Promote it again after the player enters fullscreen.
      wrapper.popover = 'manual';
      if (wrapper.matches(':popover-open')) wrapper.hidePopover();
      wrapper.showPopover();
    } else if (wrapper.hasAttribute('popover')) {
      wrapper.hidePopover();
      wrapper.removeAttribute('popover');
    }
  };
  ctx.addEventListener(document, 'fullscreenchange', follow);
  if (
    document.fullscreenElement ||
    (adapter.host?.() && ui.wrapper.parentElement !== document.body)
  )
    follow();

  ctx.onInvalidated(() => {
    unwatch();
    identityCheck++;
    clearTimeout(identityRetry);
    observer.disconnect();
    boxObserver?.disconnect();
    if (pending !== null) cancelAnimationFrame(pending);
    if (gestureFrame !== null) cancelAnimationFrame(gestureFrame);
    motion?.cancel();
    adapter.undock();
    chatButton.dispose();
    adapter.dispose?.();
  });

  return {
    reloadHint: (visible) => {
      if (visible === reloadHint) return;
      reloadHint = visible;
      postPlacement(frame, placement());
    },
    playRefused: (refused) => {
      if (refused === playRefused) return;
      playRefused = refused;
      postPlacement(frame, placement());
    },
  };
}
