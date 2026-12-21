/** Lets a few changes through at once, then one per step. */
export class Pace {
  /** When the changes so far would have ended, spread out at one per step. */
  #until = 0;

  constructor(
    private readonly burst: number,
    private readonly stepMs: number,
  ) {}

  /** How long the next change waits for its turn: a step at most, even if the clock was set back. */
  get wait(): number {
    const ahead = this.#until - Date.now() - (this.burst - 1) * this.stepMs;
    return Math.min(this.stepMs, Math.max(0, ahead));
  }

  count(): void {
    const now = Date.now();
    const latest = now + (this.burst - 1) * this.stepMs;
    this.#until = Math.min(latest, Math.max(now, this.#until)) + this.stepMs;
  }
}
