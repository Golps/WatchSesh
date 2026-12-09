/** Ads and SPA navigation can reuse the same element with a different clock. */
export type YouTubeSample = {
  media: string | null;
  displayedMedia: string | null;
  source: string;
  duration: number;
  readyState: number;
  ad: boolean;
  live: boolean;
  /** Visible native content duration, independent of the media resource URL. */
  contentDuration?: number | null;
};

export class YouTubeContentGate {
  #media: string | null | undefined;
  #blocked = false;
  #adSource: string | null = null;
  #adDuration: number | null = null;
  #navigationSource: string | null = null;
  #lastSource: string | null = null;
  #lastDuration: number | null = null;
  #navigationDuration: number | null = null;

  ready(sample: YouTubeSample, contentEvent = false): boolean {
    const changed = this.#media !== undefined && this.#media !== sample.media;
    this.#media = sample.media;
    if (changed) {
      this.#blocked = true;
      this.#navigationSource = this.#lastSource;
      this.#navigationDuration = this.#lastDuration;
    }
    this.#lastSource = sample.source;
    this.#lastDuration = sample.duration;
    if (sample.ad) {
      this.#adSource = sample.source;
      if (Number.isFinite(sample.duration) && sample.duration > 0)
        this.#adDuration = sample.duration;
      this.#blocked = true;
      return false;
    }
    if (
      !sample.media ||
      !sample.source ||
      sample.displayedMedia !== sample.media ||
      sample.live ||
      !Number.isFinite(sample.duration) ||
      sample.duration <= 0
    )
      return false;
    // Late canplay/metadata events can still belong to the previous resource.
    if (sample.source === this.#navigationSource) {
      // A reused MediaSource is safe only after both native and decoded clocks
      // agree on a changed duration. The page identity alone can update early.
      if (
        sample.readyState < 2 ||
        sample.contentDuration == null ||
        !Number.isFinite(sample.contentDuration) ||
        Math.abs(sample.duration - sample.contentDuration) > 1 ||
        this.#navigationDuration === null ||
        Math.abs(sample.duration - this.#navigationDuration) <= 1
      )
        return false;
    }
    if (sample.source === this.#adSource) {
      // YouTube can splice an ad and the show through one MediaSource URL.
      // A late media event alone is not proof: require the non-ad native clock
      // to agree with decoded content before releasing that resource.
      if (
        sample.readyState < 2 ||
        sample.contentDuration == null ||
        !Number.isFinite(sample.contentDuration) ||
        Math.abs(sample.duration - sample.contentDuration) > 1 ||
        this.#adDuration === null ||
        Math.abs(sample.duration - this.#adDuration) <= 1
      )
        return false;
    }
    // An event after the ad, or a new media resource, establishes the content clock.
    // URL navigation alone never makes an old element's clock trustworthy.
    // A listener can miss the event while the page reuses/initializes its video.
    // Current decoded data recovers ordinary loading only after any quarantined
    // resource has passed the independent clock checks above.
    const loadedNow = sample.readyState >= 2;
    if (
      contentEvent ||
      loadedNow ||
      (this.#adSource !== null && sample.source !== this.#adSource)
    ) {
      this.#blocked = false;
      this.#adSource = null;
      this.#adDuration = null;
      this.#navigationSource = null;
      this.#navigationDuration = null;
    }
    return !this.#blocked;
  }

  loading(): void {
    this.#blocked = true;
  }
}
