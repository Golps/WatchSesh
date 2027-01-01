import { isPhoto, type Avatar, type AvatarColor } from './profile';
import { cleanName, cleanTitle } from './text';
import { clampPosition, positionAt, reanchor, waitsForStart, type Timeline } from './timeline';
import type { ServiceId } from './services';
import type { CallTrack, Control, MemberCall, RoomView, Wait } from './wire';

// ---------------------------------------------------------------------------
// The room's rules, as a pure reducer. The server feeds every event through
// `step` and stores what comes back; nothing else changes a room. Each rule is
// therefore a plain function of (room, input, time) and is tested as one.
// ---------------------------------------------------------------------------

/** Includes the host. Website lobby viewers have their own connection limit. */
export const PLAYER_LIMIT = 10;

/** How long rooms stay open. No room outlives LIFETIME, however busy. */
export const OPEN_FOR = {
  /** A new room, until its first player arrives. */
  lobby: 30 * 60_000,
  /** After any activity. */
  idle: 6 * 60 * 60_000,
  /** After the last player leaves. */
  empty: 2 * 60_000,
} as const;
export const LIFETIME = 12 * 60 * 60_000;

/** A lost connection keeps its member (and their spot) this long. */
export const RECONNECT_GRACE = 60_000;
/** Gone this long, a member has dropped out: the chat says so, and a lone watcher holds. */
export const DROP_OUT_AFTER = 10_000;

/** The longest one player may hold everyone, by reason. */
export const WAIT_LIMIT: Readonly<Record<Wait, number>> = { buffering: 20_000, ad: 300_000 };

/** A rejoining player repeats a wait it is still in within this long. */
export const WAIT_REPEAT_WINDOW = 5_000;

/** Netflix may fire a pause right before it shows a stopped-stream screen. */
export const STOP_PAUSE_WINDOW = 3_000;

/** Observation times further than this from the room's clock are not trusted. */
export const CLOCK_TRUST = 5_000;

// Scheduled starts leave time for the slowest player to hear about the start.
// Round trips come from the players' clock samples; this stands in until then.
export const START_LEAD = { min: 250, max: 1_500 } as const;
const ASSUMED_ROUND_TRIP = 200;
/** Further apart than this, players must seek before a start. */
const SAME_SPOT_SEC = 1.5;
/**
 * A start that needs a seek first cues: everyone pauses at the start point,
 * seeks there, and says when they're ready, and the start is scheduled once
 * all are (or after this long, so one slow player can't stall everyone). A new
 * episode has to load its player first, which takes longer than a seek.
 */
export const CUE_LIMIT = { seek: 3_000, media: 10_000 } as const;
/** Round-trip changes smaller than this aren't worth storing. */
const ROUND_TRIP_STEP = 20;

export type Member = {
  readonly id: string;
  readonly name: string;
  readonly avatar?: Avatar | null;
  readonly avatarColor?: AvatarColor | null;
  readonly joinedAt: number;
  /** SHA-256 of the member's current resume token. */
  readonly key: string;
  /**
   * SHA-256 of the token this member last rejoined with. A rejoin's answer can
   * be lost with the connection, leaving the browser holding only that token,
   * so it keeps working until the next rejoin.
   */
  readonly prevKey?: string | null;
  /** When the connection was lost; null while connected. */
  readonly goneSince: number | null;
  readonly dropped: boolean;
  readonly wait: Wait | null;
  readonly waitSince: number | null;
  /** Start of an uninterrupted wait across reason changes, absent in older rooms. */
  readonly waitStartedAt?: number | null;
  /** This wait outlasted its limit; the player can't hold again until it recovers. */
  readonly waitSpent: boolean;
  /**
   * The connection was lost during a spent wait. Until this time the first wait
   * reported is that same one. Absent in older rooms.
   */
  readonly waitSpentUntil?: number | null;
  readonly call: MemberCall | null;
  /** Best measured round trip to the room, ms. */
  readonly roundTrip: number | null;
};

