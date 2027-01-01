import { positionAt, waitsForStart, type ArgsOf, type Timeline } from '@watchsesh/shared';
import type { Follow } from '../messaging';
import { MOVED_SEC, STALL_AFTER } from './waits';

/** The player controls a service offers. */
export type PlayerControls = {
  /** A blocked autoplay will never send its expected play event. */
  play(onBlocked?: () => void): void;
  pause(): void;
  /** Seeks without changing whether the player is playing. */
  seek(sec: number): void;
  setRate(rate: number): void;
  /** Cancel deferred commands owned by the service driver. */
  cancel?(): void;
};

/**
 * The video element facts sync reads. Not `readyState`: Safari reports it low
 * while Netflix plays fine, so the video's clock is watched instead.
 */
export type VideoState = Pick<HTMLVideoElement, 'currentTime' | 'paused' | 'muted' | 'volume'> &
  Partial<
    Pick<HTMLVideoElement, 'playbackRate' | 'buffered' | 'seekable' | 'seeking' | 'currentSrc'>
  >;

/** Local to the extension. A seek or clock report carries the play state without changing it. */
export type PlayerIntent = ArgsOf<'intent'> & { positionOnly?: true };

export type SyncHooks = {
  intent(intent: Omit<PlayerIntent, 'mediaId' | 'title'>): void;
  ready(seq: number): void;
};

// A playing player further off than this seeks; closer, it changes speed.
export const SEEK_SEC = 1.5;
// A paused player aims to within a frame or two, so everyone starts on the same
// frame. Netflix lands seeks on keyframes, so it gets one try per line, and
// wherever that lands (within SEEK_SEC) stands; the start nudges out the rest.
const PAUSED_SEC = 0.1;
// A buffered player joining a running group can align once without rebuffering.
// Nudging alone can take over ten seconds to close a one-second starting gap.
const JOIN_ALIGNMENT_SEC = 0.25;
// Seeks aim ahead by the time they take, but never so far that an overshoot
// needs another seek: anything under SEEK_SEC is left to speed nudging.
const MAX_AIM_MS = 1_000;
const INITIAL_SEEK_MS = 800;
// Speed nudging starts past START and stops under STOP, so it doesn't flicker,
// and closes the gap over about two seconds at no more than 10% off normal speed.
// Browsers keep the pitch at these rates.
const NUDGE = { start: 0.08, stop: 0.02, windowSec: 2, maxChange: 0.1 } as const;
const RATE_STEP = 0.025;
// A provider may refuse fractional rates or apply speed changes asynchronously.
const RESTORE_RATE_RETRY_MS = 4_000;
// How long to wait before asking a player that ignored `play` again (autoplay rules).
const PLAY_RETRY_MS = 1_000;
// A player still paused this long after the room started is refused, which is
// what browsers do to video with sound before the viewer has clicked the page.
const PLAY_REFUSED_AFTER = 2_500;
// A seek whose `seeked` never comes stops blocking sync after this long.
const SEEK_GIVE_UP_MS = 5_000;
// A short seek can land before its queued pause and seeked events are delivered.
const SEEK_EVENT_GRACE_MS = 300;
// An intent whose answer never comes stops blocking sync after this long.
const INTENT_GIVE_UP_MS = 3_000;
// Services start their own player for a while after it loads (autoplay, a
// resumed position, a pre-roll ending). A play then without the viewer's own
// click or key is the service's, so it is put back instead of starting the room.
export const SETTLE_MS = 8_000;
// A playing player that needs another seek soon after the last one is losing
// time to the seeks themselves (each one rebuffers), so it waits longer before
// each next try: 4 s, 8 s, 16 s, then every 30 s. A minute without needing
// one starts the count over.
const RESEEK_BACKOFF = { firstMs: 4_000, maxMs: 30_000, forgetMs: 60_000 } as const;

function containsTime(ranges: TimeRanges | undefined, pos: number, includeEnd = false): boolean {
  if (!ranges) return false;
  for (let i = 0; i < ranges.length; i++) {
    const end = ranges.end(i);
    if (ranges.start(i) <= pos && (includeEnd ? pos <= end : pos < end)) return true;
  }
  return false;
}

/** Speed that pulls a playing video back onto the line; `drift` > 0 means ahead. */
export function nudgeRate(drift: number, nudging: boolean): number {
  const size = Math.abs(drift);
  if (size > SEEK_SEC || size < (nudging ? NUDGE.stop : NUDGE.start)) return 1;
  const change = Math.min(NUDGE.maxChange, size / NUDGE.windowSec);
  return drift > 0 ? 1 - change : 1 + change;
}

/**
 * The page's transient user activation, which a click or key press gives and
 * a script's own play() doesn't. Without the API (old Safari), assume the viewer.
 */
