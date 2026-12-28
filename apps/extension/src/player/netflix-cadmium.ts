import { z } from 'zod/mini';

// Runs in the watch page's own world, where Netflix's player (Cadmium) lives.
// The extension's script asks it for play, pause, seek and speed over window
// messages. Netflix breaks ("Whoops, something went wrong") when a script
// moves the video element's clock, so seeks only ever go through Cadmium.

/** The part of a Cadmium session this uses; the rest is read when present. */
type Session = {
  seek(ms: number): void;
  play(): unknown;
  pause(): void;
  getMovieId?(): number | string;
  getElement?(): Element | null;
  setPlaybackRate?(rate: number): void;
};

type Cadmium = {
  getAllPlayerSessionIds(): string[];
  getVideoPlayerBySessionId(id: string): Session | null | undefined;
};

type NetflixGlobal = {
  appContext?: { state?: { playerApp?: { getAPI?(): { videoPlayer?: Cadmium } } } };
};

export const CADMIUM_SOURCE = 'watchsesh:cadmium';

// Only the page listener validates requests. The sender shares the source
// and type without constructing a second copy of the schema.
export function cadmiumRequests() {
  return z.object({
    source: z.literal(CADMIUM_SOURCE),
    ask: z.discriminatedUnion('do', [
      z.object({ do: z.enum(['play', 'pause', 'cancel']) }),
      z.object({ do: z.literal('seek'), sec: z.number().check(z.gte(0)) }),
      z.object({ do: z.literal('rate'), rate: z.number().check(z.gte(0.5), z.lte(2)) }),
    ]),
  });
}

export type CadmiumAsk = z.output<ReturnType<typeof cadmiumRequests>>['ask'];

// The element sometimes lags behind Cadmium and would report a stale state;
// a single late check settles it on the newest command.
const SETTLE_AFTER = 150;

function attempt<T>(read: () => T): T | null {
  try {
    return read() ?? null;
  } catch {
    return null;
  }
}

function watchVideo(): HTMLVideoElement | null {
  return (
    document.querySelector<HTMLVideoElement>('[data-uia="video-canvas"] video') ??
    document.querySelector<HTMLVideoElement>('video')
  );
}

/**
 * Netflix keeps several sessions alive (the next episode preloading,
 * previews), so pick the one playing the URL's title, then one on screen.
 */
export function pickSession(
  cadmium: Cadmium,
  movieId: string | null,
  onScreen: (element: Element) => boolean,
): Session | null {
  let best: Session | null = null;
  let bestScore = -1;
  for (const id of attempt(() => cadmium.getAllPlayerSessionIds()) ?? []) {
    const session = attempt(() => cadmium.getVideoPlayerBySessionId(id));
    if (!session) continue;
    const element = attempt(() => session.getElement?.());
    const score =
      (movieId !== null && String(attempt(() => session.getMovieId?.())) === movieId ? 4 : 0) +
      (element && onScreen(element) ? 2 : 0) +
      (id.startsWith('watch') ? 1 : 0);
    if (score > bestScore) [best, bestScore] = [session, score];
  }
  return best;
}

function currentSession(): Session | null {
  const netflix = (window as { netflix?: NetflixGlobal }).netflix;
  const cadmium = attempt(() => netflix?.appContext?.state?.playerApp?.getAPI?.().videoPlayer);
  if (!cadmium) return null;
  const movieId = /^\/watch\/(\d+)/.exec(location.pathname)?.[1] ?? null;
  return pickSession(cadmium, movieId, (element) => element.closest('.watch-video') !== null);
}

function setPlaying(video: HTMLVideoElement, playing: boolean): void {
  if (playing && video.paused) void attempt(() => video.play())?.catch(() => undefined);
  else if (!playing && !video.paused) attempt(() => video.pause());
}

let latest = 0;

export function carryOut(ask: CadmiumAsk, session = currentSession(), video = watchVideo()): void {
  const turn = ++latest;
  switch (ask.do) {
    case 'cancel':
      return;
    case 'seek':
      // Without Cadmium there is no safe way to seek, so nothing happens.
      attempt(() => session?.seek(Math.round(ask.sec * 1000)));
      return;
    case 'rate':
      if (session?.setPlaybackRate && attempt(() => (session.setPlaybackRate!(ask.rate), true)))
        return;
      if (video && video.playbackRate !== ask.rate) video.playbackRate = ask.rate;
      return;
    default: {
      const playing = ask.do === 'play';
      const path = globalThis.location?.pathname;
      const source = video?.currentSrc;
      const done = session && attempt(() => (playing ? session.play() : session.pause(), true));
      if (!done) {
        if (video) setPlaying(video, playing);
        return;
      }
      // A same-page navigation can swap the episode or show a preview
      // before the next sync command. Only settle the original decoder.
      if (!video) return;
      setTimeout(() => {
        if (turn !== latest || globalThis.location?.pathname !== path) return;
        if (watchVideo() === video && video.currentSrc === source) setPlaying(video, playing);
      }, SETTLE_AFTER);
    }
  }
}

export function listenForCadmiumAsks(): void {
  const requestSchema = cadmiumRequests();
  window.addEventListener('message', (event: MessageEvent) => {
    if (event.source !== window || event.origin !== window.origin) return;
    const request = requestSchema.safeParse(event.data);
    if (request.success) carryOut(request.data.ask);
  });
}
