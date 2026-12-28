import type { ContentScriptContext } from 'wxt/utils/content-script-context';
import { SERVICES, type StreamStop } from '@watchsesh/shared';
import { sendMessage } from '../messaging';
import { CADMIUM_SOURCE, type CadmiumAsk } from './netflix-cadmium';
import { classifyStreamStop, readWatchPageText } from './netflix-stops';
import type { PlayerService } from './watch-page';

const STOP_CHECK_EVERY = 1_000;

function ask(request: CadmiumAsk): void {
  window.postMessage({ source: CADMIUM_SOURCE, ask: request }, window.origin);
}

function netflixVideo(): HTMLVideoElement | null {
  return (
    document.querySelector<HTMLVideoElement>('[data-uia="video-canvas"] video') ??
    document.querySelector<HTMLVideoElement>('video')
  );
}

/** Netflix's watch page: every control goes through Cadmium in the page's world. */
export function netflixService(): PlayerService {
  // Set while Netflix shows its own screen instead of the show. The player then
  // reports nothing, so a stop never pauses or holds anyone.
  let stopped: StreamStop | null = null;
  return {
    id: 'netflix',
    video: netflixVideo,
    controls: () => ({
      play: () => ask({ do: 'play' }),
      cancel: () => ask({ do: 'cancel' }),
      pause: () => ask({ do: 'pause' }),
      seek: (sec) => ask({ do: 'seek', sec }),
      setRate: (rate) => ask({ do: 'rate', rate }),
    }),
    stopped: () => stopped !== null,
    install(ctx: ContentScriptContext, following) {
      let reported: StreamStop | null = null;
      // Netflix's error screens replace the player; a playing video means none is up.
      ctx.setInterval(() => {
        const video = netflixVideo();
        const onWatchPage = SERVICES.netflix.mediaIn(new URL(location.href)) !== null;
        stopped =
          onWatchPage && (!video || video.paused) ? classifyStreamStop(readWatchPageText()) : null;
        // An error can already be on screen when the room starts following this page.
        const next = following() ? stopped : null;
        if (next === reported) return;
        reported = next;
        if (next) void sendMessage('player:stopped', next).catch(() => undefined);
      }, STOP_CHECK_EVERY);
    },
  };
}
