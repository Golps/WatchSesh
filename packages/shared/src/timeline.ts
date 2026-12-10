/**
 * A sesh's playback as one line through time: at server time `at` the media
 * was at `pos` seconds, moving at `rate` (1 playing, 0 paused). Everything
 * else (where to be now, when to start) is read off this line, so the room,
 * the website and every player agree without exchanging positions twice.
 *
 * `at` may lie in the future: a start is scheduled by anchoring a playing
 * line a moment ahead, so every player can be ready and start on that instant.
 */
export type Timeline = {
  /** Bumped on every change, so players can tell a new instruction from a repeat. */
  readonly seq: number;
  /** Identifies the viewer press accepted at this revision, when the sender requested a receipt. */
  readonly pressId?: string | undefined;
  readonly mediaId: string;
  /** Room-clock time when this visit to the title began. Older timelines omit it. */
  readonly mediaSince?: number | undefined;
  readonly title: string;
  readonly pos: number;
  readonly at: number;
  readonly rate: 0 | 1;
  /** Paused only because someone can't keep up; restarts once nobody is waiting. */
  readonly hold: boolean;
  /** Who made the last change: a member id, or null when the room itself did. */
  readonly by: string | null;
};

/** Two days: nothing streams longer, and it keeps hostile numbers bounded. */
export const LONGEST_MEDIA_SEC = 48 * 60 * 60;

export function clampPosition(sec: number): number {
  if (!Number.isFinite(sec)) return 0;
  return Math.round(Math.min(LONGEST_MEDIA_SEC, Math.max(0, sec)) * 1000) / 1000;
}

/**
 * Where a continuously playing player is at `now`. Before a scheduled start
 * this is earlier than `pos`: a player that kept playing reaches `pos` exactly
 * at `at`, while a paused one waits at `pos` (see `waitsForStart`).
 */
export function positionAt(line: Timeline, now: number): number {
  return clampPosition(line.pos + (line.rate * (now - line.at)) / 1000);
}

/** Whether a paused player should hold at `pos` until the line's start. */
export function waitsForStart(line: Timeline, now: number): boolean {
  return line.rate === 1 && line.at > now;
}

/** The same line anchored at `now`, unless it is paused or its anchor is a start still to come. */
export function reanchor(line: Timeline, now: number): Timeline {
  // A paused line reads the same at any time, so it keeps its own `at`.
  if (line.rate === 0 || line.at >= now) return line;
  return { ...line, pos: positionAt(line, now), at: now };
}
