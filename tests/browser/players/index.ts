import type { BrowserContext, Page } from '@playwright/test';
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';

/**
 * A streaming service as the browser tests see it: a stand-in for its watch
 * page (players/<id>.html) and where on that page its own controls are. Every
 * service WatchSesh supports gets an entry, and player-overlay.spec.ts runs the
 * same checks against each one.
 *
 * A fixture page offers `window.fixture.controls(visible)` to show or fade the
 * native controls, `window.fixture.restAfter(ms)` to let them rest by
 * themselves after a still pointer, with optional retention on hover,
 * `window.fixture.rerender()` to replace them, and `window.fixture.keys()` for
 * how many key presses reached the page.
 */
export type Player = {
  readonly id: string;
  /** Requests to these URLs are answered by the fixture. */
  readonly pages: string;
  readonly watchUrl: string;
  /** When an invite opens a different origin than the host's watch page. */
  readonly guestUrl?: string;
  /** The box the video plays in. */
  readonly player: string;
  /** The native controls that fade when the viewer rests; the chat button lives inside. */
  readonly controls: string;
  /** A native button beside the chat button, which it must match. */
  readonly neighbour: string;
  /** A service-specific visible ad marker, independent of the implementation selectors. */
  readonly adMarker?: string;
};

export const PLAYERS: readonly Player[] = [
  {
    id: 'netflix',
    pages: 'https://www.netflix.com/**',
    watchUrl: 'https://www.netflix.com/watch/80000001',
    player: '.watch-video',
    controls: '.watch-video--bottom-controls-container',
    neighbour: 'button[data-uia="control-next"]',
  },
  {
    id: 'youtube',
    pages: 'https://www.youtube.com/**',
    watchUrl: 'https://www.youtube.com/watch?v=aqz-KE-bpKQ',
    player: '#movie_player',
    controls: '.ytp-chrome-bottom',
    neighbour: 'button[aria-label="Settings"]',
  },
  {
    id: 'disneyplus',
    adMarker: '<span class="ad-badge-overlay">Ad</span>',
    pages: 'https://www.disneyplus.com/**',
    watchUrl: 'https://www.disneyplus.com/play/7a1b2c3d-4e5f-6789-abcd-ef0123456789',
    player: 'disney-web-player',
    controls: '.controls',
    neighbour: 'audio-subtitles-button',
  },
  {
    id: 'hbomax',
    adMarker: '<span data-testid="player-ux-ad-badge">Ad</span>',
    pages: 'https://play.hbomax.com/**',
    watchUrl:
      'https://play.hbomax.com/video/watch/1a2b3c4d-0000-4000-8000-00000000000a/5e6f7a8b-0000-4000-8000-00000000000b',
    player: '[data-testid="playerContainer"]',
    controls: '.player-controls',
    neighbour: 'button[data-testid="player-ux-track-selector-button"]',
  },
  {
    id: 'hulu',
    adMarker: '<span class="AdUnitView">Ad</span>',
    pages: 'https://www.hulu.com/**',
    watchUrl: 'https://www.hulu.com/watch/0f1e2d3c-4b5a-4968-8776-655443322110',
    player: '#web-player-app',
    controls: '.ControlsContainer',
    neighbour: 'button[data-testid="settings-button"]',
  },
  {
    id: 'primevideo',
    adMarker: '<span class="atvwebplayersdk-ad-timer">Ad</span>',
    pages: 'https://www.amazon.com/gp/video/**',
    watchUrl: 'https://www.amazon.com/gp/video/detail/B0ABCDEF12',
    guestUrl: 'https://www.primevideo.com/detail/B0ABCDEF12',
    player: '#dv-web-player',
    controls: '.atvwebplayersdk-hideabletopbuttons-container',
    neighbour: 'button.atvwebplayersdk-subtitleaudiomenu-button',
  },
  {
    id: 'paramountplus',
    adMarker: '<span class="ad-indicator">Ad</span>',
    pages: 'https://www.paramountplus.com/**',
    watchUrl: 'https://www.paramountplus.com/shows/video/Abc_123xyz/',
    player: '.video__player-area',
    controls: '.controls-manager',
    neighbour: 'button.btn-captions',
  },
  {
    id: 'peacock',
    adMarker: '<span class="playback-ad-indicator">Ad</span>',
    pages: 'https://www.peacocktv.com/**',
    watchUrl:
      'https://www.peacocktv.com/watch/playback/vod/GMO_00000000224126_02_HDSDR/1d2c3b4a-0000-4000-8000-000000000001',
    player: '.playback-container',
    controls: '.playback-controls',
    neighbour: 'button.playback-captions-and-audio',
  },
];

declare global {
  interface Window {
    fixture: {
      controls(visible: boolean): void;
      restAfter(ms: number, keepOnHover?: boolean): void;
      rerender(): void;
      keys(): number;
    };
  }
}

/** Inspect the decoder itself, independently of the room's intended timeline. */
export const media = (page: Page) =>
  page.locator('video').evaluate((v: HTMLVideoElement) => ({
    paused: v.paused,
    pos: v.currentTime,
    playable: v.readyState >= 2 && !v.seeking,
  }));

/** Answers a service's pages with its fixture and its video with real footage. */
export async function servePlayer(
  context: BrowserContext,
  player: Player,
  controlStyles = '',
): Promise<void> {
  const [page, controlScript, footage] = await Promise.all([
    readFile(resolve(`tests/browser/players/${player.id}.html`), 'utf8'),
    readFile(resolve('tests/browser/players/controls.js'), 'utf8'),
    readFile(resolve('apps/web/public/media/tears-of-steel-e21563e57d4d.mp4')),
  ]);
  await context.route(player.pages, async (route) => {
    const request = route.request();
    const path = new URL(request.url()).pathname;
    if (path.endsWith('/controls.js')) {
      await route.fulfill({ contentType: 'application/javascript', body: controlScript });
      return;
    }
    if (!path.endsWith('.mp4')) {
      await route.fulfill({
        contentType: 'text/html',
        body: controlStyles
          ? page.replace('</head>', '<style>' + controlStyles + '</style></head>')
          : page,
      });
      return;
    }
    const range = /bytes=(\d+)-(\d*)/.exec(request.headers()['range'] ?? '');
    const start = range ? Number(range[1]) : 0;
    const end = range?.[2] ? Math.min(Number(range[2]), footage.length - 1) : footage.length - 1;
    await route.fulfill({
      status: range ? 206 : 200,
      body: footage.subarray(start, end + 1),
      contentType: 'video/mp4',
      headers: {
        'Accept-Ranges': 'bytes',
        ...(range ? { 'Content-Range': `bytes ${start}-${end}/${footage.length}` } : {}),
      },
    });
  });
}
