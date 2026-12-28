import type { ServiceId } from '@watchsesh/shared';

/**
 * What WatchSesh knows about a subscription service's watch page, as plain
 * selectors. One shared playback adapter (html5-player.ts) and one shared
 * overlay adapter (html5-overlay.ts) read these, so adding a service means
 * adding an entry here, its page in packages/shared/src/services and a
 * stand-in page in tests/browser/players.
 *
 * Selectors follow the services' own class names, test ids and element names
 * as far as they are known; the services change them without notice. Every
 * list is tried in order when choosing between visible matches.
 */
export type PlayerSpec = {
  readonly id: Html5ServiceId;
  /** The box the whole player lives in: it docks beside the chat and scopes everything else. */
  readonly player: string;
  /** The film or episode's own video inside the player, most specific first. Ads and previews use others. */
  readonly video: readonly string[];
  /** Native buttons in the player's control row; the chat button goes before the first one found. */
  readonly references: readonly string[];
  /** The service's generic button classes, when a reference carries button-specific ones. */
  readonly classes?: string;
  /** Timeline and skip buttons: using them is the viewer seeking. */
  readonly seekControls: string;
  /** Keys the player seeks with. */
  readonly seekKeys: RegExp;
  /** Shown only while an ad plays. */
  readonly ad?: string;
};

export type Html5ServiceId = Exclude<ServiceId, 'netflix' | 'youtube'>;

const ARROWS = /^(ArrowLeft|ArrowRight)$/;

export const PLAYERS: Readonly<Record<Html5ServiceId, PlayerSpec>> = {
  disneyplus: {
    id: 'disneyplus',
    player: 'disney-web-player, .btm-media-player',
    video: ['video#hivePlayer', 'video.btm-media-client-element', 'video'],
    references: [
      'audio-subtitles-button',
      'toggle-fullscreen-button',
      '.controls__right .audio-subtitles-control',
      '.controls__right .fullscreen-icon',
    ],
    seekControls:
      'progress-bar, .progress-bar, .slider-container, quick-rewind, quick-fast-forward, .rwd-10sec-icon, .ff-10sec-icon',
    seekKeys: ARROWS,
    ad: '.ad-badge-overlay, [data-testid="ad-badge"], .overlay_ad-badge',
  },
  hbomax: {
    id: 'hbomax',
    player: '[data-testid="playerContainer"], #layer-root-player-screen',
    video: ['video'],
    references: [
      'button[data-testid="player-ux-track-selector-button"]',
      'button[data-testid="player-ux-fullscreen-button"]',
    ],
    seekControls:
      '[data-testid="player-ux-scrubber"], [data-testid="player-ux-skip-back-button"], [data-testid="player-ux-skip-forward-button"]',
    seekKeys: ARROWS,
    ad: '[data-testid="player-ux-ad-badge"], [data-testid="ad-countdown"]',
  },
  hulu: {
    id: 'hulu',
    player: '#web-player-app, .Player',
    // The ad player is a second <video>; the content player keeps the episode's clock.
    video: [
      'video#content-video-player',
      'video.content-video-player',
      'video:not(#ad-video-player)',
    ],
    references: [
      'button[data-testid="settings-button"], .SettingsButton',
      'button[data-testid="fullscreen-button"], .FullscreenButton',
    ],
    seekControls:
      '.Timeline, [data-testid="timeline"], [data-testid="rewind-button"], [data-testid="fast-forward-button"]',
    seekKeys: ARROWS,
    ad: '.AdUnitView, [data-testid="ad-countdown"], video#ad-video-player:not([hidden])',
  },
  primevideo: {
    id: 'primevideo',
    player: '#dv-web-player',
    video: ['.rendererContainer video', '.webPlayerSDKContainer video'],
    // Prime keeps its buttons top right: subtitles, settings, fullscreen, close.
    references: [
      'button.atvwebplayersdk-subtitleaudiomenu-button',
      'button.atvwebplayersdk-fullscreen-button',
      'button.atvwebplayersdk-playerclose-button',
    ],
    seekControls:
      '.atvwebplayersdk-seekbar-container, .atvwebplayersdk-fastseekback-button, .atvwebplayersdk-fastseekforward-button',
    seekKeys: ARROWS,
    ad: '.atvwebplayersdk-ad-timer, .atvwebplayersdk-adtimeindicator-text',
  },
  paramountplus: {
    id: 'paramountplus',
    player: '#main-container .video__player-area, .video-player-container',
    video: ['video'],
    references: [
      'button.btn-captions, .controls-cc-btn',
      'button.btn-fullscreen, .controls-fullscreen-btn',
    ],
    seekControls: '.progress-bar, .controls-progress-bar, .btn-rewind, .btn-forward',
    seekKeys: ARROWS,
    ad: '.ad-countdown, .ad-indicator',
  },
  peacock: {
    id: 'peacock',
    player: '.playback-container, #playback-container',
    video: ['video'],
    references: [
      'button.playback-captions-and-audio, button[aria-label*="Subtitles"]',
      'button.playback-fullscreen, button[aria-label*="Full screen"]',
    ],
    seekControls: '.playback-progress-bar, .playback-seek-back, .playback-seek-forward',
    seekKeys: ARROWS,
    ad: '.ad-countdown, .playback-ad-indicator',
  },
};

