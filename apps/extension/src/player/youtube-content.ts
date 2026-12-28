/** Ads and SPA navigation can reuse the same element with a different clock. */
export type YouTubeSample = {
  media: string | null;
  displayedMedia: string | null;
  source: string;
  duration: number;
  position?: number;
  readyState: number;
  ad: boolean;
  live: boolean;
  /** Visible native content duration, independent of the media resource URL. */
  contentDuration?: number | null;
};

const CONFIRM_MS = 1_200;
const RECOVERY_HINT_MS = 6_000;

export class YouTubeContentGate {
  #last: YouTubeSample | null = null;
  #trusted: { sample: YouTubeSample; at: number } | null = null;
  #navigation: YouTubeSample | null = null;
  #ad: YouTubeSample | null = null;
  #blocked = false;
  #uncertainSince: number | null = null;
  #candidateSince: number | null = null;

  get needsReload(): boolean {
    return this.#uncertainSince !== null && Date.now() - this.#uncertainSince >= RECOVERY_HINT_MS;
  }

  ready(sample: YouTubeSample, contentEvent = false): boolean {
    // A retained miniplayer can fire media events on Search or Home. Keep
    // observing ads, but never let them replace the last trusted title.
    const prior = this.#trusted?.sample;
    const retained =
      !sample.media &&
      prior &&
      (sample.ad ||
        this.#ad?.source === sample.source ||
        (!sample.live &&
          prior.source === sample.source &&
          prior.duration === sample.duration &&
          (!sample.displayedMedia || sample.displayedMedia === prior.media)));
    if (!retained && this.#last && this.#last.media !== sample.media) {
      this.#navigation = prior ?? this.#last;
      this.#trusted = null;
      this.#blocked = true;
      this.#uncertainSince = null;
      this.#candidateSince = null;
    }
    if (!retained) this.#last = sample;
    if (sample.ad) {
      if (
        this.#ad?.source !== sample.source ||
        (Number.isFinite(sample.duration) && sample.duration > 0)
      )
        this.#ad = sample;
      this.#blocked = true;
      this.#uncertainSince = null;
      this.#candidateSince = null;
      return false;
    }
    if (
      !sample.media ||
      !sample.source ||
      sample.displayedMedia !== sample.media ||
      sample.live ||
      !Number.isFinite(sample.duration) ||
      sample.duration <= 0
    ) {
      this.#candidateSince = null;
      return false;
    }

    const previous = this.#navigation;
    const ad = this.#ad;
    const reusedTitle = previous !== null && sample.source === previous.source;
    const reusedAd = ad !== null && sample.source === ad.source;
    const now = Date.now();
    if (reusedTitle || reusedAd) {
      this.#uncertainSince ??= now;
      const nativeDuration = sample.contentDuration;
      const matchesNative =
        typeof nativeDuration === 'number' &&
        nativeDuration > 0 &&
        Math.abs(nativeDuration - sample.duration) <= 1;
      let needsConfirmation = false;
      if (sample.readyState < 2) return this.#wait();
      if (reusedTitle) {
        // The native clock is rounded to seconds, but the decoded duration is precise.
        // An equal-length title can also be identified by the decoder returning to its start.
        const change = Math.abs(previous.duration - sample.duration);
        const restarted =
          sample.position !== undefined &&
          previous.position !== undefined &&
          sample.position <= 3 &&
          previous.position - sample.position > 2;
        if (!matchesNative || !(change > 0.01 || restarted)) return this.#wait();
        needsConfirmation = change <= 1;
      }
      if (
        reusedAd &&
        !(
          matchesNative &&
          Number.isFinite(ad.duration) &&
          ad.duration > 0 &&
          Math.abs(ad.duration - sample.duration) > 1
        )
      ) {
        // The service can show an ad UI over the original movie without changing
        // its resource. Only resume that movie if its last trusted clock fits.
        const trusted = this.#trusted;
        if (
          !trusted ||
          trusted.sample.media !== sample.media ||
          trusted.sample.source !== sample.source ||
          Math.abs(trusted.sample.duration - sample.duration) > 0.01 ||
          trusted.sample.position === undefined ||
          sample.position === undefined ||
          (nativeDuration != null && !matchesNative)
        )
          return this.#wait();
        const moved = sample.position - trusted.sample.position;
        const elapsed = Math.max(0, now - trusted.at) / 1000;
        // At a pause the original position survives; a continuing decoder
        // advances by elapsed time. An unrelated ad clock often starts at zero.
        if (!Number.isFinite(moved) || (Math.abs(moved) > 2 && Math.abs(moved - elapsed) > 2))
          return this.#wait();
        needsConfirmation = true;
      }
      if (needsConfirmation) {
        this.#candidateSince ??= now;
        if (now - this.#candidateSince < CONFIRM_MS) return false;
      }
    }

    if (contentEvent || sample.readyState >= 2 || (ad !== null && sample.source !== ad.source)) {
      this.#blocked = false;
      this.#ad = null;
      this.#navigation = null;
      this.#uncertainSince = null;
      this.#candidateSince = null;
    }
    if (!this.#blocked && sample.readyState >= 2) this.#trusted = { sample, at: now };
    return !this.#blocked;
  }

  #wait(): false {
    this.#candidateSince = null;
    return false;
  }

  loading(): void {
    this.#candidateSince = null;
    this.#blocked = true;
  }
}