/** A start waiting for players to seek to it. */
export type Cue = {
  /** The timeline change being cued; a ready for any other is stale. */
  readonly seq: number;
  readonly until: number;
  /** Members who have reached the start point. */
  readonly ready: readonly string[];
};

export type Room = {
  readonly code: string;
  readonly service: ServiceId;
  readonly createdAt: number;
  readonly closesAt: number;
  readonly control: Control;
  /** Changes whenever queued playback commands lose permission, even without a new timeline. */
  readonly controlSeq?: number;
  readonly timeline: Timeline;
  /** In join order, so the first is the host. */
  readonly members: readonly Member[];
  readonly cue: Cue | null;
  /**
   * The deadline of a cue that a pause interrupted. Until then players may still
   * be seeking, and a paused one doesn't say when it's there. Absent in older rooms.
   */
  readonly settleBy?: number | null;
};

/** The room and visit to a title in which a player observed a gesture or chose a new title. */
export type PlaybackSource = {
  readonly code: string;
  readonly mediaId: string;
  readonly since: number;
};

export function playbackSource(room: Pick<Room, 'code' | 'timeline'>): PlaybackSource {
  return { code: room.code, mediaId: room.timeline.mediaId, since: room.timeline.mediaSince ?? 0 };
}

export function matchesPlaybackSource(
  room: Pick<Room, 'code' | 'timeline'>,
  source: PlaybackSource,
): boolean {
  return (
    room.code === source.code &&
    room.timeline.mediaId === source.mediaId &&
    (room.timeline.mediaSince ?? 0) === source.since
  );
}

export type Intent = {
  readonly pressId?: string | undefined;
  /** A queued follow-up applies only to this member's exact previous revision. */
  readonly afterSeq?: number | undefined;
  /** A reconnect replay must still match the timeline the player checked on rejoin. */
  readonly replaySeq?: number | undefined;
  readonly replayControlSeq?: number | undefined;
  /** On navigation this identifies the title being left; on a player command it identifies its target. */
  readonly source?: PlaybackSource | undefined;
  readonly mediaId: string;
  readonly title?: string | undefined;
  readonly pos: number;
  readonly playing: boolean;
  /**
   * The sender's own player is already running (they pressed play or seeked
   * while playing). The start is then projected to where that player will be.
   * False when someone asks the room to start from `pos` (a remote control).
   */
  readonly rolling: boolean;
  /** Room-clock time at which `pos` was observed. */
  readonly at: number;
};

export type RoomInput =
  | {
      readonly kind: 'join';
      readonly id: string;
      readonly name: string;
      readonly key: string;
      /** SHA-256 of the token a rejoining member proved itself with. */
      readonly usedKey?: string;
      readonly avatar?: Avatar | null;
      readonly avatarColor?: AvatarColor | null;
    }
  | {
      readonly kind: 'profile';
      readonly id: string;
      readonly name: string;
      readonly avatar: Avatar | null;
      readonly avatarColor?: AvatarColor | null;
    }
  | { readonly kind: 'leave'; readonly id: string }
  | { readonly kind: 'lost'; readonly id: string }
  | { readonly kind: 'lostMany'; readonly ids: readonly string[] }
  | { readonly kind: 'intent'; readonly id: string; readonly intent: Intent }
  | { readonly kind: 'wait'; readonly id: string; readonly wait: Wait | null }
  | { readonly kind: 'measure'; readonly id: string; readonly roundTrip: number }
  | { readonly kind: 'ready'; readonly id: string; readonly seq: number }
  | { readonly kind: 'continue'; readonly id: string; readonly seq: number }
  | { readonly kind: 'control'; readonly control: Control }
  | { readonly kind: 'call'; readonly id: string; readonly call: MemberCall | null }
  | { readonly kind: 'stopped'; readonly id: string }
  | { readonly kind: 'tick' };

export type NewRoom = {
  readonly service: ServiceId;
  readonly mediaId: string;
  readonly title: string;
  readonly pos: number;
  readonly playing: boolean;
  readonly control: Control;
};

