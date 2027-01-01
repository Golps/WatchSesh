import { positionAt, SERVICES, type RoomView, type StreamStop } from '@watchsesh/shared';
import { clockTime, showTitle } from '../utils/media-title';

// Ignore subsecond timeline alignment, but include native five-second seeks.
const SKIP_SEC = 1;

/**
 * What changed between two room states, as lines in the chat timeline
 * ("Sam paused at 12:04"), the way Teleparty and Discord show activity among
 * the messages.
 */
export function describeRoomChange(
  was: RoomView,
  next: RoomView,
  me: string,
  /**
   * `was` is what this browser saw before its connection dropped. Whatever
   * happened to playback since is old news that only looks new, so only who
   * arrived or left is told.
   */
  catchingUp = false,
): string[] {
  const nameOf = (id: string): string =>
    id === me
      ? 'You'
      : ((next.members.find((each) => each.id === id) ?? was.members.find((each) => each.id === id))
          ?.name ?? 'Someone');

  const lines: string[] = [];
  const before = new Map(was.members.map((each) => [each.id, each]));
  const after = new Set(next.members.map((each) => each.id));
  for (const each of next.members) {
    if (each.id === me) continue;
    const earlier = before.get(each.id);
    if (!earlier) lines.push(`${each.name} joined`);
    else if (!catchingUp && earlier.dropped !== each.dropped) {
      lines.push(each.dropped ? `${each.name} dropped out` : `${each.name} is back`);
    }
  }
  for (const each of was.members) {
    if (!after.has(each.id) && each.id !== me) lines.push(`${each.name} left`);
  }

  // Host-only control passes on when the host leaves.
  if (
    next.control === 'host' &&
    next.hostId &&
    (was.control !== 'host' || next.hostId !== was.hostId)
  ) {
    const host = nameOf(next.hostId);
    lines.push(`${host} ${host === 'You' ? 'are' : 'is'} now in control of playback`);
  } else if (next.control === 'everyone' && was.control === 'host') {
    lines.push('Everyone can play, pause and skip again');
  }

  if (catchingUp) return lines;
  const old = was.timeline;
  const now = next.timeline;
  if (now.seq === old.seq) return lines;
  if (now.by === null) {
    // When the last dropped seat expires, the room stays paused until Play.
    const pausedAfterDrop = old.hold && !now.hold && now.rate === 0 && heldFor(was)?.dropped;
    const solo = next.members.length === 1 ? next.members[0] : null;
    const canPlay =
      solo?.id === me && next.hostId === me && !solo.dropped && !solo.wait && !solo.behind;
    if (pausedAfterDrop && canPlay) lines.push('Press play to continue');
    return lines;
  }
  const who = nameOf(now.by);
  // Nobody chose these jumps. The room follows someone watching alone from where
  // their video was, and through every stall; only their own presses carry an id.
  // A friend joining or dropping out during a solo wait holds playback where
  // the wait began. The timeline can name the waiting viewer or the dropout.
  const followed = next.members.length === 1 && !now.pressId;
  const heldBack =
    now.hold &&
    old.rate === 1 &&
    (was.members.some((each) => each.id === now.by && each.wait !== null) ||
      next.members.some((each) => each.id === now.by && each.dropped));

  if (now.mediaId !== old.mediaId) {
    lines.push(`${who} started ${showTitle(now.title, 'something new', next.service)}`);
  } else if (!followed && !heldBack && Math.abs(now.pos - positionAt(old, now.at)) >= SKIP_SEC) {
    // Seeking can also pause/cue the room. Describe the destination before
    // considering rate/hold transitions, or those hide the actual jump.
    const direction = now.pos > positionAt(old, now.at) ? 'skipped ahead to' : 'went back to';
    lines.push(`${who} ${direction} ${clockTime(now.pos)}`);
  } else if (now.hold && !old.hold) {
    // The room holds by itself while someone buffers, sits through an ad or drops out.
    // Whoever it waits for is named, not whoever pressed play into the wait.
    const holder = heldFor(next);
    if (holder) lines.push(waitLine(holder, holder.id === me, false));
  } else if (now.hold && old.hold && now.by === me) {
    // Play pressed while the room waits changes nothing; say why instead of ignoring it.
    const holder = heldFor(next);
    if (holder) lines.push(waitLine(holder, holder.id === me, true));
  } else if (old.hold && !now.hold && now.rate === 1) {
    // Only a wait the chat announced ends with a line; a seek lining everyone up says nothing.
    if (heldFor(was)) {
      // One player may time out while an entirely different wait still holds the room.
      const behind = next.members.filter((each) => each.behind && !each.dropped);
      const viewer = behind[0];
      if (!viewer) lines.push('Playback resumed');
      else if (behind.length > 1) lines.push(`Playing on. ${behind.length} people are catching up`);
      else if (viewer.id === me) lines.push('Playing on. Your video will catch up');
      else lines.push(`Playing on. ${viewer.name} will catch up`);
    }
  } else if (now.rate !== old.rate) {
    lines.push(now.rate === 1 ? `${who} pressed play` : `${who} paused at ${clockTime(now.pos)}`);
  }
  return lines;
}

function waitLine(holder: RoomView['members'][number], mine: boolean, still: boolean): string {
  if (holder.dropped) return `${still ? 'Still paused' : 'Paused'} until ${holder.name} is back`;
  const waiting = still ? 'Still waiting' : 'Waiting';
  return holder.wait === 'ad'
    ? `${waiting} for ${mine ? 'your' : `${holder.name}'s`} ad to finish`
    : `${waiting} for ${mine ? 'you' : holder.name} to catch up`;
}

/** Whom a held room waits for: someone not keeping up, or the one who dropped out on a lone watcher. */
function heldFor(room: RoomView): RoomView['members'][number] | undefined {
  const here = room.members.filter((each) => !each.dropped);
  const waiting = here.find((each) => each.wait !== null);
  if (waiting && here.length > 1) return waiting;
  return here.length === 1 ? room.members.find((each) => each.dropped) : undefined;
}

/** The chat line for a service stopping someone's stream ("Netflix stopped Sam's stream"). */
export function describeStreamStop(
  name: string | null,
  reason: StreamStop,
  room: RoomView,
): string {
  const service = SERVICES[room.service].name;
  if (reason === 'idle')
    return `${service} asked if ${name === null ? "you're" : `${name} is`} still watching`;
  const whose = name === null ? 'your' : `${name}'s`;
  return reason === 'screens'
    ? `${service} stopped ${whose} stream, likely too many screens on one account`
    : `${service} stopped ${whose} stream`;
}
