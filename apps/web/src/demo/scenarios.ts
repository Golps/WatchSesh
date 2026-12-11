import {
  mayControl,
  member,
  nextDeadline,
  step,
  viewOf,
  waitsForStart,
  withPhotos,
  type Room,
  type RoomView,
  type Wait,
} from '@watchsesh/shared';

export type DemoAction =
  | { kind: 'wait'; id: string; wait: Wait | null }
  | { kind: 'lost'; id: string }
  | { kind: 'rejoin'; id: string }
  | { kind: 'intent'; id: string; playing: boolean; pos: number }
  | { kind: 'ready'; seq: number }
  | { kind: 'tick' };

/** Run the real room rules locally. The showcase supplies its pausable clock in
 * milliseconds and the film's decoded position in seconds, even on a slow device. */
export class DemoScenarios {
  #room: Room | null = null;

  reset(): void {
    this.#room = null;
  }

  get nextDeadline(): number {
    return this.#room ? nextDeadline(this.#room) : Infinity;
  }

  apply(view: RoomView, action: DemoAction, now: number, position: number): RoomView {
    // The showcase can change profiles, calls and membership between gestures.
    // Keep the server-only timers and cue that don't travel in a room view.
    const previous = this.#room;
    const line = view.timeline;
    const room: Room = {
      ...view,
      closesAt: Infinity,
      cue: previous?.cue?.seq === line.seq ? previous.cue : null,
      timeline:
        line.rate === 1 && !waitsForStart(line, now) ? { ...line, pos: position, at: now } : line,
      members: view.members.map((each) => {
        const known = previous && member(previous, each.id);
        return {
          ...each,
          avatar: each.avatar ?? null,
          avatarColor: each.avatarColor ?? null,
          key: each.id,
          roundTrip: null,
          goneSince: known?.goneSince ?? null,
          waitStartedAt: known?.waitStartedAt ?? null,
          waitSince: known?.waitSince ?? null,
          waitSpent: each.behind ?? false,
        };
      }),
    };
    // A button press can beat the animation frame that would have expired a seat.
    const current = now >= this.nextDeadline ? step(room, { kind: 'tick' }, now) : room;
    const next = action.kind === 'tick' ? current : dispatch(current, action, now);
    // The demo has no lobby or idle shutdown.
    this.#room = { ...next, closesAt: Infinity };
    if (room === next) return view;
    const updated = withPhotos(viewOf(next, view.rev + 1, now), (id) => member(next, id)?.avatar);
    return { ...view, ...updated };
  }
}

function dispatch(room: Room, action: Exclude<DemoAction, { kind: 'tick' }>, now: number): Room {
  if (action.kind === 'ready') {
    // One decoder stands in for all connected players. A stale seek can't
    // acknowledge a newer one because each ready carries its own sequence.
    let next = room;
    for (const { id } of room.members) {
      next = step(next, { kind: 'ready', id, seq: action.seq }, now);
    }
    return next;
  }

  const { id } = action;
  const player = member(room, id);
  if (!player) return room;
  if (action.kind === 'rejoin') {
    if (player.goneSince === null) return room;
    return step(room, { kind: 'join', id, name: player.name, key: player.key }, now);
  }
  if (player.goneSince !== null) return room;
  if (action.kind === 'intent') {
    if (!mayControl(room, id)) return room;
    const { pos, playing } = action;
    const intent = { mediaId: room.timeline.mediaId, pos, playing, rolling: false, at: now };
    return step(room, { kind: 'intent', id, intent }, now);
  }
  return step(room, action, now);
}