export function openRoom(code: string, setup: NewRoom, now: number): Room {
  return {
    code,
    service: setup.service,
    createdAt: now,
    closesAt: now + OPEN_FOR.lobby,
    control: setup.control,
    timeline: {
      seq: 1,
      mediaId: setup.mediaId,
      title: cleanTitle(setup.title),
      pos: clampPosition(setup.pos),
      at: now,
      rate: setup.playing ? 1 : 0,
      hold: false,
      by: null,
    },
    members: [],
    cue: null,
  };
}

/** Applies one event. Returns the same object when nothing changed. */
export function step(room: Room, input: RoomInput, now: number): Room {
  const next = applyInput(room, input, now);
  if (next === room) return room;
  // A queued press cannot survive losing and regaining permission. A host
  // handoff can do that even when nobody changes the control setting.
  const handoff =
    next.control === 'host' && room.members !== next.members && hostOf(room) !== hostOf(next);
  if (!handoff && room.control === next.control) return next;
  const controlSeq = (room.controlSeq ?? 0) + 1;
  if (!next.timeline.pressId) return { ...next, controlSeq };
  const timeline = { ...next.timeline };
  delete timeline.pressId;
  return { ...next, timeline, controlSeq };
}

function applyInput(room: Room, input: RoomInput, now: number): Room {
  switch (input.kind) {
    case 'join':
      return join(
        room,
        input.id,
        input.name,
        input.key,
        now,
        input.avatar,
        input.avatarColor,
        input.usedKey,
      );
    case 'profile':
      return profile(room, input.id, input.name, input.avatar, input.avatarColor);
    case 'leave':
      return withoutMember(room, input.id, now);
    case 'lost':
      return lost(room, [input.id], now);
    case 'lostMany':
      return lost(room, input.ids, now);
    case 'intent':
      return intent(room, input.id, input.intent, now);
    case 'wait':
      return wait(room, input.id, input.wait, now);
    case 'measure':
      return measure(room, input.id, input.roundTrip);
    case 'ready':
      return cueReady(room, input.id, input.seq, now);
    case 'continue':
      return continuePastAds(room, input.id, input.seq, now);
    case 'control':
      return room.control === input.control ? room : { ...room, control: input.control };
    case 'call':
      return sameCall(member(room, input.id)?.call ?? null, input.call)
        ? room
        : updateMember(room, input.id, (each) => ({ ...each, call: input.call }));
    case 'stopped':
      return undoStopPause(room, input.id, now);
    case 'tick':
      return stayOpen(expireCue(expireWaits(settleGone(room, now), now), now), now);
  }
}

export function member(room: Room, id: string): Member | undefined {
  return room.members.find((candidate) => candidate.id === id);
}

export function memberByKey(room: Room, key: string): Member | undefined {
  return (
    room.members.find((candidate) => candidate.key === key) ??
    room.members.find((candidate) => candidate.prevKey === key)
  );
}

/**
 * Whether the room has run out of time. A room people are connected to stays
 * open past its idle time (a long film or a live stream needs no pressing),
 * though never past LIFETIME.
 */
export function isOver(room: Room, now: number): boolean {
  if (room.closesAt > now) return false;
  return now >= room.createdAt + LIFETIME || !room.members.some((each) => each.goneSince === null);
}

/**
 * The earliest member still here. A host who drops out hands control to the
 * next connected member until they're back, so nobody is stuck for the minute
 * their spot is kept.
 */
export function hostOf(room: Pick<Room, 'members'>): string | null {
  return (room.members.find((each) => !each.dropped) ?? room.members[0])?.id ?? null;
}

/** Whether `id` may play, pause, seek or change what's on. */
export function mayControl(room: Room, id: string): boolean {
  return room.control === 'everyone' || hostOf(room) === id;
}

/** The next time `step(room, { kind: 'tick' })` has work to do, or the close time. */
export function nextDeadline(room: Room): number {
  let next = room.cue ? Math.min(room.closesAt, room.cue.until) : room.closesAt;
  for (const each of room.members) {
    if (each.goneSince !== null) {
      next = Math.min(next, each.goneSince + RECONNECT_GRACE);
      if (!each.dropped) next = Math.min(next, each.goneSince + DROP_OUT_AFTER);
    }
    if (each.wait !== null && each.waitSince !== null) {
      next = Math.min(next, each.waitSince + WAIT_LIMIT[each.wait]);
    }
  }
  return next;
}

