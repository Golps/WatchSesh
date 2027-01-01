import { SERVICES, type ServiceId } from '@watchsesh/shared';
import type { ContentScriptContext } from 'wxt/utils/content-script-context';
import { onMessage, sendMessage, type Follow, type PlayerState } from '../messaging';
import { browser } from 'wxt/browser';
import { showTitle } from '../utils/media-title';
import { PlayerSync, type PlayerControls } from './player-sync';
import { loadingShow, watchWaits } from './waits';
import { isPauseGesture, isSeekGesture, isSeekInput } from './seek-gesture';

/** What one streaming site's watch page needs to provide. */
export type PlayerService = {
  readonly id: ServiceId;
  video(): HTMLVideoElement | null;
  /** The last lookup found competing, explicitly identified content decoders. */
  readonly maySwitchVideo?: boolean;
  controls(video: () => HTMLVideoElement | null): PlayerControls;
  /** Showing an ad instead of the media. */
  ad?(): boolean;
  /** The site has replaced the player with its own screen, e.g. an error. */
  stopped?(): boolean;
  /** Authoritative content identity/readiness, including navigation and ad guards. */
  ready?(video: HTMLVideoElement): boolean;
  navigate?(mediaId: string): Promise<boolean>;
  /** Extra watchers the site needs; `following` says whether this tab plays a sesh. */
  install?(ctx: ContentScriptContext, following: () => boolean): void;
};

const EVENTS = [
  'play',
  'pause',
  'seeking',
  'seeked',
  'loadstart',
  'emptied',
  'loadedmetadata',
  'durationchange',
  'ratechange',
];
const TICK_EVERY = 250;
// Safari suspends an idle extension background even with its room socket open,
// and the room then counts the viewer as gone. A message from the sesh's tab
// this often keeps the background running, or brings it straight back.
const ALIVE_EVERY = 10_000;
const SESH_TAB_PORT = 'sesh-tab';
const HAVE_METADATA = 1;

const hidden = (): boolean => document.visibilityState === 'hidden';

/**
 * Runs on a streaming site's pages: finds the player, knows which media it
 * really has loaded, and keeps it in sync while this tab is the sesh's.
 * `playRefused` hears when the browser won't let the player start until the
 * viewer clicks the page, and when that has passed.
 */
