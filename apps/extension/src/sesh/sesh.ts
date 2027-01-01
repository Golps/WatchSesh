import {
  RECONNECT_GRACE,
  photoIn,
  playbackSource,
  matchesPlaybackSource,
  type PlaybackSource,
  positionAt,
  waitsForStart,
  setPhotos,
  WatchSeshError,
  withPhotos,
  type ArgsOf,
  type ChatLine,
  type Control,
  type ErrorCode,
  type RoomEvent,
  type RoomView,
  type ServiceId,
  type ReplyOf,
  type StreamStop,
  type Wait,
} from '@watchsesh/shared';
import type { ChatSubmission, Follow, PlayerState } from '../messaging';
import {
  savedName,
  savedAvatar,
  savedAvatarColor,
  saveName,
  rememberWait,
  recallWait,
} from '../storage/settings';
import {
  appendActivity,
  appendChatLines,
  CHAT_LIMIT,
  clearChatLog,
  mergeChatLines,
  startChatLog,
} from './chat-log';
import { describeRoomChange, describeStreamStop } from './room-activity';
import type { PlayerIntent } from '../player/player-sync';
import { requireServiceAccess } from '../utils/service-access';
import { hostRevision } from '../storage/host';
import { Pace } from './pace';
import { RoomLink } from './room-link';
import {
  endedState,
  readSesh,
  updateSesh,
  type Membership,
  type Rejoin,
  type SeshState,
} from './state';
import { WatchTab } from './watch-tab';

// Long sessions drift, and the start lead needs fresh round trips. Computer
// clocks drift by milliseconds a minute, and every sample wakes the room, so
// a few minutes apart is plenty.
const RESAMPLE_EVERY = 5 * 60_000;
const SAMPLE_RETRY_AFTER = 10_000;
const WAIT_RETRY_AFTER = 1_000;
// Detect visible clock steps without treating coarse timer rounding as sleep.
// This is independent of how old a press the server accepts.
const CLOCK_STEP_MS = 250;
// A play or pause pressed while the link was down is passed on if the link is back this soon.
const PRESS_KEPT_FOR = 15_000;
// A rejoin that keeps failing for other reasons than a lost spot gives up after this many tries.
const REJOIN_TRIES = 5;
// How long leaving by mistake can be undone from the popup.
const REJOIN_FOR = 10 * 60_000;
const SKIP_SEC = 10;
// Tapping or holding a skip key can make dozens of seeks in a few seconds, and
// each one costs two of the frames a room takes from one connection: the seek
// and the player's `ready`. The first few go straight out. After that only the
// newest goes, once every step, which also spares everyone the stops between.
const SEEK_PACE = { burst: 5, stepMs: 1_500 } as const;

export type RemotePress = 'play' | 'pause' | 'back' | 'forward';

type LobbyQueue = { tail: Promise<void> | null };

type PendingPress = {
  playing: boolean;
  at: number;
  source: PlaybackSource;
  pressId: string | undefined;
  previousSeq: number | undefined;
  controlSeq: number;
};

/** Picks the tab a sesh plays in, once joining has said which service it's on. */
export type TabFor = (service: ServiceId, mediaId: string) => Promise<number>;

/** `room`, offered back from the popup for a while. */
function rejoinOffer(room: RoomView | null, why: Rejoin['why']): Rejoin | null {
  if (!room) return null;
  return {
    why,
    code: room.code,
    service: room.service,
    title: room.timeline.title,
    until: Date.now() + REJOIN_FOR,
  };
}

const watchingAlone = (room: RoomView): boolean =>
  room.members.filter((each) => !each.dropped).length <= 1;

/**
 * This browser's membership in a sesh, from joining to leaving: one room
 * link, rejoined after every drop with the member's token, and one watch tab
 * that follows the room. Joins, rejoins and leaves run one at a time.
 */
export class Sesh {
  readonly tab = new WatchTab(
    () => void this.leave(true),
    (tabId) => this.pageLoaded(tabId),
    () => {
      if (this.#wait) void this.#reportWait(null, 'departure').catch(() => undefined);
    },
  );
  #link: RoomLink | null = null;
  // The page announces a loaded title only once, including during a drop.
  #arrival: { tabId: number; mediaId: string; source: PlaybackSource; controlSeq: number } | null =
    null;
  // A reopened socket has no seat until its token has been accepted again.
  #admitted: RoomLink | null = null;
  #queue: Promise<unknown> = Promise.resolve();
  #resuming: { tail: Promise<unknown>; revision: number; result: Promise<void> } | null = null;
  #lobby: LobbyQueue = { tail: null };
  // Undefined means no wait has been loaded or reported yet. Null means clear.
  #wait: Wait | null | undefined;
  #waitVersion = 0;
  #lastSample: { wall: number; steady: number; pending?: boolean; retryAt?: number } = {
    wall: 0,
    steady: 0,
  };
  // Notifications wait behind #enter, but a replay must respect a newer
  // playback instruction as soon as its frame has arrived.
  #heardSeq = 0;
  // Permission on the last timeline offered to the watch tab.
  #controlSeq = 0;
  #intentVersion = 0;
  // A seek can supersede a player's receipt while a deliberate Play or Pause
  // is still awaiting a reply. Keep the original press and its replay window.
  #pendingPress: PendingPress | null = null;
  #interruptedSeek: string | undefined;
  #pace = new Pace(SEEK_PACE.burst, SEEK_PACE.stepMs);
  /** The newest press or seek the room has answered, and the revision it answered with. */
  #answered: { pressId: string; seq: number } | null = null;
  #unsent: PendingPress | null = null;
  #rejoinFailures = 0;