/** The first element matching `selector` under `root`, looking inside open shadow roots too. */
export function queryDeep<T extends Element = HTMLElement>(
  root: ParentNode,
  selector: string,
  accept?: (element: T) => boolean,
): T | null {
  const found = accept
    ? Array.from(root.querySelectorAll<T>(selector)).find(accept)
    : root.querySelector<T>(selector);
  if (found) return found;
  for (const host of root.querySelectorAll('*')) {
    if (!host.shadowRoot) continue;
    const inner = queryDeep<T>(host.shadowRoot, selector, accept);
    if (inner) return inner;
  }
  return null;
}

const shown = (element: Element | null): boolean => !!element?.getClientRects().length;

function painted(element: Element): boolean {
  if (element.checkVisibility)
    return element.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true });
  const style = getComputedStyle(element);
  return style.visibility === 'visible' && style.opacity !== '0';
}

export function playerRoot(spec: PlayerSpec): HTMLElement | null {
  const roots = document.querySelectorAll<HTMLElement>(spec.player);
  // A retired player may remain laid out during a transition. Prefer the
  // visible one while both roots are present.
  let laidOut: HTMLElement | null = null;
  for (const element of roots) {
    if (!shown(element)) continue;
    if (roots.length === 1 || painted(element)) return element;
    laidOut ??= element;
  }
  return laidOut;
}

const area = (video: HTMLVideoElement): number => {
  const rect = video.getBoundingClientRect();
  return rect.width * rect.height;
};

/** Prefer visible video, then the most specific selector and the largest video. */
export function playerVideo(spec: PlayerSpec): HTMLVideoElement | null {
  const root = playerRoot(spec);
  if (!root) return null;
  const matches = root.querySelectorAll<HTMLVideoElement>(spec.video.join(', '));
  if (matches.length < 2) return matches[0] ?? null;
  const candidates = Array.from(matches);
  const laidOut = candidates.filter(shown);
  const visible = laidOut.filter(painted);
  const choices = visible.length ? visible : candidates;
  for (const selector of spec.video) {
    const found = choices.filter((video) => video.matches(selector));
    if (!found.length) continue;
    // If the player hides all its decoders under an ad, keep selector priority.
    const displayed = found.filter((video) => laidOut.includes(video));
    const videos = displayed.length ? displayed : found;
    return videos.reduce((best, video) => (area(video) > area(best) ? video : best));
  }
  return null;
}

export function playerAd(spec: PlayerSpec): boolean {
  const root = playerRoot(spec);
  if (!spec.ad || !root) return false;
  // A dormant countdown may remain earlier in the DOM during the next break.
  // Test every matching marker, including those inside open shadow roots.
  return !!queryDeep(root, spec.ad, (element) => shown(element) && painted(element));
}