/**
 * What everyone in the sesh, and the website lobby, sees. Photos are left out:
 * they travel once, with a join and in a `photos` event when one changes, so
 * play, pause and seek updates stay small.
 */
export function viewOf(room: Room, rev: number, now: number): RoomView {
  return {
    rev,
    code: room.code,
    service: room.service,
    createdAt: room.createdAt,
    control: room.control,
    ...(room.controlSeq !== undefined && { controlSeq: room.controlSeq }),
    hostId: hostOf(room),
    playerLimit: PLAYER_LIMIT,
    canContinue: true,
    members: room.members.map((each) => ({
      id: each.id,
      name: each.name,
      avatar: isPhoto(each.avatar) ? null : (each.avatar ?? null),
      avatarColor: each.avatarColor ?? null,
      joinedAt: each.joinedAt,
      wait: each.wait,
      ...(each.waitSpent ? { behind: true } : {}),
      dropped: each.dropped,
      call: each.call,
    })),
    timeline: reanchor(room.timeline, now),
  };
}

/** Every member's photo, for someone joining. */
export function photosOf(room: Room): Record<string, Avatar> {
  return Object.fromEntries(
    room.members.flatMap((each) => (isPhoto(each.avatar) ? [[each.id, each.avatar]] : [])),
  );
}

/** How far ahead a start is scheduled: 1.5 times the slowest connected player's one-way delay. */
export function startLead(room: Room): number {
  let roundTrip = 0;
  for (const each of room.members) {
    if (each.goneSince === null)
      roundTrip = Math.max(roundTrip, each.roundTrip ?? ASSUMED_ROUND_TRIP);
  }
  return Math.round(Math.min(START_LEAD.max, Math.max(START_LEAD.min, 0.75 * roundTrip)));
}

// --- rules ------------------------------------------------------------------

function keepOpen(room: Room, ttl: number, now: number): number {
  return Math.min(now + ttl, room.createdAt + LIFETIME);
}

function changeTimeline(room: Room, change: Omit<Timeline, 'seq'>): Room {
  const timeline = { ...change, seq: room.timeline.seq + 1 };
  // Internal holds, resumes and departures inherit a clock, never its acknowledgement.
  if (timeline.pressId === room.timeline.pressId) delete timeline.pressId;
  return { ...room, timeline };
}

function updateMember(room: Room, id: string, change: (member: Member) => Member): Room {
  const index = room.members.findIndex((each) => each.id === id);
  if (index < 0) return room;
  const members = room.members.slice();
  members[index] = change(room.members[index]!);
  return { ...room, members };
}

function join(
  room: Room,
  id: string,
  name: string,
  key: string,
  now: number,
  avatar?: Avatar | null,
  avatarColor?: AvatarColor | null,
  usedKey?: string,
): Room {
  // An admission can beat a due alarm to the room. Do not revive a wait
  // whose time limit has already passed.
  room = expireWaits(room, now);
  const known = member(room, id);
  if (!known && room.members.length >= PLAYER_LIMIT) return room;
  const fresh: Member = {
    id,
    name: cleanName(name),
    avatar: avatar === undefined ? (known?.avatar ?? null) : avatar,
    avatarColor: avatarColor === undefined ? (known?.avatarColor ?? null) : avatarColor,
    joinedAt: known?.joinedAt ?? now,
    key,
    prevKey: known ? (usedKey ?? known.key) : null,
    goneSince: null,
    dropped: false,
    wait: null,
    waitSince: null,
    waitSpent: false,
    // The wait may have ended offline. Only a repeated one is still spent.
    waitSpentUntil: known && wasSpent(known, now) ? now + WAIT_REPEAT_WINDOW : null,
    // The call runs in the watch page, not on the room connection, so a
    // reconnect leaves it up.
    call: known?.call ?? null,
    roundTrip: known?.roundTrip ?? null,
  };
  let joined = known
    ? updateMember(room, id, () => fresh)
    : { ...room, members: [...room.members, fresh] };
  // A newcomer cannot release a dropout hold, even if a seek or a wait
  // will keep the room held for a little longer after they join.
  if (!known && joined.timeline.hold) {
    const dropout = room.members.some((each) => each.dropped) && connectedIds(room).length === 1;
    if (dropout || (!joined.cue && !isHeld(joined))) joined = pauseAfterDropout(joined);
  }
  joined = { ...joined, closesAt: keepOpen(room, OPEN_FOR.idle, now) };
  // A solo viewer's ad or buffering now matters to a second player.
  const waiting = waitingPlayer(joined, now);
  if (!waiting) return settleMembership(room, joined, now);
  return holdOrResume(room, joined, waiting.id, now);
}

