export type SessionPeople = {
  code: string;
  members: readonly string[];
};

/** The hosted site requires the extension. Independent sites also have a web lobby. */
export function fullRoomNotice(origin: string, limit: number): string {
  const full = `All ${limit} spots are taken.`;
  return origin === 'https://watchsesh.com'
    ? full + ' Friends can join when a spot opens.'
    : full + ' The link still opens the website chat.';
}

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
