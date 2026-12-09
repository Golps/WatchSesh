/** Gentle local-only tones. Browsers require a prior interaction to unlock audio. */
export class NotificationSounds {
  #context: AudioContext | null = null;
  #ringTimer: ReturnType<typeof setInterval> | null = null;
  #lastMessage = -Infinity;

  unlock(): void {
    this.#context ??= new AudioContext();
    if (this.#context.state === 'suspended') void this.#context.resume().catch(() => undefined);
  }

  message(): void {
    if (Date.now() - this.#lastMessage < 1_500) return;
    this.#lastMessage = Date.now();
    this.ping();
  }

  ping(): void {
    this.#tone(740, 0, 0.18);
    this.#tone(988, 0.07, 0.22);
  }

  ring(): void {
    this.stopRing();
    let count = 0;
    const pulse = () => {
      this.#tone(523, 0, 0.22);
      this.#tone(659, 0.16, 0.3);
      if (++count >= 3) this.stopRing();
    };
    pulse();
    this.#ringTimer = setInterval(pulse, 2_400);
  }

  stopRing(): void {
    if (this.#ringTimer !== null) clearInterval(this.#ringTimer);
    this.#ringTimer = null;
  }

  close(): void {
    this.stopRing();
    void this.#context?.close().catch(() => undefined);
    this.#context = null;
  }

  #tone(frequency: number, delay: number, duration: number): void {
    const context = this.#context;
    if (!context || context.state !== 'running') return;
    const start = context.currentTime + delay;
    const oscillator = context.createOscillator();
    const gain = context.createGain();
    oscillator.type = 'sine';
    oscillator.frequency.value = frequency;
    gain.gain.setValueAtTime(0, start);
    gain.gain.linearRampToValueAtTime(0.045, start + 0.012);
    gain.gain.exponentialRampToValueAtTime(0.001, start + duration);
    oscillator.connect(gain).connect(context.destination);
    oscillator.start(start);
    oscillator.stop(start + duration + 0.02);
    oscillator.addEventListener(
      'ended',
      () => {
        oscillator.disconnect();
        gain.disconnect();
      },
      { once: true },
    );
  }
}