function wasSpent(player: Member, now: number): boolean {
  return player.waitSpent || (player.waitSpentUntil ?? 0) > now;
}

function profile(
  room: Room,
  id: string,
  rawName: string,
  avatar: Avatar | null,
  avatarColor: AvatarColor | null | undefined,
): Room {
  const known = member(room, id);
  if (!known) return room;
  const name = cleanName(rawName);
  const color = avatarColor === undefined ? (known.avatarColor ?? null) : avatarColor;
  if (
    known.name === name &&
    (known.avatar ?? null) === avatar &&
    (known.avatarColor ?? null) === color
  )
    return room;
  return updateMember(room, id, (each) => ({ ...each, name, avatar, avatarColor: color }));
}

function sameTrack(a: CallTrack | null, b: CallTrack | null): boolean {
  return a === b || (!!a && !!b && a.sessionId === b.sessionId && a.trackName === b.trackName);
}

function sameCall(a: MemberCall | null, b: MemberCall | null): boolean {
  return (
    a === b ||
    (!!a &&
      !!b &&
      a.muted === b.muted &&
      sameTrack(a.audio, b.audio) &&
      sameTrack(a.video, b.video))
  );
}

function withoutMember(room: Room, id: string, now: number): Room {
  const gone = member(room, id);
  if (!gone) return room;
  const members = room.members.filter((each) => each.id !== id);
  const ttl = members.length === 0 ? OPEN_FOR.empty : OPEN_FOR.idle;
  let next: Room = { ...room, members, closesAt: keepOpen(room, ttl, now) };
  // The room waited for them to come back and they won't: it stays paused
  // where it is, for someone still here to press play.
  if (gone.dropped && room.timeline.hold && isHeld(room) && !isHeld(next))
    next = pauseAfterDropout(next);
  return settleMembership(room, next, now);
}

// Settle once after all known losses. Otherwise a closed but ready player
// can start a cue as soon as the last unready player is marked gone.
function lost(room: Room, ids: readonly string[], now: number): Room {
  let changed = false;
  const members = room.members.map((each) => {
    if (each.goneSince !== null || !ids.includes(each.id)) return each;
    changed = true;
    return {
      ...each,
      goneSince: now,
      wait: null,
      waitStartedAt: null,
      waitSince: null,
      waitSpent: false,
      waitSpentUntil: wasSpent(each, now) ? now + RECONNECT_GRACE : null,
    };
  });
  return changed ? settleMembership(room, { ...room, members }, now) : room;
}

// A departure, a fresh disconnect or the first rejoin after an outage can all
// leave one person watching while someone else has already dropped out.
function settleMembership(before: Room, next: Room, now: number): Room {
  // A close can schedule a start for the last viewer just before they leave.
  // Keep its target for a rejoin. Already running playback is unaffected.
  if (waitsForStart(next.timeline, now) && !next.members.some((m) => m.goneSince === null))
    return changeTimeline(next, { ...next.timeline, at: now, rate: 0, hold: true });
  const away = next.members.find((each) => each.dropped);
  if (away && before.timeline.rate === 1 && isHeld(next))
    return holdOrResume(before, next, away.id, now);
  return resumeIfClear(settleCue(next, now), now);
}