  /** Pair only between sessions, including after any pending admission has finished. */
  whenIdleForPairing(work: () => Promise<void>): Promise<void> {
    return this.#run(async () => {
      if ((await readSesh()).membership || this.#link)
        throw new Error('Leave the current sesh before changing hosts.');
      await work();
    });
  }

  /** Picks up a sesh the service worker was in before it was suspended. */
  resume(): Promise<void> {
    // The alarm, the watch tab and the background timer can all wake at once.
    // Share only adjacent attempts: an intervening Leave or Join must run first.
    const revision = hostRevision();
    if (this.#resuming?.tail === this.#queue && this.#resuming.revision === revision)
      return this.#resuming.result;
    const result: Promise<void> = this.#run(async () => {
      const { membership, room } = await readSesh();
      if (membership && !this.#link) {
        this.#controlSeq = room?.controlSeq ?? 0;
        // A suspended background forgot what its player was waiting on.
        if (this.#wait === undefined) {
          const saved = await recallWait();
          // The live player may have reported or cleared a wait during the read.
          if (this.#wait === undefined) this.#wait = saved;
        }
        await updateSesh((state) => ({ ...state, link: 'reconnecting' }));
        try {
          await requireServiceAccess('resume');
        } catch (error) {
          if (revision !== hostRevision()) throw new WatchSeshError('E01');
          // Match socket refusals. Offline and gateway failures keep the saved seat.
          if (error instanceof WatchSeshError && (error.code === 'J18' || error.code === 'J19'))
            await this.#end(error.code);
          throw error;
        }
        if (revision !== hostRevision()) throw new WatchSeshError('E01');
        this.#link = this.#connect(membership.code, true);
      }
    }).finally(() => {
      if (this.#resuming?.result === result) this.#resuming = null;
    });
    this.#resuming = { tail: this.#queue, revision, result };
    return result;
  }

  /** A stored seat is only a claim until the room accepts it on this socket. */
  async restoredSeat(expected: Membership): Promise<SeshState> {
    const revision = hostRevision();
    const check = async () => {
      await this.resume();
      const link = this.#link;
      // Wait outside #run: the open handler queues the rejoin on that same queue.
      const opened = link && !link.open ? await link.opened() : null;
      return this.#run(async () => {
        const state = await readSesh();
        if (revision !== hostRevision()) throw new WatchSeshError('E01');
        if (!state.membership) throw new WatchSeshError(state.ended ?? 'J09');
        if (
          state.membership.code !== expected.code ||
          state.membership.memberId !== expected.memberId
        )
          throw new WatchSeshError('J03');
        if (opened && !opened.ok) throw new WatchSeshError(opened.code);
        if (!link?.open || link !== this.#link || link !== this.#admitted || state.link !== 'live')
          throw new WatchSeshError('N04');
        return state;
      });
    };
    // The site gives the bridge 15 seconds. A late reply may restore the
    // session in the background, but must not claim or focus the invite tab.
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      return await Promise.race([
        check(),
        new Promise<never>((_, reject) => {
          timer = setTimeout(() => reject(new WatchSeshError('N04')), 12_000);
        }),
      ]);
    } finally {
      clearTimeout(timer);
    }
  }

  join(code: string, tabFor: TabFor, password?: string): Promise<void> {
    return this.#run(async () => {
      if ((await readSesh()).membership) throw new WatchSeshError('J03');
      // The access check explains a refusal the socket can't; it runs while the
      // socket connects rather than before it, since the room checks access too.
      const access = requireServiceAccess('join');
      access.catch(() => undefined);
      this.tab.reset();
      await updateSesh((state) => ({ ...state, tabId: null, notice: null }));
      const link = this.#connect(code);
      this.#link = link;
      try {
        const [, opened] = await Promise.all([access, link.opened()]);
        if (!opened.ok) throw new WatchSeshError(opened.code);
        await this.#enter(link, null, tabFor, password);
      } catch (error) {
        // Admission may already have saved a membership before tab navigation failed.
        // Detach first so late events cannot revive it, then roll back the whole join.
        if (this.#link === link) this.#link = null;
        this.#goodbye(link);
        try {
          await this.#end(null);
        } catch {
          // Cleanup must never replace the original reason joining failed.
        }
        throw error;
      }
    });
  }

  /**
   * Leaves the sesh. Closing its tab leaves too, the way people expect, but
   * the popup offers it back for a while in case the tab closed by mistake.
   */
  leave(tabClosed = false, expectedCode?: string): Promise<void> {
    return this.#run(async () => {
      const link = this.#link;
      const { room, membership } = await readSesh();
      // A lobby may still show the previous room. A leave for it is already complete.
      if (
        expectedCode !== undefined &&
        (membership?.code !== expectedCode || (link && link.code !== expectedCode))
      )
        return;
      if (link?.open) {
        // Detach before clearing local state so late room events cannot reopen it.
        // Keep the socket alive until the server acknowledges the departure.
        this.#link = null;
        this.#goodbye(link);
      } else if (link && membership) {
        // Offline, the room would keep (and, if one person is left, wait for) this spot
        // until it expires; the link says goodbye once it's back.
        this.#link = null;
        void this.#leaveWhenBack(link, membership).catch(() => undefined);
      }
      await this.#end(null, tabClosed ? rejoinOffer(room, 'closed') : null);
    });
  }

  /** The server gets a chance to release the seat without delaying the local UI. */
  #goodbye(link: RoomLink): void {
    if (!link.open) return link.close();
    void link
      .send('leave')
      .catch(() => undefined)
      .finally(() => link.close());
  }

  async #leaveWhenBack(link: RoomLink, membership: Membership): Promise<void> {
    const revision = hostRevision();
    try {
      const until = Date.now() + RECONNECT_GRACE;
      while (!link.open && Date.now() < until) {
        const opened = await link.opened();
        // Leaving unlocks pairing. Never rejoin the old site with the next site's profile.
        if (revision !== hostRevision()) return;
        // Only an open timeout may recover. A terminal close resolves immediately;
        // retrying it would monopolize the event loop until the grace period ends.
        if (!opened.ok && opened.code !== 'N01') return;
        if (opened.ok && !this.#link) continue;
        // The regular heartbeat stopped on Leave. Rechecking storage during
        // this bounded retry keeps the worker awake and lets a reclaimed seat win.
        const current = (await readSesh().catch(() => null))?.membership;
        if (
          this.#link &&
          current?.code === membership.code &&
          current.memberId === membership.memberId
        )
          return;
      }
      if (link.open && revision === hostRevision()) {
        const name = (await savedName.getValue()) ?? '';
        if (revision !== hostRevision()) return;
        const back = await link.send('join', {
          code: membership.code,
          name,
          token: membership.token,
        });
        if (back.ok) await link.send('leave');
      }
    } finally {
      link.close();
    }
  }

  // --- from the watch tab ------------------------------------------------------

  async intent(
    { positionOnly, ...args }: PlayerIntent,
    via: 'tab' | 'remote' | PendingPress = 'tab',
  ): Promise<void> {
    const pressedAt = Date.now();
    const link = this.#link;
    if (!link) return;
    const version = ++this.#intentVersion;
    const controlSeq = this.#controlSeq;
    if (via === 'tab' && this.#lobby.tail) this.#lobby = { tail: null };
    let source = args.source;
    if (!source) {
      // A watch tab left open during an extension update may still send old-format player events.
      const { room } = await readSesh();
      if (!room || args.mediaId !== room.timeline.mediaId || link !== this.#link) return;
      if (version !== this.#intentVersion) return;
      source = playbackSource(room);
    }
    // A live command supersedes a pending replay, even during its tab read.
    // Offline scrubs keep a genuine press's original timestamp and guards.
    if (!positionOnly || this.#admitted === link) {
      if (positionOnly && this.#unsent) this.#pendingPress = this.#unsent;
      this.#unsent = null;
    }
    if (positionOnly) {
      if (args.pressId) this.#interruptedSeek = args.pressId;
    } else if (typeof via === 'object') {
      this.#pendingPress = via;
    } else {
      this.#interruptedSeek = undefined;
      // A title change or a guarded reversal cannot be replayed as a fresh press.
      const eligible =
        args.afterSeq === undefined &&
        args.replaySeq === undefined &&
        source.mediaId === args.mediaId;
      this.#pendingPress = eligible
        ? {
            playing: args.playing,
            at: pressedAt,
            source,
            pressId: args.pressId,
            previousSeq: undefined,
            controlSeq,
          }
        : null;
    }
    const press = this.#pendingPress;
    // Offline presses go straight to the reconnect checks. A delayed live
    // press can also outlast a transfer, even without a socket closing.
    if (via === 'tab' && this.#admitted === link && this.#pace.wait > 0) {
      await new Promise((resolve) => setTimeout(resolve, this.#pace.wait));
      if (version !== this.#intentVersion || link !== this.#link) return;
      if (controlSeq !== this.#controlSeq) {
        this.#pendingPress = null;
        this.#interruptedSeek = undefined;
        return this.#steer(false, undefined, false, args.pressId);
      }
      args = { ...args, replayControlSeq: args.replayControlSeq ?? controlSeq };
    }
    if (this.#admitted === link) this.#pace.count();
    const reply =
      this.#admitted === link
        ? await link.send('intent', { ...args, source })
        : ({ ok: false, code: 'N04' } as const);
    if (link !== this.#link) return;
    if (!reply.ok && (reply.code === 'N04' || reply.code === 'N02')) {
      if (version === this.#intentVersion && this.#pendingPress === press && press) {
        this.#unsent = press;
        this.#pendingPress = null;
      }
      return;
    }
    // A reply may arrive after a newer control, or after the drop moved
    // this press to the replay queue. Only retire the same press.
    if (this.#pendingPress === press) this.#pendingPress = null;
    if (press && this.#unsent === press) this.#unsent = null;
    if (version === this.#intentVersion && positionOnly) this.#interruptedSeek = undefined;
    const retryingTitle = args.replaySeq !== undefined && source.mediaId !== args.mediaId;
    if (reply.ok) {
      if (args.pressId) this.#answered = { pressId: args.pressId, seq: reply.value.timeline.seq };
      if (
        retryingTitle &&
        args.mediaId === reply.value.timeline.mediaId &&
        watchingAlone(reply.value)
      )
        this.tab.confirmedTitle(reply.value);
      await this.#show(reply.value);
      if (args.mediaId !== reply.value.timeline.mediaId) {
        if (retryingTitle) {
          if (version === this.#intentVersion && this.tab.retryDeclined(args.mediaId))
            await this.#steer();
        } else await this.#steer(true);
      }
    }
    // A native press moved the player, so restore it. The lobby needs a
    // refusal it can show if control changed since its last status check.
    else if (reply.code === 'J12') {
      if (via === 'remote') throw new WatchSeshError(reply.code);
      if (
        retryingTitle &&
        (version !== this.#intentVersion || !this.tab.retryDeclined(args.mediaId))
      )
        return;
      await this.#steer();
    }
  }

  /** Passes on a play or pause pressed while the link was down, from where the player is now. */
  async #sendUnsent(link: RoomLink): Promise<string | undefined> {
    const unsent = this.#unsent;
    if (!unsent || !link.open) return undefined;
    const { tabId, room, membership } = await readSesh();
    if (this.#unsent !== unsent || this.#admitted !== link) return undefined;
    // Every discarded replay releases only its matching player receipt.
    // A retry or a superseding press still owns its own acknowledgement.
    if (
      !room ||
      !membership ||
      tabId === null ||
      Date.now() - unsent.at > PRESS_KEPT_FOR ||
      !matchesPlaybackSource(room, unsent.source) ||
      unsent.controlSeq !== (room.controlSeq ?? 0) ||
      !this.#followFor(room, membership.memberId).mayControl
    ) {
      this.#unsent = null;
      return unsent.pressId;
    }
    const state = await this.tab.read(tabId);
    const current = await readSesh();
    // A tab replacement, newer press or another drop can race the read.
    // Keep the original timestamp if another connection must retry.
    if (this.#unsent !== unsent || this.#admitted !== link || !link.open) return undefined;
    this.#unsent = null;
    const line = room.timeline;
    if (
      current.tabId !== tabId ||
      current.membership?.memberId !== membership.memberId ||
      current.room?.rev !== room.rev ||
      Date.now() - unsent.at > PRESS_KEPT_FOR ||
      !state ||
      state.service !== room.service ||
      state.mediaId !== line.mediaId ||
      state.playing !== unsent.playing ||
      state.playing === (line.rate === 1) ||
      this.#heardSeq > line.seq ||
      line.hold
    )
      return unsent.pressId;
    // Another viewer sought while disconnected. Honor the press at the
    // room's new position instead of undoing the seek with the old decoder.
    const rebase =
      unsent.previousSeq !== undefined &&
      line.seq > unsent.previousSeq &&
      line.by !== null &&
      line.by !== membership.memberId;
    const at = link.clock.now();
    await this.intent(
      {
        ...state,
        ...(rebase && { pos: positionAt(line, Math.max(at, line.at)) }),
        source: unsent.source,
        replaySeq: line.seq,
        replayControlSeq: room.controlSeq ?? 0,
        // PlayerSync uses this receipt to send a reversal made during the replay.
        ...(unsent.pressId && { pressId: unsent.pressId }),
        rolling: state.playing && !rebase,
        at,
      },
      unsent,
    );
    return undefined;
  }

  /** The tab's player is ready on media the room isn't playing. */
  async arrived(
    state: PlayerState & Pick<ArgsOf<'intent'>, 'source' | 'replaySeq' | 'replayControlSeq'>,
  ): Promise<void> {
    const { room, membership, tabId } = await readSesh();
    if (
      !room ||
      !membership ||
      state.service !== room.service ||
      state.mediaId === room.timeline.mediaId ||
      (state.source && !matchesPlaybackSource(room, state.source)) ||
      !this.tab.chose(state)
    ) {
      return;
    }
    const follow = this.#followFor(room, membership.memberId);
    if (!follow.mayControl) {
      if (state.replaySeq === undefined) return this.#steer(true);
      if (this.tab.retryDeclined(state.mediaId)) await this.#steer();
      return;
    }
    const source = state.source ?? playbackSource(room);
    // A one-shot retry already carries its admission guards. Never turn it
    // into a new offer on another disconnect.
    const choice =
      tabId === null || state.replaySeq !== undefined
        ? null
        : { tabId, source, mediaId: state.mediaId, controlSeq: room.controlSeq ?? 0 };
    this.#arrival = choice;
    await this.intent({
      ...state,
      source,
      rolling: state.playing,
      at: Date.now() + follow.offset,
    });
    if (this.#admitted && this.#arrival === choice) this.#arrival = null;
  }

  wait(wait: Wait | null): Promise<void> {
    return this.#reportWait(wait, 'player');
  }

  async #reportWait(wait: Wait | null, source: 'player' | 'departure' | 'rejoin'): Promise<void> {
    const version = ++this.#waitVersion;
    if (source !== 'rejoin') {
      this.#wait = wait;
      void rememberWait(wait);
    }
    const link = this.#link;
    if (!link) return;
    const current = () => version === this.#waitVersion && link === this.#admitted && link.open;
    const reply = await link.send('wait', { wait });
    if (
      !reply.ok &&
      (reply.code === 'S02' || reply.code === 'N02' || reply.code === 'N05') &&
      current()
    ) {
      if (source === 'player') throw new WatchSeshError(reply.code);
      // Only the background sees failures of a departure clear or a replay
      // on rejoin. Retry once while this report still owns the same seat.
      await new Promise((resolve) => setTimeout(resolve, WAIT_RETRY_AFTER));
      if (current()) await link.send('wait', { wait });
    }
  }

  async ready(seq: number): Promise<void> {
    await this.#link?.send('ready', { seq });
  }

  async stopped(reason: StreamStop): Promise<void> {
    await this.#link?.send('stopped', { reason });
  }

  // --- from the popup, the chat and the website ------------------------------

  profile(profile: ArgsOf<'profile'>): Promise<void> {
    return this.#run(async () => {
      const room = await this.#require('profile', profile);
      await saveName(profile.name);
      await savedAvatar.setValue(profile.avatar);
      if (profile.avatarColor !== undefined) await savedAvatarColor.setValue(profile.avatarColor);
      await this.#show(room);
    });
  }

  /** The viewer is off the show (a profile picker, a sign-in, browsing) and wants it back. */
  async backToShow(): Promise<void> {
    const { tabId } = await readSesh();
    if (tabId !== null) await this.#steer(true, tabId);
  }

  async chat({ code, memberId, text, replyTo }: ChatSubmission): Promise<void> {
    const link = this.#link;
    const { membership } = await readSesh();
    if (!link?.open || link !== this.#admitted) throw new WatchSeshError('N04');
    if (
      link !== this.#link ||
      link.code !== code ||
      membership?.code !== code ||
      membership.memberId !== memberId
    )
      throw new WatchSeshError('J09');
    await this.#require('chat', { text, ...(replyTo ? { replyTo } : {}) });
  }

  async password(password: string | null): Promise<void> {
    await this.#require('password', { password });
  }

  async remove(memberId: string): Promise<void> {
    await this.#require('remove', { memberId });
  }

  async control(control: Control): Promise<void> {
    await this.#require('control', { control });
  }

  async continuePastAds(seq: number): Promise<void> {
    await this.#require('continue', { seq });
  }

  /** Relative skips need the preceding result. Never block a join or a native press. */
  async remote(press: RemotePress, expectedCode: string): Promise<void> {
    const lobby = this.#lobby;
    const next = this.#remote(press, expectedCode, lobby);
    lobby.tail = next;
    try {
      await next;
    } finally {
      if (lobby.tail === next) lobby.tail = null;
    }
  }

  async #remote(press: RemotePress, expectedCode: string, lobby: LobbyQueue): Promise<void> {
    const link = this.#link;
    const previous = lobby.tail;
    const initial = await readSesh();
    if (previous) await previous;
    const { room, membership } = previous ? await readSesh() : initial;
    if (lobby !== this.#lobby) return;
    if (!room || !link?.open) throw new WatchSeshError('P03');
    if (
      link !== this.#link ||
      link.code !== expectedCode ||
      room.code !== expectedCode ||
      membership?.code !== expectedCode
    )
      throw new WatchSeshError('J09');
    // A delayed click needs uninterrupted control of the same visit to this title.
    if (
      previous &&
      (!initial.room ||
        (initial.room.controlSeq ?? 0) !== (room.controlSeq ?? 0) ||
        !matchesPlaybackSource(room, playbackSource(initial.room)))
    )
      return;
    const line = room.timeline;
    const at = link.clock.now();
    // The lobby has no rolling decoder. A pending start stays at its target.
    const pending = waitsForStart(line, at);
    const pos = pending ? line.pos : positionAt(line, at);
    const step = press === 'back' ? -SKIP_SEC : press === 'forward' ? SKIP_SEC : 0;
    if (step && this.#admitted !== link) throw new WatchSeshError('N04');
    await this.intent(
      {
        ...(step !== 0 && { positionOnly: true }),
        mediaId: line.mediaId,
        source: playbackSource(room),
        pos: Math.max(0, pos + step),
        ...(pending && press === 'pause' && { replaySeq: line.seq }),
        ...(previous && { replayControlSeq: room.controlSeq ?? 0 }),
        // Seeking during an ad, buffering or a cue keeps the pending start.
        playing: press === 'play' || (press !== 'pause' && (line.rate === 1 || line.hold)),
        rolling: false,
        at,
      },
      'remote',
    );
  }

  /** Called every few seconds: keeps the socket (and the worker) awake, and the clock fresh. */
  async pulse(): Promise<void> {
    // A worker may wake while offline. A failed admission check must not leave
    // a saved membership permanently disconnected until the next reload.
    if (!this.#link) await this.resume();
    const link = this.#link;
    if (!link?.open) return;
    link.keepAlive();
    if (this.#admitted !== link) return;
    // A wall-clock correction or sleep can separate the two clocks. Get
    // fresh room time instead of assuming which clock kept running.
    const wall = Date.now();
    const steady = performance.now();
    const last = this.#lastSample;
    if (last.pending) return;
    const elapsed = wall - last.wall;
    const shift = elapsed - (steady - last.steady);
    if (last.retryAt !== undefined) {
      if (steady < last.retryAt) return;
    } else if (elapsed < RESAMPLE_EVERY && Math.abs(shift) < CLOCK_STEP_MS) return;

    const attempt = { wall, steady, pending: true };
    this.#lastSample = attempt;
    let roundTrip: number | null = null;
    try {
      await link.syncClock();
      roundTrip = link.clock.roundTrip;
    } catch {
      // Treat a failed sample like an unanswered one. Keep the last known offset.
    }
    // Rejoining may already have established a fresher clock on the same link.
    if (this.#lastSample !== attempt) return;
    this.#lastSample = { wall, steady };
    if (this.#admitted !== link) return;
    if (roundTrip === null) {
      // One retry on a later heartbeat, then return to the normal cadence.
      if (last.retryAt === undefined)
        this.#lastSample.retryAt = performance.now() + SAMPLE_RETRY_AFTER;
      return;
    }
    await link.send('measure', { roundTrip });
    await this.#steer();
  }

  // --- the link ------------------------------------------------------------------

  #connect(code: string, resuming = false): RoomLink {
    // A join reply can arrive well before tab selection and storage finish. Keep
    // subsequent events in wire order behind that admission, including a reopen.
    // RoomLink still settles request replies immediately, outside this queue.
    const enqueue = (work: () => Promise<void>) => {
      if (this.#link !== link) return;
      void this.#run(async () => {
        if (this.#link === link) await work();
      });
    };
    // Batch only adjacent chat frames that are still waiting their turn.
    // Any intervening operation changes the queue tail and starts a new batch.
    let pending: { tail: Promise<unknown>; lines: ChatLine[] } | null = null;
    let firstOpen = !resuming;
    let generation = 0;
    const link: RoomLink = new RoomLink(code, {
      opened: () => {
        const current = ++generation;
        if (firstOpen) {
          firstOpen = false;
          return;
        }
        if (this.#admitted === link) this.#admitted = null;
        enqueue(async () => {
          // A previous attempt waiting on storage can have joined this socket already.
          if (current === generation && this.#admitted !== link) await this.#rejoin(link);
        });
      },
      dropped: () => {
        generation++;
        if (this.#admitted === link) this.#admitted = null;
        if (this.#link === link) {
          this.#lobby = { tail: null };
          // A paced command must never wake up on a different connection.
          this.#intentVersion++;
          if (this.#pendingPress) this.#unsent = this.#pendingPress;
          this.#pendingPress = null;
        }
        if (!firstOpen)
          enqueue(async () => {
            if (this.#admitted !== link)
              await updateSesh((state) => ({ ...state, link: 'reconnecting' }));
          });
      },
      refused: (why) => enqueue(() => this.#end(why)),
      event: (event) => {
        if (link !== this.#link) return;
        if (event.ev === 'chat') {
          if (pending?.tail === this.#queue && pending.lines.length < CHAT_LIMIT) {
            pending.lines.push(event.line);
            return;
          }
          const lines = [event.line];
          enqueue(async () => {
            if (pending?.lines === lines) pending = null;
            const { membership } = await readSesh();
            if (membership) await appendChatLines(membership.code, lines);
          });
          pending = { tail: this.#queue, lines };
          return;
        }
        if (event.ev === 'room') this.#heardSeq = event.room.timeline.seq;
        if (event.ev === 'timeline') this.#heardSeq = event.timeline.seq;
        enqueue(() => this.#hear(event));
      },
    });
    return link;
  }

  async #rejoin(link: RoomLink): Promise<void> {
    const { membership } = await readSesh();
    if (!membership || this.#link !== link || !link.open) return;
    try {
      await this.#enter(link, membership.token);
      this.#rejoinFailures = 0;
    } catch (error) {
      const code = error instanceof WatchSeshError ? error.code : 'S01';
      // The sesh is gone, or kept no spot for this browser.
      if (code === 'J01' || code === 'J08') await this.#end('J08');
      else if (code === 'J02' || code === 'J09') {
        // Away too long to keep a spot while the sesh went on: offer it back.
        await this.#end('J09', rejoinOffer((await readSesh()).room, 'dropped'));
      } else if (!link.open) {
        // The socket dropped mid-join and is already reconnecting; that brings
        // the next try, and dropping it again here would only slow it down.
      } else if (++this.#rejoinFailures >= REJOIN_TRIES) {
        // Still failing: stop reconnecting (each try counts against this
        // network's connection limit) and offer the sesh back instead.
        await this.#end(code, rejoinOffer((await readSesh()).room, 'dropped'));
      } else link.restart();
    }
  }

  /** Re-sample the current episode. The original position may be many seconds old. */
  async #resumeTitle(): Promise<ArgsOf<'join'>['resumeTitle']> {
    const choice = this.#arrival;
    if (!choice) return;
    const player = await this.tab.read(choice.tabId, choice.mediaId);
    const { room, tabId } = await readSesh();
    if (
      !room ||
      choice !== this.#arrival ||
      tabId !== choice.tabId ||
      !player ||
      player.service !== room.service ||
      player.mediaId !== choice.mediaId ||
      !matchesPlaybackSource(room, choice.source) ||
      choice.controlSeq !== (room.controlSeq ?? 0)
    )
      return;
    return {
      source: choice.source,
      controlSeq: choice.controlSeq,
      mediaId: player.mediaId,
      title: player.title,
      pos: player.pos,
      playing: player.playing,
    };
  }

  /** Joins (or rejoins with `token`) on an open link; a first join picks its tab with `tabFor`. */
  async #enter(
    link: RoomLink,
    token: string | null,
    tabFor?: TabFor,
    password?: string,
  ): Promise<void> {
    const [storedName, avatar, avatarColor, resumeTitle] = await Promise.all([
      savedName.getValue(),
      savedAvatar.getValue(),
      savedAvatarColor.getValue(),
      token && this.#arrival ? this.#resumeTitle() : undefined,
    ]);
    const name = storedName ?? '';
    const sentAt = Date.now();
    const reply = await link.send('join', {
      code: link.code,
      name,
      ...(password ? { password } : {}),
      avatar,
      avatarColor,
      ...(token ? { token } : {}),
      ...(resumeTitle && { resumeTitle }),
    });
    if (!reply.ok) throw new WatchSeshError(reply.code);
    this.#waitVersion++; // Joining resets the wait, even on a reused link.
    if (link.open) {
      const moved = this.#arrival;
      this.#admitted = link;
      this.#arrival = null;
      if (token) {
        // An ad can hide the content clock. Only offer it later if the host
        // can reject a newly joined peer even without a timeline change.
        const { room, resumedTitle, canRetryTitle } = reply.value;
        const retry =
          canRetryTitle &&
          !resumeTitle &&
          moved &&
          moved.controlSeq === (room.controlSeq ?? 0) &&
          matchesPlaybackSource(room, moved.source);
        this.tab.rejoined(resumedTitle || retry ? room : undefined);
      }
    }
    const { memberId, photos, timing } = reply.value;
    // Older servers still answer a dedicated time request during a rolling update.
    if (timing) {
      link.clock.reset();
      link.clock.observe(timing.sent, sentAt, Date.now(), timing.received);
    }
    const clocked = timing && link.clock.roundTrip !== null ? undefined : link.syncClock(1);
    // The tab can still be opening when the time request settles.
    void clocked?.catch(() => undefined);
    const room = withPhotos(reply.value.room, (id) => photos[id]);
    const tabId = tabFor ? await tabFor(room.service, room.timeline.mediaId) : null;
    const before = await readSesh();
    const rejoined = before.membership?.memberId === memberId && before.room?.code === room.code;
    await startChatLog(room.code);
    await mergeChatLines(room.code, reply.value.chat);
    // Keep the timeline from before the first rejoin with this press. The new
    // snapshot can outlive the socket even if the tab read or replay fails.
    if (rejoined && this.#unsent) this.#unsent.previousSeq ??= before.room?.timeline.seq;
    await updateSesh((state) => ({
      ...state,
      link: 'live',
      ...(tabId === null ? {} : { tabId }),
      membership: { code: room.code, memberId, token: reply.value.token },
      // An intent reply can advance playback while the chat log is restoring.
      room:
        rejoined && state.room?.code === room.code && state.room.rev > room.rev
          ? withPhotos(state.room, (id) => photos[id])
          : room,
      notice: null,
      ended: null,
      rejoin: null,
    }));
    this.#note(
      room.code,
      rejoined && before.room
        ? describeRoomChange(before.room, room, memberId, true)
        : ['You joined. Say hi!'],
    );
    // A tab that still has to load the show starts loading now; the timeline
    // follows once the clock is known.
    await this.#steer(false, tabId ?? undefined, true);
    // Joining resets this player's wait. Check the tab before replaying one
    // saved by a suspended background: the viewer could have left the site.
    if (this.#wait && this.#admitted === link)
      void this.#reportWait(this.#wait, 'rejoin').catch(() => undefined);
    await clocked;
    if (this.#admitted !== link) return;
    this.#lastSample = { wall: Date.now(), steady: performance.now() };
    const roundTrip = link.clock.roundTrip;
    // Applying the room timeline can immediately reverse a local press. Check
    // the player first, preserving the existing expiry, source and control guards.
    const declinedPressId = token ? await this.#sendUnsent(link) : undefined;
    if (this.#admitted !== link) return;
    const receipt = this.#interruptedSeek ?? declinedPressId;
    this.#interruptedSeek = undefined;
    await this.#steer(false, undefined, false, receipt);
    if (roundTrip !== null && link.open)
      void link.send('measure', { roundTrip }).catch(() => undefined);
  }

  async #hear(event: Exclude<RoomEvent, { ev: 'chat' }>): Promise<void> {
    const { membership, room } = await readSesh();
    if (!membership) return;
    switch (event.ev) {
      case 'room':
        return this.#show(event.room);
      case 'timeline':
        return this.#take((current) =>
          current && current.rev < event.rev
            ? { ...current, rev: event.rev, timeline: event.timeline }
            : null,
        );
      case 'photos':
        return updateSesh((state) =>
          state.room?.code === membership.code
            ? { ...state, room: setPhotos(state.room, event.photos) }
            : state,
        );
      case 'stopped':
        if (!room) return;
        return this.#note(membership.code, [
          describeStreamStop(
            event.member.id === membership.memberId ? null : event.member.name,
            event.reason,
            room,
          ),
        ]);
      case 'removed':
        return this.#end('J14');
      case 'closed':
        return this.#end('J08');
    }
  }

  /** Takes a newer room view, keeping the photos this browser already has. */
  #show(room: RoomView): Promise<void> {
    return this.#take((current) =>
      current && current.rev >= room.rev ? null : withPhotos(room, (id) => photoIn(current, id)),
    );
  }

  /**
   * Stores the room view `next` makes from the current one (null: keep it), says
   * what changed, and steers the tab.
   */
  async #take(next: (current: RoomView | null) => RoomView | null): Promise<void> {
    let before: SeshState | null = null;
    let room: RoomView | null = null;
    await updateSesh((state) => {
      const code = state.membership?.code;
      const taken = next(state.room?.code === code ? state.room : null);
      if (!taken || taken.code !== code) return state;
      before = state;
      room = taken;
      return { ...state, room };
    });
    const was = before as SeshState | null;
    const now = room as RoomView | null;
    if (!was?.membership || !now) return;
    // A slow or failed activity write must not keep the player on the old timeline.
    if (was.room) this.#note(now.code, describeRoomChange(was.room, now, was.membership.memberId));
    await this.#steer();
  }

  /**
   * Adds activity to the chat at the room's time. This computer's own clock can
   * be minutes off, which would misplace it among the messages after a rejoin.
   */
  #note(code: string, lines: string[]): void {
    // The chat log queues writes in their original order. The room can continue
    // handling playback events and commands while the note is being saved.
    void appendActivity(code, lines, this.#link?.clock.now()).catch(() => undefined);
  }

  #followFor(room: RoomView, me: string): Follow {
    const line = room.timeline;
    const answered = this.#answered;
    // A later change can replace the line that carried the receipt before the
    // tab has seen it. Its player must not keep waiting for that one.
    const passed = answered && line.seq >= answered.seq && line.pressId !== answered.pressId;
    return {
      service: room.service,
      line,
      ...(passed && { declinedPressId: answered.pressId }),
      source: playbackSource(room),
      offset: this.#link?.clock.offset ?? 0,
      mayControl: room.control === 'everyone' || room.hostId === me,
      alone: watchingAlone(room),
    };
  }

  /** A fresh content script asks for the current timeline once its listeners exist. */
  async pageLoaded(tabId: number): Promise<void> {
    await this.#steer(false, tabId);
  }

  /** `openOnly`: only start loading the room's media in the tab, without following it yet. */
  async #steer(
    back = false,
    expectedTab?: number,
    openOnly = false,
    declinedPressId?: string,
  ): Promise<void> {
    const link = this.#link;
    const { room, membership, tabId } = await readSesh();
    if (!link || link !== this.#link || !room || !membership || membership.code !== link.code)
      return;
    if (expectedTab !== undefined && expectedTab !== tabId) return;
    this.#controlSeq = room.controlSeq ?? 0;
    const follow = this.#followFor(room, membership.memberId);
    if (back) await this.tab.steerBack(room, follow, expectedTab);
    else {
      const target = declinedPressId ? { ...follow, declinedPressId } : follow;
      await this.tab.follow(room, target, openOnly, openOnly ? expectedTab : undefined);
    }
  }

  async #require<Name extends 'chat' | 'continue' | 'control' | 'profile' | 'remove' | 'password'>(
    op: Name,
    args: ArgsOf<Name>,
  ): Promise<ReplyOf<Name>> {
    const link = this.#link;
    if (!link?.open) throw new WatchSeshError('N04');
    const reply = await link.send(op, args);
    if (!reply.ok) throw new WatchSeshError(reply.code);
    return reply.value;
  }

  async #end(why: ErrorCode | null, rejoin: Rejoin | null = null): Promise<void> {
    this.#link?.close();
    this.#link = null;
    this.#arrival = null;
    this.#admitted = null;
    this.#heardSeq = 0;
    this.#controlSeq = 0;
    this.#lobby = { tail: null };
    this.#wait = undefined;
    void rememberWait(null);
    this.#unsent = null;
    this.#answered = null;
    this.#pendingPress = null;
    this.#interruptedSeek = undefined;
    this.#rejoinFailures = 0;
    const { tabId } = await readSesh();
    await this.tab.stop(tabId);
    await updateSesh(() => endedState(why, rejoin));
    // Rejoining the same sesh picks the conversation up where it was.
    if (!rejoin) await clearChatLog();
  }

  #run<T>(work: () => Promise<T>): Promise<T> {
    const revision = hostRevision();
    const guarded = () => {
      if (revision !== hostRevision()) throw new WatchSeshError('E01');
      return work();
    };
    const next = this.#queue.then(guarded, guarded);
    this.#queue = next.catch(() => undefined);
    return next;
  }
}
