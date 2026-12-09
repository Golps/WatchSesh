/** Serialize state writes, replacing unsent intermediate values with the latest. */
export class LatestWriter<T> {
  #pending: { value: T } | null = null;
  #running = false;
  #wake: (() => void) | null = null;
  constructor(
    private readonly write: (value: T) => Promise<void>,
    private readonly failed: (error: unknown) => void,
    private readonly retry?: {
      delays: readonly number[];
      when: (error: unknown, value: T) => boolean;
    },
  ) {}
  set(value: T): void {
    this.#pending = { value };
    // A newer toggle or leave must not wait behind a failed state's backoff.
    this.#wake?.();
    if (!this.#running) void this.#drain();
  }
  async #drain(): Promise<void> {
    this.#running = true;
    while (this.#pending) {
      const { value } = this.#pending;
      this.#pending = null;
      for (let attempt = 0; ; attempt++) {
        try {
          await this.write(value);
          break;
        } catch (error) {
          const delay = this.retry?.delays[attempt];
          if (this.#pending || delay === undefined || !this.retry?.when(error, value)) {
            this.failed(error);
            break;
          }
          await new Promise<void>((resolve) => {
            const timer = setTimeout(() => {
              this.#wake = null;
              resolve();
            }, delay);
            this.#wake = () => {
              clearTimeout(timer);
              this.#wake = null;
              resolve();
            };
          });
          if (this.#pending) break;
        }
      }
    }
    this.#running = false;
  }
}
