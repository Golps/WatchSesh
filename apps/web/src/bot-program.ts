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

/** Keep a 60 Hz display on every refresh during movement and every other
 * refresh between lines. Scale back after sustained slow frames. A single
 * shader compile, tab switch or window resize shouldn't lock a device to 30. */
export class MotionBudget {
  #slow = 0;
  #limited = false;
  #last = 0;
  #recover = 0;
  #lastMotion = 0;

  reset(): void {
    this.#last = this.#slow = this.#recover = this.#lastMotion = 0;
    this.#limited = false;
  }

  target(now: number, moving: boolean): number {
    const gap = now - this.#last;
    this.#last = now;
    // Observe every animation callback, including frames we choose not to draw.
    if (gap > 0 && gap < 200) {
      if (gap > 23) {
        this.#slow = Math.min(12, this.#slow + 2);
        this.#recover = 0;
        if (this.#slow === 12) this.#limited = true;
      } else {
        this.#slow = Math.max(0, this.#slow - 1);
        this.#recover += gap;
        if (this.#recover >= 2000) this.#limited = false;
      }
    }
    if (moving) this.#lastMotion = now + 350;
    return !this.#limited && now < this.#lastMotion ? 60 : 30;
  }
}

/** Preserve fractional time on high-refresh displays. */
export class FrameClock {
  #last = 0;
  #next = 0;
  #fps = 0;
  reset(now: number) {
    this.#last = this.#next = now;
    this.#fps = 0;
  }
  take(now: number, fps: number): number {
    // Do not wait out the old idle interval after a tap.
    if (fps > this.#fps) this.#next = now;
    this.#fps = fps;
    if (this.#next - now > 0.7) return 0;
    const period = 1000 / fps;
    const elapsed = now - this.#last;
    this.#last = now;
    this.#next += period * Math.max(1, 1 + Math.floor((now - this.#next) / period));
    return Math.min(0.1, Math.max(elapsed, 1) / 1000);
  }
}
