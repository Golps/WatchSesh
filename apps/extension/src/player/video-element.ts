import type { PlayerControls } from './player-sync';

/**
 * Plays, pauses and seeks through the <video> element itself. Right for
 * players that follow their element (YouTube, Disney+, HBO Max and the other
 * subscription services); Netflix is the exception and goes through Cadmium.
 * `content` returns the video only while it shows the media, never an ad.
 */
export function videoElementControls(content: () => HTMLVideoElement | null): PlayerControls {
  return {
    play: (onBlocked) => {
      const current = content();
      if (!current?.paused) return;
      void current.play().catch((error: unknown) => {
        if (error instanceof DOMException && error.name === 'NotAllowedError') onBlocked?.();
      });
    },
    pause: () => content()?.pause(),
    seek: (sec) => {
      const current = content();
      if (!current) return;
      const end = Number.isFinite(current.duration) ? current.duration : sec;
      current.currentTime = Math.max(0, Math.min(sec, end));
    },
    setRate: (rate) => {
      const current = content();
      if (current && current.playbackRate !== rate) current.playbackRate = rate;
    },
  };
}