function wait(room: Room, id: string, reason: Wait | null, now: number): Room {
  const player = member(room, id);
  if (!player) return room;
  // A spent wait can only be cleared, and repeating a wait changes nothing.
  if (reason !== null && player.waitSpent) return room;
  const unresolved = (player.waitSpentUntil ?? 0) > now;
  if (reason !== null && unresolved) {
    // A reconnect cannot hold the room again for a wait it already gave up on.
    return updateMember(room, id, (each) => ({
      ...each,
      waitSpent: true,
      waitSpentUntil: null,
    }));
  }
  if (player.wait === reason && !player.waitSpent && !unresolved) return room;
  const next = updateMember(room, id, (each) => ({
    ...each,
    wait: reason,
    waitStartedAt: reason === null ? null : (each.waitStartedAt ?? each.waitSince ?? now),
    // Each reason has its own limit, counted from when that reason began.
    waitSince: reason === null ? null : each.wait === reason ? (each.waitSince ?? now) : now,
    waitSpent: false,
    waitSpentUntil: null,
  }));
  return holdOrResume(room, next, id, now);
}

/**
 * A lost peer still counts for sync until marked dropped. Keep a live viewer's
 * wait through that blip or their player will seek past the missed movie when
 * it recovers. A truly solo viewer follows their own player. A dropout itself
 * only holds the last viewer, never two people still watching together.
 */
function isHeld(room: Room): boolean {
  let connected = 0;
  let waiting = false;
  let dropped = false;
  for (const each of room.members) {
    if (each.dropped) dropped = true;
    if (each.goneSince !== null) continue;
    connected += 1;
    if (each.wait !== null) waiting = true;
  }
  if (waiting && room.members.length > 1) return true;
  return dropped && connected === 1;
}

function waitingPlayer(room: Room, at: number): Member | undefined {
  // A late alarm can cross both deadlines. Dropouts settle before waits
  // expiring at the same instant, but an earlier expiry already released it.
  return room.members.find(
    (each) =>
      each.goneSince === null &&
      each.wait !== null &&
      (each.waitSince === null || each.waitSince + WAIT_LIMIT[each.wait] >= at),
  );
}

/** Pauses a playing room that `next` holds, or resumes one that it releases. */
function holdOrResume(before: Room, next: Room, by: string, now: number, at = now): Room {
  const line = before.timeline;
  if (line.rate === 0 || !isHeld(next)) return resumeIfClear(next, now);
  // A solo viewer can be waiting when a friend joins or drops out. Either
  // hold must preserve the movie position from before the interruption.
  const waiting = waitingPlayer(next, at);
  const since = waiting?.waitStartedAt ?? waiting?.waitSince ?? now;
  // Hold at the start point of a pending start: some players never got there.
  const pos = waitsForStart(line, since) ? line.pos : positionAt(line, since);
  return changeTimeline(next, { ...line, pos, at: now, rate: 0, hold: true, by });
}

// The last viewer can still be seeking when the dropout hold ends. Cancel
// that automatic start but keep its deadline for an explicit Play.
function pauseAfterDropout(room: Room): Room {
  const paused = room.cue ? { ...room, cue: null, settleBy: room.cue.until } : room;
  return changeTimeline(paused, { ...room.timeline, hold: false, by: null });
}

function resumeIfClear(room: Room, now: number): Room {
  const line = room.timeline;
  if (!line.hold || room.cue || isHeld(room)) return room;
  // With nobody connected there is nobody to play for; whoever comes back resumes it.
  if (!room.members.some((each) => each.goneSince === null)) return room;
  // Everyone already waits at the hold position, so nobody needs to seek.
  return changeTimeline(room, { ...line, rate: 1, at: now + startLead(room), hold: false });
}

function measure(room: Room, id: string, roundTrip: number): Room {
  const known = member(room, id)?.roundTrip;
  if (known != null && Math.abs(known - roundTrip) < ROUND_TRIP_STEP) return room;
  return updateMember(room, id, (each) => ({ ...each, roundTrip }));
}

