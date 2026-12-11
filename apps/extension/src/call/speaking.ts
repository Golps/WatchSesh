import { SvelteSet } from 'svelte/reactivity';

// Level above which someone counts as talking, and how long the ring lingers
// after they stop so it doesn't flicker between words.
const SPEAKING_LEVEL = 0.02;
const HOLD_MS = 300;
const SAMPLE_MS = 50;

/** Tracks who is talking from their audio level, for the rings in the call strip. */
export class SpeakingMeter {
  readonly active = new SvelteSet<string>();
  // Analysers fill the whole buffer and are read one at a time.
  readonly #samples = new Float32Array(2048);
  #context: AudioContext | null = null;
  #sources = new Map<
    string,
    { source: MediaStreamAudioSourceNode; analyser: AnalyserNode; lastHeard: number }
  >();
  #timer: ReturnType<typeof setInterval> | null = null;

  watch(id: string, track: MediaStreamTrack): void {
    this.unwatch(id);
    // Level indicators are optional when a browser cannot create a Web Audio graph.
    try {
      this.#context ??= new AudioContext();
      void this.#context.resume().catch(() => undefined);
      const source = this.#context.createMediaStreamSource(new MediaStream([track]));
      const analyser = this.#context.createAnalyser();
      analyser.fftSize = this.#samples.length;
      source.connect(analyser);
      this.#sources.set(id, { source, analyser, lastHeard: -Infinity });
      this.#timer ??= setInterval(() => this.#sample(), SAMPLE_MS);
    } catch {
      this.active.delete(id);
    }
  }

  unwatch(id: string): void {
    const entry = this.#sources.get(id);
    if (!entry) return;
    entry.source.disconnect();
    this.#sources.delete(id);
    this.active.delete(id);
    if (!this.#sources.size && this.#timer !== null) {
      clearInterval(this.#timer);
      this.#timer = null;
    }
  }

  stop(): void {
    for (const id of this.#sources.keys()) this.unwatch(id);
    void this.#context?.close().catch(() => undefined);
    this.#context = null;
  }

  #sample(): void {
    const now = performance.now();
    const samples = this.#samples;
    for (const [id, entry] of this.#sources) {
      entry.analyser.getFloatTimeDomainData(samples);
      let sum = 0;
      for (const sample of samples) sum += sample * sample;
      if (Math.sqrt(sum / samples.length) > SPEAKING_LEVEL) entry.lastHeard = now;
      const talking = now - entry.lastHeard < HOLD_MS;
      if (talking) this.active.add(id);
      else this.active.delete(id);
    }
  }
}
