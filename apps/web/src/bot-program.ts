import { EXCHANGES, SIGHTINGS, type Exchange } from './bot-lines';
import type { Sighting } from './drive';

/** Deal every item once, including a different first pick on the next pass. */
export function bag<T>(items: readonly T[], random = Math.random): () => T {
  let left: T[] = [];
  let last: T | undefined;
  return () => {
    if (!left.length) {
      left = [...items];
      for (let i = left.length - 1; i > 0; i--) {
        const j = Math.floor(random() * (i + 1));
        [left[i], left[j]] = [left[j]!, left[i]!];
      }
      if (left.length > 1 && left.at(-1) === last)
        [left[0], left[left.length - 1]] = [left.at(-1)!, left[0]!];
    }
    last = left.pop()!;
    return last;
  };
}

export const CHANNELS = Object.keys(SIGHTINGS) as Sighting[];
const games = ['twist', 'pause', 'toss', 'doze', 'dance', 'hello'] as const;
type Game = (typeof games)[number];
type Beat = Game | 'chat' | 'tv';

/** A separate deck per sighting keeps each punchline tied to what's onscreen.
 * Tapping the TV uses the same decks. No storage, timers or network needed. */
export function program(random = Math.random) {
  const draw = bag(CHANNELS, random);
  const lines = new Map<Sighting, () => Exchange>(
    CHANNELS.map((key) => [key, bag(SIGHTINGS[key], random)]),
  );
  const exchange = bag(EXCHANGES, random);
  const game = bag(games, random);
  let sinceTV = 0;
  let sinceGame = 0;
  let spacing = 0;
  let previous: Beat | null = null;
  return {
    exchange,
    tune() {
      sinceTV = 0;
      spacing = 1 + Math.floor(random() * 3);
      previous = 'tv';
      const sighting = draw();
      return { sighting, dialogue: lines.get(sighting)!() };
    },
    next(): Beat {
      if (sinceTV >= spacing) return 'tv';
      sinceTV++;
      if (previous === 'chat' || (sinceGame > 0 && random() < 0.48)) {
        sinceGame = 0;
        previous = game();
      } else {
        sinceGame++;
        previous = 'chat';
      }
      return previous;
    },
  };
}

/** Advance by whole display periods so a 60 Hz screen can show 24 fps
 * without losing the fractional frame budget on every paint. */
export class FrameClock {
  #last = 0;
  #next = 0;
  reset(now: number) {
    this.#last = this.#next = now;
  }
  take(now: number, fps: number): number {
    if (this.#next - now > 0.1) return 0;
    const period = 1000 / fps;
    const elapsed = now - this.#last;
    this.#last = now;
    this.#next += period * Math.max(1, 1 + Math.floor((now - this.#next) / period));
    return Math.min(0.1, Math.max(elapsed, 1) / 1000);
  }
}