function connectedIds(room: Room): string[] {
  return room.members.filter((each) => each.goneSince === null).map((each) => each.id);
}

function cueReady(room: Room, id: string, seq: number, now: number): Room {
  const cue = room.cue;
  if (!cue || cue.seq !== seq || room.timeline.seq !== seq || cue.ready.includes(id)) return room;
  if (!connectedIds(room).includes(id)) return room;
  return settleCue({ ...room, cue: { ...cue, ready: [...cue.ready, id] } }, now);
}

/** Starts a cued start once every connected player is ready for it. */
function settleCue(room: Room, now: number): Room {
  const cue = room.cue;
  if (!cue || connectedIds(room).some((each) => !cue.ready.includes(each))) return room;
  return resumeIfClear({ ...room, cue: null }, now);
}

function expireCue(room: Room, now: number): Room {
  if (!room.cue || room.cue.until > now) return room;
  return resumeIfClear({ ...room, cue: null }, now);
}

/**
 * A pause applies at once, at the sender's position. A start is scheduled a
 * short lead ahead so every player can be ready for the same instant; while
 * someone is waiting, a start becomes a hold that resumes once they're ready.
 */
function intent(room: Room, id: string, wish: Intent, now: number): Room {
  // A newer seek or hold may have reached the room while this replay was in flight.
  if (wish.replaySeq !== undefined && wish.replaySeq !== room.timeline.seq) return room;
  if (wish.replayControlSeq !== undefined && wish.replayControlSeq !== (room.controlSeq ?? 0))
    return room;
  const observed = Math.abs(wish.at - now) <= CLOCK_TRUST ? wish.at : now;
  const changedMedia = wish.mediaId !== room.timeline.mediaId;
  const since = room.timeline.mediaSince ?? 0;
  if (
    wish.afterSeq !== undefined &&
    (!room.timeline.pressId ||
      !mayControl(room, id) ||
      changedMedia ||
      room.timeline.hold ||
      room.timeline.seq !== wish.afterSeq ||
      room.timeline.by !== id)
  )
    return room;
  if (wish.source) {
    if (!matchesPlaybackSource(room, wish.source)) return room;
  } else if (changedMedia && observed < since) {
    // An older extension sends both controls and navigation without a source. Its
    // trusted observation time still identifies a command made before the switch.
    return room;
  }
  const title =
    wish.title !== undefined
      ? cleanTitle(wish.title)
      : wish.mediaId === room.timeline.mediaId
        ? room.timeline.title
        : '';
  const base = {
    mediaId: wish.mediaId,
    ...(wish.pressId && { pressId: wish.pressId }),
    // Two selections in the same clock tick still have distinct identities.
    mediaSince: changedMedia ? Math.max(now, since + 1) : since,
    title,
    by: id,
  };
  // Any change replaces a start still being cued.
  const open = {
    ...room,
    cue: null,
    settleBy: null,
    closesAt: keepOpen(room, OPEN_FOR.idle, now),
  };
  // Another press says nothing about the other decoders, so the deadline of a
  // start they may still be seeking to stands, also across a pause.
  const deadline = room.cue?.until ?? room.settleBy ?? 0;
  const pending = deadline > now ? deadline : null;

  if (!wish.playing) {
    const pos = clampPosition(wish.pos);
    const paused = changeTimeline(open, { ...base, pos, at: now, rate: 0, hold: false });
    return { ...paused, settleBy: changedMedia ? null : pending };
  }
  // A rolling player is already past `pos` by the time this arrives.
  const here = clampPosition(wish.rolling ? wish.pos + (now - observed) / 1000 : wish.pos);
  const jump = changedMedia || Math.abs(here - positionAt(room.timeline, now)) > SAME_SPOT_SEC;
  // A start somewhere else cues first, also while the room is held: whoever
  // isn't being waited for still has to get there before it resumes.
  // So does a start while others may still be seeking. Only the exact same
  // target keeps the readiness they already reported.
  const until = jump ? now + (changedMedia ? CUE_LIMIT.media : CUE_LIMIT.seek) : pending;
  if (until !== null && connectedIds(room).length > 1) {
    const cued = changeTimeline(open, { ...base, pos: here, at: now, rate: 0, hold: true });
    const ready = !jump && here === room.timeline.pos ? (room.cue?.ready ?? []) : [];
    return { ...cued, cue: { seq: cued.timeline.seq, until, ready } };
  }
  if (isHeld(room)) {
    return changeTimeline(open, {
      ...base,
      pos: here,
      at: now,
      rate: 0,
      hold: true,
    });
  }
  const start = now + startLead(room);
  const pos = wish.rolling ? wish.pos + (start - observed) / 1000 : wish.pos;
  return changeTimeline(open, {
    ...base,
    pos: clampPosition(pos),
    at: start,
    rate: 1,
    hold: false,
  });
}