function viewerGesture(): boolean {
  const activation = (
    globalThis.navigator as { userActivation?: { isActive: boolean } } | undefined
  )?.userActivation;
  return activation ? activation.isActive : true;
}

/** With no reported window, let the service driver use its normal seeking API. */
function seekableAt(ranges: TimeRanges | undefined, pos: number): boolean {
  return !ranges?.length || containsTime(ranges, pos, true);
}

// Compare against the decoder at the gesture, allowing playback or a stall.
// The room may already be outside this player's seekable range.
function jumpedSince(video: VideoState, pos: number, elapsed: number): boolean {
  const rate = Math.max(1 + NUDGE.maxChange, video.playbackRate ?? 1);
  const movement = video.currentTime - pos;
  return movement < -PAUSED_SEC || movement > (elapsed * rate) / 1000 + PAUSED_SEC;
}

type Target = { readonly playing: boolean; readonly pos: number };

/** Where `line` wants a player at room time `now`. */
export function targetAt(line: Timeline, now: number): Target {
  if (line.rate === 0 || waitsForStart(line, now)) return { playing: false, pos: line.pos };
  return { playing: true, pos: positionAt(line, now) };
}

/**
 * Keeps one player on the room's timeline, right beside the player so it acts
 * without a round trip through the background.
 *
 * It tells its own commands from the viewer's by state, not by timing: after
 * a play, pause or seek, the player either matches what sync asked for (an
 * echo) or it doesn't (the viewer did something). Only the viewer's changes
 * become intents for the room; in a host-only sesh they snap back instead.
 */
