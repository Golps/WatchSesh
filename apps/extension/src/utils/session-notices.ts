export type SessionPeople = {
  code: string;
  members: readonly string[];
};

/** Only changes to the people watching this room trigger a sound. */
export function sessionNotice(
  before: SessionPeople | null,
  next: SessionPeople | null,
): 'ping' | null {
  if (!before || !next || before.code !== next.code) return null;
  return changed(before.members, next.members) ? 'ping' : null;
}

function changed(was: readonly string[], now: readonly string[]): boolean {
  return was.length !== now.length || was.some((id) => !now.includes(id));
}
