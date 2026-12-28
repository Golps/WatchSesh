import assert from 'node:assert/strict';
import test, { type TestContext } from 'node:test';
import { html5Service } from '../apps/extension/src/player/html5-player';
import { PLAYERS, type PlayerSpec } from '../apps/extension/src/player/players';

function decoder(pos: number, visible: boolean, ...selectors: string[]) {
  return {
    id: selectors.includes('video#content-video-player') ? 'content-video-player' : '',
    isConnected: true,
    currentTime: pos,
    duration: 300,
    visible,
    matches: (selector: string) => selectors.includes(selector),
    getClientRects: () => [{}],
    getBoundingClientRect: () => ({ width: 640, height: 360 }),
    checkVisibility() {
      return this.visible;
    },
  };
}

function player(t: TestContext, spec: PlayerSpec, videos: ReturnType<typeof decoder>[]) {
  const root = {
    getClientRects: () => [{}],
    querySelectorAll(selector: string) {
      return videos.filter((video) => selector.split(', ').some(video.matches));
    },
  };
  const previous = Object.getOwnPropertyDescriptor(globalThis, 'document');
  Object.defineProperty(globalThis, 'document', {
    configurable: true,
    value: { querySelectorAll: (selector: string) => (selector === spec.player ? [root] : []) },
  });
  t.after(() => {
    if (previous) Object.defineProperty(globalThis, 'document', previous);
    else Reflect.deleteProperty(globalThis, 'document');
  });
  return html5Service(spec);
}

test('Hulu prefers the visible content decoder across its two explicit selectors', (t) => {
  const retired = decoder(15, false, 'video#content-video-player', 'video:not(#ad-video-player)');
  const movie = decoder(
    60,
    true,
    'video.content-video-player',
    'video.content-video-player:not(#ad-video-player)',
    'video:not(#ad-video-player)',
  );
  const ad = decoder(12, true, 'video#ad-video-player:not([hidden])');
  const service = player(t, PLAYERS.hulu, [movie, retired, ad]);
  assert.equal(service.ad?.(), true);
  assert.equal(service.video(), movie);
  const controls = service.controls(service.video);
  controls.seek(100);
  assert.equal(movie.currentTime, 60);
  ad.visible = false;
  controls.seek(100);
  assert.deepEqual([retired.currentTime, movie.currentTime, ad.currentTime], [15, 100, 12]);
  retired.visible = true;
  assert.equal(service.video(), retired);
  retired.visible = movie.visible = false;
  assert.equal(service.video(), retired);
});

for (const id of ['disneyplus', 'primevideo'] as const) {
  test(`${id}: an unmarked visible ad cannot displace its more specific content decoder`, (t) => {
    const spec = PLAYERS[id];
    const movie = decoder(60, false, spec.video[0]!);
    const ad = decoder(12, true, spec.video.at(-1)!);
    const service = player(t, spec, [movie, ad]);
    assert.equal(service.ad?.(), false);
    service.controls(service.video).seek(100);
    assert.deepEqual([movie.currentTime, ad.currentTime], [100, 12]);
  });
}
