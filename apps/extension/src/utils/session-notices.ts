export type SessionPeople = {
  code: string;
  members: readonly string[];
  callers: readonly string[];
};

/** Existing history is silent; new calls ring, later joins/departures ping once. */
export function sessionNotice(
  before: SessionPeople | null,
  next: SessionPeople | null,
  inCall: boolean,
): 'ring' | 'ping' | null {
  if (!before || !next || before.code !== next.code) return null;
  if (!inCall && before.callers.length === 0 && next.callers.length > 0) return 'ring';
  if (changed(before.members, next.members) || changed(before.callers, next.callers)) return 'ping';
  return null;
}

function changed(was: readonly string[], now: readonly string[]): boolean {
  return was.length !== now.length || was.some((id) => !now.includes(id));
}
