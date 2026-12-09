import { playerAd, playerVideo, type PlayerSpec } from './players';
import { videoElementControls } from './video-element';
import type { PlayerService } from './watch-page';

/**
 * Playback for a service whose player follows its own <video> element. The
 * element's clock is the media's clock while no ad plays; during an ad the
 * room waits (see waits.ts) and nothing is sent to the player. These
 * services' next episode is the same for everyone, so their own autoplay is
 * left alone: whoever reaches it first takes the sesh along.
 */
export function html5Service(spec: PlayerSpec): PlayerService {
  return {
    id: spec.id,
    video: () => playerVideo(spec),
    controls: (video) =>
      videoElementControls(() => {
        const current = video();
        return current?.isConnected && !playerAd(spec) ? current : null;
      }),
    ad: () => playerAd(spec),
  };
}
