import { CALL_STALE_AFTER, type Room } from '@watchsesh/shared';

/**
 * When each member's call page last said it is in the call. Rooms hibernate
 * between events, so the room stores `saved()` and starts from it on wake.
 */
export class CallLiveness {
  readonly #seen: Map<string, number>;

  constructor(saved: Record<string, number> = {}) {
    this.#seen = new Map(Object.entries(saved));
  }

  saved(): Record<string, number> {
    return Object.fromEntries(this.#seen);
  }

  heard(memberId: string, inCall: boolean, now: number): void {
    if (inCall) this.#seen.set(memberId, now);
    else this.#seen.delete(memberId);
  }

  /** Members the room shows in the call whose pages have gone quiet. */
  stale(room: Room, now: number): string[] {
    const quiet: string[] = [];
    for (const each of room.members) {
      if (!each.call) {
        this.#seen.delete(each.id);
        continue;
      }
      const seen = this.#seen.get(each.id);
      if (seen === undefined) this.#seen.set(each.id, now);
      else if (now - seen >= CALL_STALE_AFTER) quiet.push(each.id);
    }
    for (const id of this.#seen.keys())
      if (!room.members.some((each) => each.id === id)) this.#seen.delete(id);
    return quiet;
  }

  /** When the next quiet page would go stale, or null with nobody in a call. */
  nextDeadline(room: Room, now: number): number | null {
    let next: number | null = null;
    for (const each of room.members) {
      if (!each.call) continue;
      const at = (this.#seen.get(each.id) ?? now) + CALL_STALE_AFTER;
      next = next === null ? at : Math.min(next, at);
    }
    return next;
  }
}
