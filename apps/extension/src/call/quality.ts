/**
 * The movie comes first. Each viewer picks how much call video to receive:
 * sharp tiles, small tiles, or none (voice only). A stalled movie or a
 * struggling link steps down one level at a time; a calm stretch steps back up.
 * Voice is never dropped here: it costs a few dozen kbps, a rounding error next
 * to the movie.
 */
export type CallQuality = 'high' | 'low' | 'audio';

const LEVELS: readonly CallQuality[] = ['high', 'low', 'audio'];

// Simulcast layer names, best first, as the camera sends them. The server asks
// the SFU to fall back down the alphabet, so a missing layer degrades gracefully.
export const VIDEO_LAYER: Record<Exclude<CallQuality, 'audio'>, string> = { high: 'a', low: 'b' };

// Page zero includes the local tile. Every other page has four remote tiles.
export const CALL_PAGE_SIZE = 4;
export const QUALITY_SAMPLE_MS = 2_000;
// Give a step down time to take effect before judging it.
const STEP_DOWN_GAP_MS = 4_000;
// Climb back slowly so quality doesn't flap; slower still after the movie stalled.
const STEP_UP_AFTER_MS = 30_000;
const STEP_UP_AFTER_STALL_MS = 60_000;
const MAX_LOSS = 0.04;
const MAX_ROUND_TRIP_SEC = 0.5;

export type QualitySample = {
  movieStalled: boolean;
  /** Fraction of incoming call packets lost since the last sample. */
  loss: number;
  roundTripSec: number | null;
};

export type QualityState = {
  quality: CallQuality;
  changedAt: number;
  troubleAt: number;
  stalledAt: number;
};

export function initialQuality(): QualityState {
  return { quality: 'high', changedAt: -Infinity, troubleAt: -Infinity, stalledAt: -Infinity };
}

export function stepQuality(state: QualityState, sample: QualitySample, now: number): QualityState {
  const congested =
    sample.loss > MAX_LOSS ||
    (sample.roundTripSec !== null && sample.roundTripSec > MAX_ROUND_TRIP_SEC);
  const level = LEVELS.indexOf(state.quality);

  if (sample.movieStalled || congested) {
    const next = {
      ...state,
      troubleAt: now,
      stalledAt: sample.movieStalled ? now : state.stalledAt,
    };
    if (level === LEVELS.length - 1 || now - state.changedAt < STEP_DOWN_GAP_MS) return next;
    return { ...next, quality: LEVELS[level + 1]!, changedAt: now };
  }

  const calmFor = now - Math.max(state.troubleAt, state.changedAt);
  const needed =
    now - state.stalledAt < STEP_UP_AFTER_STALL_MS ? STEP_UP_AFTER_STALL_MS : STEP_UP_AFTER_MS;
  if (level === 0 || calmFor < needed) return state;
  return { ...state, quality: LEVELS[level - 1]!, changedAt: now };
}

type Counters = { lost: number; received: number };

/** Reads loss and round trip from the call connection, as deltas since the last read. */
export class LinkStats {
  #last = new Map<string, Counters>();
  #connection: RTCPeerConnection | null = null;

  async read(connection: RTCPeerConnection): Promise<Omit<QualitySample, 'movieStalled'>> {
    const counters = new Map<string, Counters>();
    let lost = 0;
    let received = 0;
    let roundTripSec: number | null = null;
    const report = await connection.getStats();
    for (const stat of report.values()) {
      if (stat.type === 'inbound-rtp') {
        // Count only streams present in both samples. Adding or removing a
        // page of cameras must not look like sudden loss on the remaining link.
        const current = { lost: stat.packetsLost ?? 0, received: stat.packetsReceived ?? 0 };
        counters.set(stat.id, current);
        const last = connection === this.#connection ? this.#last.get(stat.id) : null;
        if (last && current.received >= last.received) {
          lost += Math.max(0, current.lost - last.lost);
          received += current.received - last.received;
        }
      } else if (stat.type === 'candidate-pair' && stat.nominated && stat.state === 'succeeded') {
        roundTripSec = stat.currentRoundTripTime ?? roundTripSec;
      }
    }
    this.#last = counters;
    this.#connection = connection;
    const total = lost + received;
    return { loss: total > 0 ? lost / total : 0, roundTripSec };
  }
}
