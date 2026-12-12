/** The demo's clock comes from decoded media, never elapsed page time. */
export class DemoPlayback {
  active = false;
  paused = false;
  failed = false;
  /** The browser won't start the film without a tap (iOS Low Power Mode, for one). */
  refused = false;
  #trying = false;
  #generation = 0;
  #seeking?: AbortController;
  #lastPosition = 0;
  #stalledFor = 0;

  constructor(
    readonly video: HTMLVideoElement,
    readonly offset: number,
    private readonly unavailable: () => void,
    private readonly needsTap: () => void,
  ) {}

  get position(): number {
    return this.offset + this.video.currentTime;
  }

  get advancing(): boolean {
    // A deliberate room hold still runs the recovery timers. Otherwise wait
    // for playback to start and allow brief repeats of a rounded media clock.
    return (
      this.paused ||
      (!this.video.paused &&
        !this.video.seeking &&
        this.video.readyState >= 3 &&
        this.#lastPosition > 0 &&
        this.#stalledFor < 0.25)
    );
  }

  setActive(active: boolean): void {
    if (this.active !== active) this.#generation++;
    this.active = active;
    if (!active) this.video.pause();
    else this.resume();
  }

  /** Called from a tap: the browser lets a gesture start playback it refused before. */
  tapToPlay(): void {
    this.refused = false;
    this.#generation++;
    this.resume();
  }

  setPaused(paused: boolean): void {
    if (this.paused !== paused) this.#generation++;
    this.paused = paused;
    this.#stalledFor = 0;
    if (paused) this.video.pause();
    else this.resume();
  }

  async seek(seconds: number): Promise<void> {
    // The newest drag, rewind or restart owns the decoder. An older target
    // must never treat the newer frame as a failed seek.
    this.#seeking?.abort();
    const seek = new AbortController();
    this.#seeking = seek;
    const end = Number.isFinite(this.video.duration) ? this.video.duration : Infinity;
    const target = Math.max(0, Math.min(seconds, end));
    if (Math.abs(this.video.currentTime - target) < 0.1 && !this.video.seeking) return;
    this.video.currentTime = target;
    this.#stalledFor = 0;
    if (this.video.seeking) {
      await new Promise<void>((resolve, reject) => {
        const finish = () => {
          clearTimeout(timer);
          seek.signal.removeEventListener('abort', finish);
          this.video.removeEventListener('seeked', finish);
          resolve();
        };
        const timer = setTimeout(() => {
          this.video.removeEventListener('seeked', finish);
          this.fail();
          reject(new Error('Demo seek timed out'));
        }, 5_000);
        seek.signal.addEventListener('abort', finish, { once: true });
        this.video.addEventListener('seeked', finish, { once: true });
      });
    }
    if (seek.signal.aborted) return;
    if (Math.abs(this.video.currentTime - target) > 0.25) {
      this.fail();
      throw new Error('Demo seek did not reach the requested frame');
    }
    this.#lastPosition = this.video.currentTime;
  }

  /**
   * Only a visible stall counts toward the 30-second timeout. Background
   * tabs, intentional pauses and a refused start never time out.
   */
  update(elapsed: number): void {
    if (!this.active || this.failed || this.paused || this.refused) return;
    if (this.video.error || this.video.ended) return this.fail();
    // At 120 Hz even uninterrupted playback advances by less than 10 ms per frame.
    const position = this.video.currentTime;
    if (position > this.#lastPosition) this.#stalledFor = 0;
    else this.#stalledFor += elapsed;
    this.#lastPosition = position;
    if (this.#stalledFor >= 30) this.fail();
  }

  /** A cue cannot fire before a decoded frame at its actual media timestamp. */
  reached(seconds: number): boolean {
    return (
      !this.failed &&
      this.video.readyState >= 2 &&
      !this.video.seeking &&
      this.video.currentTime >= seconds
    );
  }

  private resume(): void {
    if (!this.active || this.paused || this.failed || this.refused || this.#trying) return;
    this.#trying = true;
    const generation = this.#generation;
    void this.video
      .play()
      .then(() => {
        if (!this.active || this.paused || this.failed) this.video.pause();
      })
      .catch((error: unknown) => {
        // A pause/navigation while play() is pending may reject it harmlessly.
        if (!this.active || this.paused || generation !== this.#generation) return;
        // Autoplay refused: wait for a tap rather than give up on the film.
        if (error instanceof DOMException && error.name === 'NotAllowedError') {
          this.refused = true;
          this.needsTap();
        } else this.fail();
      })
      .finally(() => {
        this.#trying = false;
        if (
          generation !== this.#generation &&
          this.active &&
          !this.paused &&
          !this.failed &&
          !this.refused
        )
          this.resume();
      });
  }

  private fail(): void {
    if (this.failed) return;
    this.failed = true;
    this.video.pause();
    this.unavailable();
  }
}
