import { PLAYER_LIMIT } from '@watchsesh/shared';

/** What the room remembers about one WebSocket (kept across hibernation). */
export type Seat = {
  /** The member this connection plays as; null until it joins. */
  readonly memberId: string | null;
  /** Set when this is a website lobby viewer: the name they chat as. */
  readonly lobbyName: string | null;
  readonly burstStart: number;
  readonly burstCount: number;
  readonly joinTries: number;
  /** Wrong sesh passwords sent on this connection. */
  readonly wrongPasswords: number;
  /** A connection that hasn't joined or started watching by then is closed. */
  readonly admitBy: number;
};

/** Joins one connection may attempt before it is cut off. */
export const JOIN_TRIES = 4;
/** Wrong passwords one connection may send before it is cut off. */
export const PASSWORD_TRIES = 5;
/** How long a fresh connection may stay anonymous. */
export const ADMIT_WITHIN = 15_000;
/**
 * How long a connection that sends keep-alives may go without one before it
 * counts as dead. Browsers send several a minute, one when they slow a hidden tab.
 */
export const SILENT_AFTER = 150_000;
/**
 * Each connection may send BURST.limit frames per BURST.window. Every skip costs
 * its viewer two, and people tap a skip key or button several times a second.
 */
export const BURST = { window: 10_000, limit: 100 } as const;
/** Open sockets a room accepts: players reconnecting plus website viewers. */
export const SOCKETS_PER_ROOM = PLAYER_LIMIT * 3;
/** Of those, how many may be website viewers, so players coming back always fit. */
export const WATCHERS_PER_ROOM = PLAYER_LIMIT;

export function newSeat(now: number): Seat {
  return {
    memberId: null,
    lobbyName: null,
    burstStart: now,
    burstCount: 0,
    joinTries: 0,
    wrongPasswords: 0,
    admitBy: now + ADMIT_WITHIN,
  };
}

/** Counts one frame; `over` is true once the connection exceeds its burst. */
export function countFrame(seat: Seat, now: number): { seat: Seat; over: boolean } {
  const fresh = now - seat.burstStart >= BURST.window;
  const burstCount = fresh ? 1 : seat.burstCount + 1;
  return {
    seat: { ...seat, burstStart: fresh ? now : seat.burstStart, burstCount },
    over: burstCount > BURST.limit,
  };
}

/** Whether a connection is admitted, so room events may be sent to it. */
export function hearsRoom(seat: Seat | null | undefined, stillMember: boolean): boolean {
  return !!seat && (seat.lobbyName !== null || (seat.memberId !== null && stillMember));
}

/** Whether a connection must still be closed for never joining. */
export function awaitsAdmission(seat: Seat | null | undefined): seat is Seat {
  return !!seat && seat.memberId === null && seat.lobbyName === null;
}
