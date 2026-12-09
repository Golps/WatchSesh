/**
 * The room's clock as seen from here, estimated NTP-style: each sample's
 * offset is read at the midpoint of its round trip, and the sample with the
 * shortest round trip wins, since it leaves the least room for one-sided delay.
 */
export class RoomClock {
  #offset = 0;
  #bestRoundTrip = Infinity;

  /** Forgets earlier samples, e.g. for a new connection. */
  reset(): void {
    this.#bestRoundTrip = Infinity;
  }

  /** One sample. `sentAt` and `receivedAt` are local `Date.now()` times. */
  observe(roomTime: number, sentAt: number, receivedAt: number, roomReceived = roomTime): void {
    // A password check or storage write can be much slower than the network.
    const processing = Math.max(0, roomTime - roomReceived);
    const roundTrip = receivedAt - sentAt - processing;
    if (roundTrip < 0 || roundTrip > this.#bestRoundTrip) return;
    this.#bestRoundTrip = roundTrip;
    this.#offset = roomTime + roundTrip / 2 - receivedAt;
  }

  /** Add to `Date.now()` to get room time. */
  get offset(): number {
    return this.#offset;
  }

  /** The shortest round trip seen, or null before any sample. */
  get roundTrip(): number | null {
    return Number.isFinite(this.#bestRoundTrip) ? Math.round(this.#bestRoundTrip) : null;
  }

  now(): number {
    return Date.now() + this.#offset;
  }
}