export class PlayerSync {
  #follow: Follow | null = null;
  #unavailable = false;
  /** Reconcile a new or returning decoder before accepting its automatic events. */
  #returning = false;
  #needsGroupAlignment = true;
  #viewerSeekUntil = 0;
  #viewerSeekMayPublish = false;
  #viewerSeekFrom: {
    pos: number;
    at: number;
    phase: 'pending' | 'seeking' | 'settled';
  } | null = null;
  #viewerSeekPlaying: boolean | null = null;
  /** Playback command still awaiting its matching native event. */
  #asked: {
    playing: boolean;
    staleEvent: boolean;
    previous: boolean;
    restoredPause?: boolean;
  } | null = null;
  #seekingSince: number | null = null;
  #settledSince: number | null = null;
  /** How long this player's seeks take, learned as they happen. */
  #seekMs = INITIAL_SEEK_MS;
  #startAimMs = INITIAL_SEEK_MS;
  #movingStartUntil = -Infinity;
  #lastPlayTry = -Infinity;
  /** Since when the player has stayed paused while the room plays. */
  #refusedSince: number | null = null;
  #nudging = false;
  #residual: { direction: number; since: number; last: number } | null = null;
  #fineUsed = false;
  /** The speed last given to the player. */
  #rate = 1;
  #lastObservedRate: number | undefined;
  #lastRateTry = -Infinity;
  #readySent = -1;
  /** The line this player last made a positioning seek for. */
  #seekedFor = -1;
  /** The video clock's last move, to tell a stalled player from a playing one. */
  #moved: { pos: number; at: number } | null = null;
  #startTimer: ReturnType<typeof setTimeout> | null = null;
  #startFor = -1;
  /** An intent is on its way; the room's answer replaces the line. */
  #awaiting: {
    seq: number;
    since: number;
    /** Where the viewer put the player. Lines from before the room heard of it are not for them. */
    seek?: { id: string; pos: number; playing: boolean; paused: boolean };
    press?: {
      id: string;
      playing: boolean;
      latest: boolean;
      guardedPause: boolean;
      explicitPause?: boolean;
    };
  } | null = null;
  // A provider can temporarily unmount a decoder, or alternate between two.
  // Only the same decoder playing the same resource inherits its retry delay.
  #catchUps = new WeakMap<
    VideoState,
    { source: string | undefined; count: number; last: number }
  >();
  /** Until when a play without the viewer's own gesture belongs to the service. */
  #settleUntil = 0;

  constructor(
    private readonly video: () => VideoState | null,
    private readonly controls: PlayerControls,
    private readonly hooks: SyncHooks,
    private readonly hidden: () => boolean,
    /** Whether the viewer just clicked or pressed a key on the page. */
    private readonly gesture: () => boolean = viewerGesture,
  ) {}

  get following(): boolean {
    return this.#follow !== null;
  }

  /** Brief automatic seeks are expected; a long one must still be reportable as buffering. */
  get seeking(): boolean {
    return this.#seekingSince !== null && Date.now() - this.#seekingSince < SEEK_GIVE_UP_MS;
  }

  /** The room plays but this player won't start; only the viewer's own click can start it. */
  get playRefused(): boolean {
    return this.#refusedSince !== null && Date.now() - this.#refusedSince >= PLAY_REFUSED_AFTER;
  }

  follow(next: Follow): void {
    const previous = this.#follow;
    const sameRoom = previous?.source?.code === next.source?.code;
    if (previous && sameRoom && next.line.seq < previous.line.seq) return;
    const changed = next.line.seq !== previous?.line.seq;
    const firstPeer = previous?.alone && !next.alone;
    if (!previous) this.#settleUntil = Date.now() + SETTLE_MS;
    this.#follow = next;
    // A ready player already positioned. During playback, let speed correction
    // handle a nearby start when a positioning seek would likely miss it.
    const now = Date.now() + next.offset;
    if (changed || !sameRoom) this.#movingStartUntil = -Infinity;
    const readyHere =
      previous?.line.hold &&
      previous.line.seq === this.#readySent &&
      previous.line.pos === next.line.pos;
    const shortLead =
      previous?.line.rate === 1 && previous.line.at <= now && next.line.at - now <= this.#seekMs;
    if (
      sameRoom &&
      previous &&
      (readyHere || shortLead) &&
      previous.line.mediaId === next.line.mediaId &&
      previous.line.mediaSince === next.line.mediaSince &&
      waitsForStart(next.line, now)
    ) {
      if (shortLead) this.#movingStartUntil = next.line.at + RESEEK_BACKOFF.firstMs;
      // A service can replace its paused decoder between ready and start.
      const video = this.video();
      if (
        video &&
        !video.seeking &&
        // A running decoder may not pause before the start. It must also
        // stay within nudging range if it keeps advancing until then.
        (readyHere ||
          (!video.paused && video.currentTime - positionAt(next.line, now) <= SEEK_SEC)) &&
        Math.abs(video.currentTime - next.line.pos) <= SEEK_SEC
      ) {
        this.#seekedFor = next.line.seq;
      }
    }
    const pending = this.#awaiting;
    const changedSource =
      !sameRoom ||
      previous?.line.mediaId !== next.line.mediaId ||
      (previous?.line.mediaSince ?? 0) !== (next.line.mediaSince ?? 0);
    if (changedSource) this.#startAimMs = INITIAL_SEEK_MS;
    if (changedSource || previous?.mayControl !== next.mayControl) this.#discardViewerSeek();
    if (
      changedSource ||
      (next.declinedPressId && next.declinedPressId === (pending?.press ?? pending?.seek)?.id) ||
      !next.mayControl
    ) {
      this.#awaiting = null;
    } else if (pending && changed && (!pending.seek || pending.seek.id === next.line.pressId)) {
      this.#awaiting = null;
      const press = pending.press;
      if (
        press &&
        press.latest !== press.playing &&
        next.line.pressId === press.id &&
        next.line.seq === pending.seq + 1 &&
        Date.now() - pending.since < INTENT_GIVE_UP_MS
      ) {
        const video = this.video();
        // A held Play will resume when the peer recovers. Only the viewer's
        // explicit Pause can cancel it, never a provider's automatic pause.
        if (video && next.line.hold && press.explicitPause)
          this.#sendPress(next, video, { replaySeq: next.line.seq });
        else if (video && !next.line.hold && !video.paused === press.latest)
          this.#sendPress(next, video, { afterSeq: next.line.seq });
      }
    }
    // Clock samples can move a pending start without a new timeline sequence.
    const retime = this.#startTimer !== null && previous?.offset !== next.offset;
    if (retime || changed) this.#cancelStart();
    if (changed || !sameRoom) this.#fineUsed = false;
    if (changed || retime || firstPeer || !sameRoom) this.#residual = null;
    if (retime || changed || firstPeer) this.tick();
    // The receipt can beat the provider applying Pause. Consume a queued
    // Play from the still-running decoder until that pause lands.
    if (
      pending?.press?.guardedPause &&
      next.line.pressId === pending.press.id &&
      this.#asked?.playing === false &&
      this.video()?.paused === false
    )
      this.#asked.previous = true;
  }

  stop(): void {
    this.#follow = null;
    this.#returning = false;
    this.#needsGroupAlignment = true;
    this.#discardViewerSeek();
    this.#unavailable = false;
    this.#awaiting = null;
    this.#asked = null;
    this.#cancelStart();
    this.#release();
    this.controls.cancel?.();
    this.#lastObservedRate = undefined;
    this.#lastRateTry = -Infinity;
    this.#seekingSince = null;
    this.#readySent = -1;
    this.#seekedFor = -1;
    this.#lastPlayTry = -Infinity;
    this.#refusedSince = null;
    this.#moved = null;
    this.#catchUps = new WeakMap();
    this.#settleUntil = 0;
  }

  /** A newly loaded decoder has not positioned itself for the current line. */
  decoderChanged(): void {
    this.#discardViewerSeek();
    this.#recover();
  }

  // Consume an in-flight completion locally. Clearing the gesture outright
  // would let the old landing look like a new seek in the next room or title.
  #discardViewerSeek(): void {
    if (!this.#viewerSeekUntil) return;
    const from = this.#viewerSeekFrom;
    if (from?.phase === 'pending') {
      const video = this.video();
      if (video?.seeking) from.phase = 'seeking';
      // A fast seek can land before either native event is dispatched.
      else if (video && jumpedSince(video, from.pos, Math.max(0, Date.now() - from.at))) {
        from.phase = 'settled';
        this.#viewerSeekUntil = Date.now() + SEEK_EVENT_GRACE_MS;
      }
    }
    if (!from || from.phase === 'pending') {
      this.#clearViewerSeek();
      return;
    }
    this.#viewerSeekMayPublish = false;
    this.#viewerSeekPlaying = null;
    this.#viewerSeekUntil = Math.min(this.#viewerSeekUntil, Date.now() + SEEK_EVENT_GRACE_MS);
  }

  #clearViewerSeek(): void {
    this.#viewerSeekMayPublish = false;
    this.#viewerSeekUntil = 0;
    this.#viewerSeekFrom = null;
    this.#viewerSeekPlaying = null;
  }

  /** The room currently runs at 1×; preserve sync corrections, reject local speed drift. */
  rateChanged(): void {
    const video = this.video();
    if (!this.#follow || !video || video.playbackRate === undefined) return;
    if (Math.abs(video.playbackRate - this.#rate) <= 0.001) return;
    const retryNormal = this.#rate === 1 && Date.now() - this.#lastRateTry >= RESTORE_RATE_RETRY_MS;
    if (video.playbackRate !== this.#lastObservedRate || retryNormal) this.#writeRate(video);
  }

  /** An explicit Pause can cancel a start or pause the room during a corrective seek. */
  userPause(): void {
    const follow = this.#follow;
    const now = Date.now();
    if (!follow?.mayControl || this.#unavailable || this.#viewerSeekUntil > now || this.hidden()) {
      return;
    }
    const video = this.video();
    if (!video) return;
    if (this.#seekingSince !== null || video.seeking) {
      // The local clock may still be on either side of the correction.
      // A scheduled start is still cancellable while we position the
      // decoder. Use the room clock and guard against a newer line.
      if (this.#seekingSince !== null && !this.#awaiting && follow.line.rate === 1) {
        this.#sendPress(follow, video, { replaySeq: follow.line.seq });
      }
      return;
    }
    // The gesture can precede both the Play receipt and the native pause event.
    const press = this.#awaiting?.press;
    if (press?.playing) {
      press.explicitPause = true;
      press.latest = false;
    } else if (!this.#awaiting && waitsForStart(follow.line, now + follow.offset)) {
      this.#sendPress(follow, video, { replaySeq: follow.line.seq });
    }
  }

  /** A trusted gesture on the service's seek controls, before its seeked event. */
  userSeeking(): void {
    const video = this.video();
    // A shortcut during an ad must not claim the next movie clock as a scrub.
    if (!video) return;
    this.#needsGroupAlignment = false;
    this.#viewerSeekMayPublish = !!this.#follow?.mayControl;
    this.#viewerSeekPlaying = this.#meansToPlay(video);
    const at = Date.now();
    this.#viewerSeekFrom = { pos: video.currentTime, at, phase: 'pending' };
    this.#viewerSeekUntil = at + SEEK_GIVE_UP_MS;
    this.#seekingSince = null;
  }

  // A cued start and a service's scrub gesture can pause the element without
  // changing the room's play intention. What the viewer asked for last wins,
  // even if the room has yet to answer.
  #meansToPlay(video: VideoState): boolean {
    const pending = this.#awaiting;
    if (pending) return pending.seek?.playing ?? pending.press?.latest ?? !video.paused;
    const line = this.#follow?.line;
    return !video.paused || !!line?.hold || line?.rate === 1;
  }

  // A native seek can finish while the tab is asleep. Start the short event
  // grace at the first settled observation, not at the last tick before sleep.
  #observeViewerSeek(video: VideoState, clock: number): void {
    if (!this.#viewerSeekUntil) return;
    const from = this.#viewerSeekFrom;
    if (clock > this.#viewerSeekUntil && from?.phase !== 'seeking') return;
    if (video.seeking) {
      this.#viewerSeekUntil = clock + SEEK_GIVE_UP_MS;
      if (from) from.phase = 'seeking';
    } else if (from?.phase === 'seeking') {
      from.phase = 'settled';
      const grace = clock + SEEK_EVENT_GRACE_MS;
      this.#viewerSeekUntil = this.#viewerSeekMayPublish
        ? Math.max(this.#viewerSeekUntil, grace)
        : grace;
    }
  }

  /** A play, pause or seek the player reported. */
  noticed(event: 'play' | 'pause' | 'seeking' | 'seeked'): void {
    const follow = this.#follow;
    const video = this.video();
    if (!follow) return;
    if (!video) {
      this.#unavailable = true;
      return;
    }
    this.#observeViewerSeek(video, Date.now());
    if (event === 'seeking') return;
    // A queued completion from the previous seek cannot finish a newer one.
    if (event === 'seeked' && video.seeking) return;
    const playing = !video.paused;
    if (event !== 'seeked') {
      const eventPlaying = event === 'play';
      const asked = this.#asked;
      // The previous command already took effect, but its event can arrive
      // just after a new opposite command and before that command lands.
      if (asked?.previous && eventPlaying !== asked.playing) {
        asked.previous = false;
        return;
      }
      if (eventPlaying !== playing) {
        // The decoder moved on before this event was delivered. Its current
        // state cannot be attributed to this old event.
        if (asked?.playing === eventPlaying) asked.staleEvent = true;
        return;
      }
      if (asked?.playing === playing) {
        // Consume our command acknowledgement even during a positioning seek.
        this.#asked = null;
        if (!this.#unavailable) {
          if (!playing && this.#returning) this.tick();
          return;
        }
      } else if (asked?.staleEvent || asked?.restoredPause) {
        // Our queued event was followed by a confirmed opposite transition.
        // A later return to the requested state belongs to a new action.
        this.#asked = null;
      }
    }
    if (this.#unavailable) {
      // The first event after an ad/loading interval belongs to the service,
      // not a viewer changing the shared timeline. Reconcile once first.
      this.#recover();
      if (
        !(event === 'seeked' && this.#viewerSeekUntil > 0 && this.#viewerSeekUntil >= Date.now())
      ) {
        this.tick();
        return;
      }
    }
    if (event === 'seeked' && this.#viewerSeekUntil > 0 && this.#viewerSeekUntil >= Date.now()) {
      const publish = this.#viewerSeekMayPublish && follow.mayControl;
      const seekPlaying = this.#viewerSeekPlaying ?? (playing || follow.line.hold);
      this.#clearViewerSeek();
      if (!publish) {
        this.#seekedFor = -1;
        this.tick();
        return;
      }
      this.#sendSeek(follow, video, seekPlaying);
      return;
    }
    if (event === 'seeked' && this.#seekingSince !== null) {
      const took = Math.max(0, Math.min(Date.now() - this.#seekingSince, SEEK_GIVE_UP_MS));
      const estimate = (prior: number) => Math.round(0.7 * prior + 0.3 * took);
      this.#seekMs = estimate(this.#seekMs);
      // After a stall, one quick seek is evidence the decoder has recovered.
      // Blend it with the default, without carrying the stall into this cap.
      this.#startAimMs = Math.min(INITIAL_SEEK_MS, estimate(INITIAL_SEEK_MS));
      this.#seekingSince = null;
      // This completion belongs to our command even when the service snaps
      // to a distant keyframe. Rebroadcasting that decoder landing creates a
      // new room cue and can send every viewer into another buffering seek.
      // A paused decoder can start immediately. A running one keeps its normal correction cadence.
      if (video.paused) this.tick();
      return;
    }
    // A hold already promises to resume. A returning decoder can autoplay
    // on canplay even while a recent click still activates the page.
    if (
      event === 'play' &&
      follow.line.hold &&
      Date.now() < this.#settleUntil &&
      !this.#viewerSeekUntil &&
      !this.#awaiting
    ) {
      this.#returning = true;
      this.#command(false);
      return;
    }
    if (this.#seekingSince !== null) return;
    // A queued provider landing during recovery is not a viewer scrub.
    // Trusted seeks were handled above.
    if (event === 'seeked' && this.#returning) return;

    // A superseded native seek and a trusted scrub can both deliver seeked
    // before the room answers.
    const pending = this.#awaiting;
    const seek = pending?.seek;
    if (seek) {
      // If the first completion already sampled the scrub's temporary pause,
      // the queued pause still describes that same state.
      if (event === 'pause' && seek.paused && video.currentTime === seek.pos) return;
      if (event === 'play') seek.paused = false;
    }

    const now = Date.now() + follow.offset;
    const want = targetAt(follow.line, now);
    // The line can still be from before the room heard of the viewer's own seek.
    const jumped = seek
      ? jumpedSince(video, seek.pos, playing ? Date.now() - pending.since : 0)
      : Math.abs(video.currentTime - want.pos) > SEEK_SEC;
    // A service pause can arrive after the scrub landed but before seeked.
    // A gesture without a seek must still allow ordinary playback controls.
    if (event !== 'seeked' && this.#viewerSeekUntil > Date.now()) {
      const from = this.#viewerSeekFrom;
      if (video.seeking || (from && from.phase !== 'pending')) return;
      if (from) {
        const elapsed = Math.max(0, Date.now() - from.at);
        if (jumpedSince(video, from.pos, elapsed)) return;
        // A short scrub can finish between ticks. Give its queued seeked a
        // chance to arrive before treating the service pause as a viewer press.
        if (event === 'pause' && want.playing && elapsed < SEEK_EVENT_GRACE_MS) {
          setTimeout(() => {
            if (
              this.#viewerSeekFrom === from &&
              this.#follow?.line.seq === follow.line.seq &&
              this.video() === video &&
              video.paused
            )
              this.noticed('pause');
          }, SEEK_EVENT_GRACE_MS);
          return;
        }
      }
    }
    // While cancelling a scheduled start, even an early Play from the
    // provider looks like a reversal. Wait for the receipt or the start.
    const cancelling = this.#awaiting?.press?.guardedPause;
    if (event === 'play' && cancelling && waitsForStart(follow.line, now)) return;
    let changed: boolean;
    if (event === 'seeked') changed = jumped;
    else if (seek) changed = playing !== seek.playing;
    else if (this.#awaiting?.press) changed = playing !== this.#awaiting.press.latest;
    else if (playing === want.playing) changed = false;
    // A player waiting for a scheduled start that plays early is only early.
    else changed = !(playing && follow.line.rate === 1);
    // Browsers pause silent media in a hidden tab on their own; switching away
    // is never a reason to pause everyone.
    if (changed && event === 'pause' && this.hidden() && (video.muted || video.volume === 0)) {
      changed = false;
    }
    if (!changed) return;
    if (event === 'play' && Date.now() < this.#settleUntil && !this.gesture()) {
      this.tick();
      return;
    }

    if (!follow.mayControl) {
      if (event === 'seeked') this.#seekedFor = -1;
      this.tick();
      return;
    }
    if (event !== 'seeked') {
      if (this.#awaiting?.press) {
        this.#awaiting.press.latest = playing;
        if (playing) this.#awaiting.press.explicitPause = false;
      } else this.#sendPress(follow, video);
      return;
    }
    this.#sendSeek(follow, video, this.#meansToPlay(video));
  }

  #sendSeek(follow: Follow, video: VideoState, playing: boolean): void {
    const now = Date.now();
    const id = crypto.randomUUID();
    const pos = video.currentTime;
    // The viewer moved off our last positioning seek. If the room declines
    // this scrub or never answers, the same paused line needs positioning again.
    this.#seekedFor = -1;
    this.#awaiting = {
      seq: follow.line.seq,
      since: now,
      seek: { id, pos, playing, paused: video.paused },
    };
    this.hooks.intent({
      pos,
      positionOnly: true,
      playing,
      rolling: !video.paused,
      at: now + follow.offset,
      pressId: id,
    });
  }

  #sendPress(
    follow: Follow,
    video: VideoState,
    guard?: { afterSeq: number } | { replaySeq: number },
  ): void {
    // A guarded Pause uses the shared clock. The decoder may be early or positioning.
    const guardedPause = !!guard && 'replaySeq' in guard;
    const playing = !guardedPause && !video.paused;
    const now = Date.now();
    const id = crypto.randomUUID();
    this.#awaiting = {
      seq: follow.line.seq,
      since: now,
      press: { id, playing, latest: playing, guardedPause },
    };
    this.hooks.intent({
      pos: guardedPause ? targetAt(follow.line, now + follow.offset).pos : video.currentTime,
      playing,
      rolling: playing,
      at: now + follow.offset,
      pressId: id,
      ...guard,
    });
  }

  /** Called a few times a second, and whenever the line changes. */
  tick(): void {
    const follow = this.#follow;
    const video = this.video();
    if (!follow) return;
    if (!video) {
      this.#unavailable = true;
      return;
    }
    if (this.#unavailable) this.#recover();
    const clock = Date.now();
    this.#observeViewerSeek(video, clock);
    if (this.#viewerSeekUntil > clock) return;
    this.#clearViewerSeek();
    this.rateChanged();
    if (!video.paused || !targetAt(follow.line, clock + follow.offset).playing)
      this.#refusedSince = null;
    if (this.#awaiting && clock - this.#awaiting.since < INTENT_GIVE_UP_MS) return;
    this.#awaiting = null;
    if (this.#seekingSince !== null) {
      // A slow native seek still belongs to this client. Do not restart its network
      // request or turn its late completion into a seek for the entire room.
      if (video.seeking) {
        this.#settledSince = null;
        return;
      }
      // Give the queued seeked event time from the first settled observation.
      // In a hidden tab the previous tick alone can be seconds old.
      this.#settledSince ??= clock;
      if (clock - this.#seekingSince < SEEK_GIVE_UP_MS || clock - this.#settledSince < 500) return;
      this.#seekingSince = null;
    }

    const line = follow.line;
    const now = clock + follow.offset;
    const want = targetAt(line, now);
    const ranges = video.seekable;
    const reachable = seekableAt(ranges, want.pos);

    if (!want.playing) {
      // The retry backoff applies only to attempts at the same uninterrupted play.
      this.#lastPlayTry = -Infinity;
      if (!follow.alone) this.#needsGroupAlignment = false;
      this.#release();
      this.#moved = null;
      if (!video.paused) this.#command(false);
      // Autoplay after an ad can beat an asynchronous Pause. A positioning
      // seek could then rewind running content or cancel the provider's Pause.
      if (this.#returning && !video.paused) {
        if (line.rate === 1) this.#scheduleStart(line, follow.offset);
        return;
      }
      this.#returning = false;
      const off = Math.abs(video.currentTime - want.pos);
      if (off > PAUSED_SEC && this.#seekedFor !== line.seq && reachable) {
        this.#seekedFor = line.seq;
        this.#seek(want.pos);
        return;
      }
      if (line.hold && off <= SEEK_SEC && this.#readySent !== line.seq) {
        this.#readySent = line.seq;
        this.hooks.ready(line.seq);
      }
      if (line.rate === 1) this.#scheduleStart(line, follow.offset);
      return;
    }

    this.#returning = false;
    // Playing. A stalled player is the room's to wait for, not ours to push.
    if (!reachable) this.#release();
    const previousPos = this.#moved?.pos;
    if (this.#stalled(video, clock)) return;
    const drift = video.currentTime - want.pos;
    const firstGroupTick = this.#needsGroupAlignment && !follow.alone && !this.hidden();
    if (firstGroupTick) this.#needsGroupAlignment = false;
    const alignOnJoin =
      firstGroupTick &&
      Math.abs(drift) > JOIN_ALIGNMENT_SEC &&
      containsTime(video.buffered, want.pos);
    // A paused decoder may land on a keyframe outside the tolerance. Once
    // positioned for this line, let it play before attempting more correction;
    // otherwise every tick returns here and it can remain paused forever.
    if (
      (alignOnJoin || Math.abs(drift) > SEEK_SEC) &&
      !(video.paused && this.#seekedFor === line.seq)
    ) {
      if (follow.alone && follow.mayControl && !video.paused) {
        this.#release();
        // Nobody to keep up with: the room follows this player.
        this.#awaiting = { seq: line.seq, since: clock };
        this.hooks.intent({
          pos: video.currentTime,
          positionOnly: true,
          playing: true,
          rolling: true,
          at: now,
        });
        return;
      }
      if (reachable) {
        // Hidden players catch up when visible. If the room position is outside a
        // moving window, keep playing locally and recheck the window next tick.
        if (this.hidden()) {
          this.#release();
          return;
        }
        if (!this.#mayCatchUp(clock, video)) {
          // Repeated keyframe overshoots can leave a player ahead for 30 s.
          // Slow it between retries only after its clock has advanced.
          if (drift <= SEEK_SEC || video.seeking) {
            this.#release();
          } else if (previousPos !== undefined && video.currentTime - previousPos >= MOVED_SEC) {
            this.#nudging = true;
            this.#setRate(1 - NUDGE.maxChange);
          }
          return;
        }
        this.#release();
        // Limit the first catch-up after a short running start. Too much
        // lead plus a late keyframe can force another seek in the other direction.
        const settling = drift < 0 && this.#seekedFor === line.seq && now < this.#movingStartUntil;
        this.#seekedFor = line.seq;
        const lead = containsTime(video.buffered, want.pos)
          ? 0
          : Math.min(this.#seekMs, settling ? this.#startAimMs : MAX_AIM_MS) / 1000;
        const aim = want.pos + lead;
        this.#seek(seekableAt(ranges, aim) ? aim : want.pos);
        return;
      }
    }
    if (video.paused) {
      if (this.hidden() && (video.muted || video.volume === 0)) return;
      this.#refusedSince ??= clock;
      if (clock - this.#lastPlayTry >= PLAY_RETRY_MS) {
        this.#command(true);
      }
      return;
    }
    // Alone, the room follows this player, so there is nothing to catch up to.
    const tracking = reachable && !(follow.alone && follow.mayControl);
    const fine = this.#steadyDrift(tracking ? drift : 0, clock);
    // A coarse media clock can jump from slightly ahead to slightly behind.
    // Reversing direction is a fresh correction, so require the start threshold.
    const continuing = this.#nudging && drift * (this.#rate - 1) <= 0;
    const rate = tracking ? nudgeRate(drift, continuing || fine) : 1;
    if (rate === 1) this.#release();
    else {
      this.#nudging = true;
      this.#setRate(rate);
    }
  }

  // A small, consistent offset after a start can persist indefinitely. Allow
  // one extra nudge per timeline, never chasing a coarse or throttled clock.
  #steadyDrift(drift: number, now: number): boolean {
    if (this.#fineUsed) return false;
    const size = Math.abs(drift);
    if (this.#nudging || size < 0.04 || size >= NUDGE.start || this.hidden()) {
      this.#residual = null;
      return false;
    }
    const direction = Math.sign(drift);
    const sample = this.#residual;
    if (!sample || sample.direction !== direction || now - sample.last > 500) {
      this.#residual = { direction, since: now, last: now };
      return false;
    }
    sample.last = now;
    if (now - sample.since < 1_000) return false;
    this.#fineUsed = true;
    this.#residual = null;
    return true;
  }

  #recover(): void {
    this.#startAimMs = INITIAL_SEEK_MS;
    this.#residual = null;
    this.#unavailable = false;
    this.#returning = true;
    this.#settleUntil = Date.now() + SETTLE_MS;
    this.#lastObservedRate = undefined;
    this.#asked = null;
    this.#awaiting = null;
    this.#seekingSince = null;
    this.#moved = null;
    this.#seekedFor = -1;
    this.#readySent = -1;
    this.#refusedSince = null;
  }

  #command(playing: boolean): void {
    const older = this.#asked;
    // Retrying a command doesn't cancel the opposite event already in flight.
    const previous =
      older !== null && (older.playing === playing ? older.previous : !older.staleEvent);
    const asked = { playing, staleEvent: false, previous };
    this.#asked = asked;
    if (playing) {
      this.#lastPlayTry = Date.now();
      this.controls.play(() => {
        if (this.#asked !== asked) return;
        // A rejected play has no event. Keep its preceding pause through
        // retries, unless a new play confirms the decoder has moved on.
        this.#asked = asked.previous
          ? { playing: false, staleEvent: false, previous: false, restoredPause: true }
          : null;
      });
    } else this.controls.pause();
  }

  #stalled(video: VideoState, clock: number): boolean {
    const last = this.#moved;
    if (video.paused) this.#moved = null;
    else if (!last || Math.abs(video.currentTime - last.pos) >= MOVED_SEC) {
      this.#moved = { pos: video.currentTime, at: clock };
    }
    return !video.paused && last !== null && clock - this.#moved!.at >= STALL_AFTER;
  }

  #mayCatchUp(clock: number, video: VideoState): boolean {
    const prior = this.#catchUps.get(video);
    const elapsed = clock - (prior?.last ?? -Infinity);
    // A paused decoder gets one positioning seek for this start. Backoff from
    // a previous run must not leave it paused while everyone else plays.
    const count =
      !prior ||
      video.paused ||
      prior.source !== video.currentSrc ||
      elapsed > RESEEK_BACKOFF.forgetMs
        ? 0
        : prior.count;
    const wait =
      count === 0 ? 0 : Math.min(RESEEK_BACKOFF.firstMs * 2 ** (count - 1), RESEEK_BACKOFF.maxMs);
    if (elapsed < wait) return false;
    this.#catchUps.set(video, { source: video.currentSrc, count: count + 1, last: clock });
    return true;
  }

  #seek(pos: number): void {
    this.#moved = null;
    this.#seekingSince = Date.now();
    this.#settledSince = null;
    this.controls.seek(pos);
  }

  // Browsers throttle timers in hidden tabs, so a hidden player may start late;
  // the next tick then catches it up with a seek.
  #scheduleStart(line: Timeline, offset: number): void {
    if (this.#startFor === line.seq && this.#startTimer !== null) return;
    this.#cancelStart();
    this.#startFor = line.seq;
    this.#startTimer = setTimeout(
      () => {
        this.#startTimer = null;
        if (this.#follow?.line.seq === line.seq) this.tick();
      },
      Math.max(0, Math.ceil(line.at - offset - Date.now())),
    );
  }

  #cancelStart(): void {
    if (this.#startTimer !== null) clearTimeout(this.#startTimer);
    this.#startTimer = null;
    this.#startFor = -1;
  }

  #release(): void {
    if (!this.#nudging) return;
    this.#nudging = false;
    this.#setRate(1);
  }

  // Each speed change costs the player work (Netflix can rebuffer on one), so
  // speeds move in steps and only a new step reaches the player.
  #setRate(rate: number): void {
    const step = Math.round(rate / RATE_STEP) / (1 / RATE_STEP);
    if (Math.abs(step - this.#rate) < RATE_STEP / 2) return;
    this.#rate = step;
    this.#writeRate(this.video());
  }

  #writeRate(video: VideoState | null): void {
    this.#lastObservedRate = video?.playbackRate;
    this.#lastRateTry = Date.now();
    this.controls.setRate(this.#rate);
  }
}
