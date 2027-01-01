import type { Wait } from '@watchsesh/shared';
import type { WaitReply } from '../messaging';

const HAVE_FUTURE_DATA = 3;
const CHECK_EVERY = 250;
const REPORT_RETRY_AFTER = 1_000;
// A playing video whose clock hasn't moved for this long is stalled. Watching
// the clock rather than `readyState` keeps players that report a low
// readyState while playing fine (Safari on Netflix) from holding the room.
export const STALL_AFTER = 1_000;
// Stalled this long, it holds the room. Shorter hiccups pass by themselves
// and are not worth pausing everyone for.
export const HOLD_AFTER = 2_500;
export const MOVED_SEC = 0.05;
/** One player may hold the room for buffering this often; ads are not counted. */
export const HOLD_LIMIT = { count: 3, windowMs: 5 * 60_000 } as const;

type VideoSample = Pick<HTMLVideoElement, 'paused' | 'ended' | 'currentTime' | 'readyState'> &
  Partial<Pick<HTMLVideoElement, 'buffered'>>;

export function hasBufferedContent(video: VideoSample): boolean {
  try {
    for (let i = 0; i < (video.buffered?.length ?? 0); i++)
      if (
        video.buffered!.start(i) <= video.currentTime &&
        video.buffered!.end(i) > video.currentTime + 0.1
      )
        return true;
  } catch {
    /* The service may replace its buffer while it is sampled. */
  }
  return false;
}

export type WaitWatch = {
  readonly wait: Wait | null;
  readonly lastTime: number | null;
  readonly stalledSince: number | null;
};

export const notWaiting: WaitWatch = { wait: null, lastTime: null, stalledSince: null };

/**
 * One check of whether this player is keeping up: stalled while it should be
 * playing, or showing an ad. The room decides how long it waits; this only
 * says what the player is doing.
 */
export function checkWait(
  state: WaitWatch,
  video: VideoSample | null,
  ad: boolean,
  now: number,
  loading = false,
  /** Sync's own seek is landing: a still clock is the seek, not a stall. */
  seeking = false,
): WaitWatch {
  const running = video !== null && !video.paused && !video.ended;
  const moved =
    running && state.lastTime !== null && Math.abs(video.currentTime - state.lastTime) >= MOVED_SEC;
  const stalledSince = running && !moved && !seeking ? (state.stalledSince ?? now) : null;

  let wait: Wait | null = null;
  if (ad) wait = 'ad';
  else if (loading) wait = 'buffering';
  else if (video && !video.ended && (state.wait === 'buffering' || state.wait === 'ad')) {
    // Autoplay after an ad can flip paused before the decoder has more data.
    // Once running, an ordinary stall needs a moving clock to recover.
    const recovered =
      moved ||
      ((video.paused || state.wait === 'ad') &&
        (video.readyState >= HAVE_FUTURE_DATA || hasBufferedContent(video)));
    wait = recovered ? null : 'buffering';
  } else if (stalledSince !== null && now - stalledSince >= HOLD_AFTER) wait = 'buffering';

  return { wait, lastTime: video?.currentTime ?? null, stalledSince };
}

/**
 * Whether a followed player is still loading the show. Only a watch page can
 * be loading it: on a service's home or search pages the player that's left
 * (a trailer, YouTube's miniplayer) has nothing to do with the sesh, and
 * browsing there must never hold the room. Nor can a player the service has
 * replaced with its own screen (Netflix's "too many screens" or an error): a
 * stop is told in chat, never waited for.
 */
export function loadingShow(player: {
  following: boolean;
  watchPage: boolean;
  video: boolean;
  stopped: boolean;
  ready: boolean;
  /** Hulu can remove the video during an ad and restore it later. */
  afterAd?: boolean;
}): boolean {
  return (
    player.following &&
    player.watchPage &&
    (player.video || player.afterAd === true) &&
    !player.stopped &&
    !player.ready
  );
}

/** Reports each change in whether this player is keeping up. */
export function watchWaits(deps: {
  video: (adEnded: boolean) => VideoSample | null;
  /** The viewer is in another tab or app: browsers may throttle the video then. */
  hidden: () => boolean;
  ad: () => boolean;
  loading?: () => boolean;
  seeking?: () => boolean;
  media?: () => string | null;
  pulse?: () => number;
  report: (wait: Wait | null) => void | Promise<WaitReply>;
}): () => void {
  let state = notWaiting;
  // Nothing reported yet: the first reading is always told. A page that
  // reloads mid-ad would otherwise leave the room waiting for an ad that is over.
  let reported: Wait | null | undefined;
  let reportedMedia: string | null | undefined;
  let reportVersion = 0;
  let retryAt: number | undefined;
  let pendingPulse: number | undefined;
  let holds: number[] = [];
  const timer = setInterval(() => {
    // Switching away is never a reason to hold the room.
    const hidden = deps.hidden();
    const now = Date.now();
    const ad = deps.ad();
    const next = checkWait(
      state,
      hidden ? null : deps.video(state.wait === 'ad' && !ad),
      ad,
      now,
      !hidden && (deps.loading?.() ?? false),
      deps.seeking?.() ?? false,
    );
    state = next;
    let wait = next.wait;
    if (wait === 'buffering' && reported !== 'buffering') {
      holds = holds.filter((at) => now - at < HOLD_LIMIT.windowMs);
      // Past the limit this player catches up by itself instead of holding everyone again.
      if (holds.length >= HOLD_LIMIT.count) wait = null;
      else holds.push(now);
    }
    // A continuous ad can span an in-page title change. Report it for the new title too.
    const media = deps.media?.();
    const changed = wait !== reported || media !== reportedMedia;
    const retry =
      (retryAt !== undefined && now >= retryAt) ||
      (pendingPulse !== undefined && deps.pulse?.() !== pendingPulse);
    if (!changed && !retry) return;
    reported = wait;
    reportedMedia = media;
    const version = ++reportVersion;
    retryAt = undefined;
    pendingPulse = undefined;
    void Promise.resolve(deps.report(wait)).then(
      (reply) => {
        if (version !== reportVersion || reply !== 'navigating') return;
        // Only an uncommitted navigation may outlast the first retry.
        // Recheck the current reading once per existing page heartbeat.
        if (changed) retryAt = Date.now() + REPORT_RETRY_AFTER;
        else pendingPulse = deps.pulse?.();
      },
      () => {
        // A waking background may miss a message. Retry it just once.
        if (changed && version === reportVersion) retryAt = Date.now() + REPORT_RETRY_AFTER;
      },
    );
  }, CHECK_EVERY);
  return () => clearInterval(timer);
}