export function runWatchPage(
  ctx: ContentScriptContext,
  service: PlayerService,
  playRefused: (refused: boolean) => void = () => undefined,
): void {
  const site = SERVICES[service.id];
  let video: HTMLVideoElement | null = null;
  // The URL changes before the player loads the new media, so a media id
  // counts only once the player has loaded something since it changed.
  let loadedFor: string | null = null;
  let follow: Follow | null = null;
  let stopWaits: (() => void) | undefined;
  let arrivedAt: string | null = null;
  let retry: { mediaId: string; replaySeq: number; replayControlSeq: number } | null = null;
  // The media this page's player has already played in the sesh. Until then it
  // is still arriving (joining, reloading, a new episode) and catches up by
  // itself; only a player that was in the sesh can hold everyone by buffering.
  let syncedFor: string | null = null;
  let lastClock: number | null = null;
  // A viewer coming out of an ad can still be waiting for their first frame.
  let adFor: string | null = null;

  const pageMedia = (): string | null => site.mediaIn(new URL(location.href));

  /** The video, when it is showing the page's media and can be trusted. */
  function ready(): HTMLVideoElement | null {
    const media = pageMedia();
    if (!video?.isConnected || media === null || service.stopped?.()) return null;
    // A service with its own identity gate must not also wait indefinitely for
    // a generic metadata event it may have missed. Netflix retains that gate.
    if (service.ready ? !service.ready(video) : loadedFor !== media || service.ad?.()) return null;
    return video.readyState >= HAVE_METADATA && Number.isFinite(video.currentTime) ? video : null;
  }

  function read(): PlayerState | null {
    const current = ready();
    const mediaId = pageMedia();
    if (!current || mediaId === null) return null;
    return {
      service: service.id,
      mediaId,
      title: showTitle(document.title, '', service.id),
      pos: Math.round(current.currentTime * 1000) / 1000,
      playing: !current.paused,
    };
  }

  const sync = new PlayerSync(
    // Sync only drives the player while it shows what the room is playing.
    () => (follow && pageMedia() === follow.line.mediaId ? ready() : null),
    service.controls(() => video),
    {
      intent: (intent) => {
        // CSS can switch between mounted players without a child mutation.
        const reporting = video;
        bind();
        if (video !== reporting) return;
        const state = read();
        if (state && state.mediaId === follow?.line.mediaId)
          void sendMessage('player:intent', {
            ...intent,
            source: follow.source,
            mediaId: state.mediaId,
            title: state.title,
          }).catch(() => undefined);
      },
      ready: (seq) => void sendMessage('player:ready', seq).catch(() => undefined),
    },
    hidden,
  );

  const manualSeek = (event: Event): void => {
    if (!follow || !(event.target instanceof Element)) return;
    if (!(event instanceof KeyboardEvent || event instanceof MouseEvent) || !isSeekInput(event))
      return;
    if (
      isSeekGesture(
        service.id,
        event.target,
        event instanceof KeyboardEvent ? event.key : undefined,
      )
    )
      sync.userSeeking();
  };
  ctx.addEventListener(document, 'pointerdown', manualSeek, { capture: true });
  ctx.addEventListener(document, 'keydown', manualSeek, { capture: true });

  // Capture the activated button before the provider changes its action.
  // A replacement video can already be in the DOM before bind() runs.
  const manualPause = (event: Event): void => {
    if (!follow || !video || !(event.target instanceof Element)) return;
    if (!(event instanceof KeyboardEvent || event instanceof MouseEvent)) return;
    if (!isPauseGesture(service.id, event.target, video, event)) return;
    if (!hidden() && service.video() === video) sync.userPause();
  };
  ctx.addEventListener(document, 'click', manualPause, { capture: true });
  ctx.addEventListener(document, 'keydown', manualPause, { capture: true });

  /** Notes when the player has really played the room's media: its clock moved between two ticks. */
  function notePlayed(): void {
    const current = follow && pageMedia() === follow.line.mediaId ? ready() : null;
    if (!follow || !current || current.paused || current.seeking || sync.seeking) {
      lastClock = null;
      return;
    }
    if (lastClock !== null && current.currentTime > lastClock) syncedFor = follow.line.mediaId;
    lastClock = current.currentTime;
  }

  /** Tells the background once when the player is ready on media the room isn't playing. */
  function checkArrival(): void {
    // A custom readiness gate (YouTube) tracks ad and navigation history on
    // each sample. Other players can skip probing the DOM for an ad when
    // there's no new title to report. Sync and wait detection run separately.
    if (!service.ready) {
      if (!follow) return;
      const media = pageMedia();
      if (!media || media === follow.line.mediaId || media === arrivedAt) return;
    }
    const state = read();
    if (!follow || !state || state.mediaId === follow.line.mediaId || arrivedAt === state.mediaId)
      return;
    arrivedAt = state.mediaId;
    const replay = retry?.mediaId === state.mediaId ? retry : null;
    retry = null;
    void sendMessage('player:arrived', { ...state, source: follow.source, ...replay }).catch(
      () => undefined,
    );
  }

  function onPlayerEvent(event: Event): void {
    // A provider can insert a replacement before removing the old video.
    // Its queued pause must not become a room command before the next frame.
    if (frame !== null || !video?.isConnected) bind();
    if (!video?.isConnected || event.currentTarget !== video) return;
    switch (event.type) {
      case 'loadstart':
      case 'emptied':
        loadedFor = null;
        return;
      case 'loadedmetadata':
      case 'durationchange':
        if (follow && event.type === 'loadedmetadata') sync.decoderChanged();
        loadedFor = pageMedia();
        checkArrival();
        sync.tick();
        return;
      case 'ratechange':
        sync.rateChanged();
        return;
      default:
        sync.noticed(event.type as 'play' | 'pause' | 'seeking' | 'seeked');
    }
  }

  function bind(recheck = false): void {
    const found = service.video();
    // A fallback player can appear between checks. Leave it to normal binding.
    if (recheck && !service.maySwitchVideo) return;
    if (found === video) return;
    if (follow) sync.decoderChanged();
    for (const type of EVENTS) video?.removeEventListener(type, onPlayerEvent);
    video = found;
    loadedFor = found && found.readyState >= HAVE_METADATA ? pageMedia() : null;
    for (const type of EVENTS) video?.addEventListener(type, onPlayerEvent);
    checkArrival();
  }

  // Players get replaced as people move between titles; the page is watched
  // only to notice that, never to report.
  let frame: number | null = null;
  const observer = new MutationObserver(() => {
    frame ??= ctx.requestAnimationFrame(() => {
      frame = null;
      bind();
    });
  });
  observer.observe(document.documentElement, { childList: true, subtree: true });
  const moved = (): void => {
    // Browsing can leave the same movie loaded in a miniplayer. A new
    // title, a new element or a load event still invalidates that identity.
    const media = pageMedia();
    if (media !== null && media !== loadedFor) loadedFor = null;
    arrivedAt = null;
    retry = null;
    bind();
    void sendMessage('page:loaded', undefined).catch(() => undefined);
  };
  ctx.addEventListener(window, 'wxt:locationchange', moved);
  ctx.addEventListener(window, 'popstate', moved);
  let refused = false;
  let videoTicks = 0;
  ctx.setInterval(() => {
    // A CSS-only handoff need not mutate children or pause the retired video.
    // Recheck at most once a second, only while there are competing decoders.
    if (follow && service.maySwitchVideo && ++videoTicks >= 1_000 / TICK_EVERY) {
      videoTicks = 0;
      if (pageMedia() === follow.line.mediaId && !service.ad?.()) bind(true);
    }
    sync.tick();
    checkArrival();
    notePlayed();
    const now = sync.playRefused && !hidden();
    if (now !== refused) playRefused((refused = now));
  }, TICK_EVERY);

  // A port held open keeps the background from idling between those messages,
  // which matters once the browser slows this tab's timers.
  let port: ReturnType<typeof browser.runtime.connect> | null = null;
  const holdPort = (): void => {
    if (port || !follow) return;
    try {
      const opened = browser.runtime.connect({ name: SESH_TAB_PORT });
      opened.onDisconnect.addListener(() => {
        if (port === opened) port = null;
      });
      port = opened;
    } catch {
      // The extension was reloaded under this page; the next page load reconnects.
    }
  };
  const dropPort = (): void => {
    port?.disconnect();
    port = null;
  };
  let pulse = 0;
  ctx.setInterval(() => {
    if (!follow) return;
    pulse++;
    holdPort();
    void sendMessage('page:alive', undefined).catch(() => undefined);
  }, ALIVE_EVERY);

  ctx.onInvalidated(
    onMessage('sync:follow', ({ data }) => {
      // The same tab can now be showing a different streaming service.
      if (data.service !== undefined && data.service !== service.id) return;
      // A native title change can leave the ad marker continuously visible.
      const media = data.line.mediaId;
      if (adFor !== null && media !== adFor && pageMedia() === media && service.ad?.()) {
        adFor = media;
      }
      bind();
      // A newer episode may already be open, even if an ad or slow
      // decoder delayed its first readable frame until after admission.
      if (data.resumeControlSeq !== undefined && data.alone && data.mayControl) {
        const current = pageMedia();
        if (current && current !== media) {
          retry = {
            mediaId: current,
            replaySeq: data.line.seq,
            replayControlSeq: data.resumeControlSeq,
          };
          arrivedAt = null;
        }
      }
      follow = data;
      // A preloaded replacement can run before it owns the tab. Its first
      // reading must reach the room, even if it only clears the old ad.
      stopWaits ??= startWaits();
      holdPort();
      sync.follow(data);
      checkArrival();
    }),
  );
  ctx.onInvalidated(
    onMessage('sync:stop', () => {
      follow = null;
      stopWaits?.();
      stopWaits = undefined;
      arrivedAt = null;
      retry = null;
      syncedFor = null;
      adFor = null;
      dropPort();
      sync.stop();
    }),
  );
  ctx.onInvalidated(
    onMessage('sync:navigate', async ({ data }) => {
      if (data.service !== service.id || !site.validMedia(data.mediaId) || !service.navigate)
        return false;
      return service.navigate(data.mediaId);
    }),
  );
  ctx.onInvalidated(
    onMessage('sync:read', () => {
      bind();
      return read();
    }),
  );
  const waitingOnRoomMedia = (): boolean => {
    if (!follow || (syncedFor === null && adFor === null)) return false;
    const media = pageMedia();
    return (
      media !== null && media === follow.line.mediaId && (media === syncedFor || media === adFor)
    );
  };
  const startWaits = (): (() => void) =>
    watchWaits({
      video: (adEnded) => {
        if (!waitingOnRoomMedia()) return null;
        // A retired decoder can still have buffered data. Sample the visible
        // player before releasing the ad hold, even between visibility polls.
        if (adEnded && service.maySwitchVideo) bind(true);
        return ready();
      },
      hidden,
      ad: () => follow !== null && pageMedia() !== null && (service.ad?.() ?? false),
      media: pageMedia,
      pulse: () => pulse,
      seeking: () => sync.seeking,
      loading: () =>
        waitingOnRoomMedia() &&
        loadingShow({
          following: follow !== null,
          watchPage: pageMedia() !== null,
          video: !!video?.isConnected,
          stopped: service.stopped?.() ?? false,
          ready: ready() !== null,
          afterAd: follow?.line.mediaId === adFor,
        }),
      report: (wait) => {
        const mediaId = pageMedia();
        if (wait === 'ad') adFor = mediaId;
        if (wait === null) adFor = null;
        return sendMessage('player:wait', { service: service.id, mediaId, wait });
      },
    });
  service.install?.(ctx, () => follow !== null);

  ctx.onInvalidated(() => {
    stopWaits?.();
    dropPort();
    observer.disconnect();
    sync.stop();
    for (const type of EVENTS) video?.removeEventListener(type, onPlayerEvent);
  });
  bind();
  // Register first: the background may answer immediately, before Netflix loads.
  void sendMessage('page:loaded', undefined).catch(() => undefined);
}
