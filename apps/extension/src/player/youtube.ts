import { SERVICES } from '@watchsesh/shared';
import { videoElementControls } from './video-element';
import type { PlayerService } from './watch-page';
import { YouTubeContentGate, type YouTubeSample } from './youtube-content';

export function youtubeVideo(): HTMLVideoElement | null {
  return document.querySelector<HTMLVideoElement>('#movie_player video.html5-main-video');
}

export function youtubeAd(): boolean {
  const player = document.querySelector('#movie_player');
  return (
    !!player &&
    (player.classList.contains('ad-showing') || player.classList.contains('ad-interrupting'))
  );
}

/** Read the service's visible duration without calling private player APIs. */
export function youtubeClockDuration(text: string | null | undefined): number | null {
  if (!text || !/^\d+(?::\d{2}){1,2}$/.test(text.trim())) return null;
  const seconds = text
    .trim()
    .split(':')
    .reduce((value, part) => value * 60 + Number(part), 0);
  return seconds > 0 && Number.isFinite(seconds) ? seconds : null;
}

/** Desktop watch pages only: Shorts, live/DVR and embeds have different timelines. */
export function youtubeSample(video: HTMLVideoElement): YouTubeSample {
  const player = document.querySelector('#movie_player');
  return {
    media: location.pathname === '/watch' ? SERVICES.youtube.mediaIn(new URL(location.href)) : null,
    displayedMedia: document.querySelector('ytd-watch-flexy')?.getAttribute('video-id') ?? null,
    source: video.currentSrc,
    duration: video.duration,
    position: video.currentTime,
    readyState: video.readyState,
    contentDuration: youtubeClockDuration(player?.querySelector('.ytp-time-duration')?.textContent),
    ad: youtubeAd(),
    live:
      !!player?.classList.contains('ytp-live') ||
      !!player?.querySelector('.ytp-live-badge:not([disabled])')?.getClientRects().length,
  };
}

// Up next is picked for each viewer, so autoplay would send everyone in a sesh
// to a different video. Its countdown is cancelled there; whoever picks the
// next video takes everyone along.
const UP_NEXT_CANCEL = '.ytp-autonav-endscreen-upnext-cancel-button';
const UP_NEXT_CHECK_EVERY = 500;

export function youtubeService(reloadHint?: (visible: boolean) => void): PlayerService {
  const gate = new YouTubeContentGate();
  const ready = (video: HTMLVideoElement) => gate.ready(youtubeSample(video));
  return {
    id: 'youtube',
    video: youtubeVideo,
    ready,
    async navigate(mediaId) {
      const app = document.querySelector('ytd-app');
      if (!app || location.hostname !== 'www.youtube.com') return false;
      // The native router keeps the player page and extension call document
      // alive. Confirm URL adoption; unsupported layouts use normal navigation.
      app.dispatchEvent(
        new CustomEvent('yt-navigate', {
          bubbles: true,
          composed: true,
          detail: { endpoint: { watchEndpoint: { videoId: mediaId } } },
        }),
      );
      const until = Date.now() + 1_500;
      while (Date.now() < until) {
        if (SERVICES.youtube.mediaIn(new URL(location.href)) === mediaId) return true;
        await new Promise((resolve) => setTimeout(resolve, 50));
      }
      return false;
    },
    controls: (video) => {
      const content = () => {
        const current = video();
        return current && ready(current) ? current : null;
      };
      return videoElementControls(content);
    },
    ad: youtubeAd,
    install(ctx, following) {
      ctx.setInterval(() => {
        const active = following();
        reloadHint?.(active && gate.needsReload);
        if (!active) return;
        const cancel = document.querySelector<HTMLElement>(UP_NEXT_CANCEL);
        if (cancel?.getClientRects().length) cancel.click();
      }, UP_NEXT_CHECK_EVERY);
      for (const event of ['loadstart', 'emptied'])
        ctx.addEventListener(
          document,
          event,
          (e) => {
            if (e.target === youtubeVideo()) gate.loading();
          },
          { capture: true },
        );
      for (const event of ['loadedmetadata', 'durationchange', 'canplay'])
        ctx.addEventListener(
          document,
          event,
          (e) => {
            const current = youtubeVideo();
            if (e.target === current && current) gate.ready(youtubeSample(current), true);
          },
          { capture: true },
        );
    },
  };
}