/** Undoes a member's pause when their service stopped the stream right after it. */
function undoStopPause(room: Room, id: string, now: number): Room {
  const line = room.timeline;
  if (line.rate === 1 || line.hold || line.by !== id || now - line.at > STOP_PAUSE_WINDOW) {
    return room;
  }
  // Undo only this pause. A peer still waiting for media must keep the room held.
  if (isHeld(room)) return changeTimeline(room, { ...line, hold: true, by: null });
  // Nobody pressed play, so `by` is the room and the chat says nothing.
  return changeTimeline(room, { ...line, rate: 1, at: now + startLead(room), by: null });
}

/** Marks long-gone members dropped (holding a lone watcher) and removes expired ones. */
function settleGone(room: Room, now: number): Room {
  // A single late wake can cross several members' dropout and expiry
  // deadlines. Process them in time order, with simultaneous drops first.
  const due: { id: string; at: number; expire: boolean }[] = [];
  for (const { id, goneSince, dropped } of room.members) {
    if (goneSince === null) continue;
    const dropout = goneSince + DROP_OUT_AFTER;
    const expiry = goneSince + RECONNECT_GRACE;
    if (!dropped && dropout <= now) due.push({ id, at: dropout, expire: false });
    if (expiry <= now) due.push({ id, at: expiry, expire: true });
  }
  due.sort((a, b) => a.at - b.at || Number(a.expire) - Number(b.expire));
  let next = room;
  for (const { id, at, expire } of due) {
    if (expire) next = withoutMember(next, id, now);
    else {
      const dropped = updateMember(next, id, (m) => ({ ...m, dropped: true }));
      next = holdOrResume(next, dropped, id, now, at);
    }
  }
  return next;
}

/** Stops waiting for the matching players, who catch up by themselves. */
function releaseWaits(room: Room, spent: (member: Member) => boolean, now: number): Room {
  let next = room;
  for (const each of room.members) {
    if (!spent(each)) continue;
    next = updateMember(next, each.id, (m) => ({
      ...m,
      wait: null,
      waitSince: null,
      waitStartedAt: null,
      waitSpent: true,
    }));
  }
  return next === room ? room : resumeIfClear(next, now);
}

/** Releases players that held the room longer than their wait allows. */
function expireWaits(room: Room, now: number): Room {
  return releaseWaits(
    room,
    (each) =>
      each.wait !== null &&
      each.waitSince !== null &&
      each.waitSince + WAIT_LIMIT[each.wait] <= now,
    now,
  );
}

/**
 * Plays on without the viewers in an ad. `seq` is the hold the sender saw, so a
 * late press cannot end a later break. Anyone still buffering keeps the room held.
 */
function continuePastAds(room: Room, id: string, seq: number, now: number): Room {
  if (!mayControl(room, id) || !room.timeline.hold || room.timeline.seq !== seq) return room;
  return releaseWaits(room, (each) => each.wait === 'ad', now);
}

/** Keeps a room open while someone is connected to it, up to its lifetime. */
function stayOpen(room: Room, now: number): Room {
  if (room.closesAt > now || isOver(room, now)) return room;
  return { ...room, closesAt: keepOpen(room, OPEN_FOR.idle, now) };
}
