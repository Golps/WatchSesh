import assert from 'node:assert/strict';
import test from 'node:test';
import {
  SERVICE_PAGES,
  SERVICES,
  serviceIdSchema,
  servicePage,
  type ServiceId,
} from '../packages/shared/src/index';
import { isSeekGesture } from '../apps/extension/src/player/seek-gesture';
import { html5Service } from '../apps/extension/src/player/html5-player';
import { PLAYERS } from '../apps/extension/src/player/players';

test('the extension and room protocol use the same ordered service catalog', () => {
  const services = Object.values(SERVICES);
  assert.deepEqual(
    serviceIdSchema.options,
    services.map((service) => service.id),
  );
  assert.deepEqual(
    SERVICE_PAGES,
    services.flatMap((service) => service.pages),
  );
  assert.ok(!serviceIdSchema.safeParse('unknown').success);
});

// Each subscription service: a watch page it plays, the media id read from
// it, and pages of the same site that play nothing.
const WATCH: Record<
  Exclude<ServiceId, 'netflix' | 'youtube'>,
  { watch: string; media: string; canonical: string; other: string[] }
> = {
  disneyplus: {
    watch: 'https://www.disneyplus.com/en-gb/play/7a1b2c3d-4e5f-6789-abcd-ef0123456789',
    media: 'play/7a1b2c3d-4e5f-6789-abcd-ef0123456789',
    canonical: 'https://www.disneyplus.com/play/7a1b2c3d-4e5f-6789-abcd-ef0123456789',
    other: ['https://www.disneyplus.com/browse', 'https://www.disneyplus.com/browse/entity-123'],
  },
  hbomax: {
    watch:
      'https://play.hbomax.com/video/watch/1a2b3c4d-0000-4000-8000-00000000000a/5e6f7a8b-0000-4000-8000-00000000000b',
    media: '1a2b3c4d-0000-4000-8000-00000000000a/5e6f7a8b-0000-4000-8000-00000000000b',
    canonical:
      'https://play.hbomax.com/video/watch/1a2b3c4d-0000-4000-8000-00000000000a/5e6f7a8b-0000-4000-8000-00000000000b',
    other: ['https://play.hbomax.com/browse', 'https://play.max.com/show/1a2b3c4d'],
  },
  hulu: {
    watch: 'https://www.hulu.com/watch/0f1e2d3c-4b5a-4968-8776-655443322110',
    media: '0f1e2d3c-4b5a-4968-8776-655443322110',
    canonical: 'https://www.hulu.com/watch/0f1e2d3c-4b5a-4968-8776-655443322110',
    other: ['https://www.hulu.com/hub/movies', 'https://www.hulu.com/series/some-show-1234'],
  },
  primevideo: {
    watch: 'https://www.amazon.com/gp/video/detail/B0ABCDEF12/ref=atv_hm_hom_c?autoplay=1',
    media: 'B0ABCDEF12',
    canonical: 'https://www.primevideo.com/detail/B0ABCDEF12',
    other: ['https://www.amazon.com/gp/video/storefront', 'https://www.primevideo.com/'],
  },
  paramountplus: {
    watch: 'https://www.paramountplus.com/shows/video/Abc_123xyz/',
    media: 'shows/Abc_123xyz',
    canonical: 'https://www.paramountplus.com/shows/video/Abc_123xyz/',
    other: [
      'https://www.paramountplus.com/browse/',
      'https://www.paramountplus.com/shows/star-trek/',
    ],
  },
  peacock: {
    watch:
      'https://www.peacocktv.com/watch/playback/vod/GMO_00000000224126_02_HDSDR/1d2c3b4a-0000-4000-8000-000000000001',
    media: 'GMO_00000000224126_02_HDSDR/1d2c3b4a-0000-4000-8000-000000000001',
    canonical:
      'https://www.peacocktv.com/watch/playback/vod/GMO_00000000224126_02_HDSDR/1d2c3b4a-0000-4000-8000-000000000001',
    other: ['https://www.peacocktv.com/watch/tv'],
  },
};

for (const [id, page] of Object.entries(WATCH) as [
  keyof typeof WATCH,
  (typeof WATCH)[keyof typeof WATCH],
][]) {
  test(`${id}: reads the media from a watch page and links back to it`, () => {
    const found = servicePage(page.watch);
    assert.equal(found?.service.id, id);
    assert.equal(found?.mediaId, page.media);
    assert.ok(SERVICES[id].validMedia(page.media));
    assert.equal(SERVICES[id].watchUrl(page.media), page.canonical);
    // The canonical link plays the same media.
    assert.equal(servicePage(page.canonical)?.mediaId, page.media);
    assert.ok(page.media.length <= 96, 'media ids fit the wire');
  });

  test(`${id}: other pages of the site play nothing`, () => {
    for (const other of page.other) {
      const found = servicePage(other);
      assert.equal(found?.service.id, id, other);
      assert.equal(found?.mediaId, null, other);
    }
  });

  test(`${id}: has a player spec and only its own timeline counts as seeking`, () => {
    const spec = PLAYERS[id];
    assert.equal(spec.id, id);
    const inPlayer = (inside: string | null) => ({
      closest: (selector: string) =>
        selector === spec.player || (inside !== null && selector === inside)
          ? ({} as Element)
          : null,
    });
    assert.ok(isSeekGesture(id, inPlayer(spec.seekControls)));
    assert.ok(!isSeekGesture(id, inPlayer(null)));
    assert.ok(isSeekGesture(id, inPlayer(null), 'ArrowRight'));
    assert.ok(!isSeekGesture(id, inPlayer(null), 'k'));
    assert.ok(!isSeekGesture(id, { closest: () => null }, 'ArrowRight'));
  });
}

test('Prime Video share and storefront referrals keep the title ID', () => {
  const id = '0PSWNKLZU06NCWW1V2J4CVRBI5';
  const page = 'https://www.primevideo.com';
  for (const url of [
    `${page}/detail/${id}/ref=atv_dp_share_cu_r`,
    `${page}/detail/${id}/ref=atv_hm_hom_c_8pZiqd_2_1`,
    `${page}/region/na/detail/movie-name/${id}/ref=atv_dp_share_cu_r/?language=en_US`,
  ]) {
    assert.equal(servicePage(url)?.mediaId, id);
  }
  assert.equal(servicePage(`${page}/detail/short/ref=atv_dp_share_cu_r`)?.mediaId, null);
  assert.equal(servicePage(`${page}/detail/${id}/unrelated`)?.mediaId, null);
});

test('Prime Video takes only Amazon’s video pages, never the rest of the store', () => {
  assert.equal(servicePage('https://www.amazon.com/dp/B0ABCDEF12'), null);
  assert.deepEqual(SERVICES.primevideo.pages, [
    '*://*.primevideo.com/*',
    '*://*.amazon.com/gp/video/*',
  ]);
});

test('lookalike hosts belong to no service', () => {
  for (const href of [
    'https://disneyplus.com.example.net/play/abc',
    'https://notmax.com/video/watch/a/b',
    'https://hulu.example.com/watch/x',
    'https://evilpeacocktv.com/watch/playback/vod/a/b',
  ])
    assert.equal(servicePage(href), null, href);
});

test('only the same-origin demo can embed WatchSesh pages', async () => {
  const { readFile } = await import('node:fs/promises');
  const headers = await readFile('apps/web/public/_headers', 'utf8');
  assert.match(
    headers,
    /^\/\*\n(?:[ \t].*\n)*?  Content-Security-Policy:.*frame-ancestors 'none'/m,
  );
  assert.match(
    headers,
    /^\/demo\/\*\n(?:[ \t].*\n)*?  Content-Security-Policy:.*frame-ancestors 'self'/m,
  );
});

function decoder(pos: number, visible = true, width = 640) {
  return {
    currentTime: pos,
    duration: 600,
    paused: false,
    isConnected: true,
    getClientRects: () => [{}],
    getBoundingClientRect: () => ({ width, height: 480 }),
    checkVisibility: () => visible,
    matches: () => true,
  };
}

for (const id of ['disneyplus', 'hulu', 'primevideo'] as const) {
  test(`${id}: a hidden decoder loses to visible content with another supported selector`, (t) => {
    const spec = PLAYERS[id];
    const retired = {
      ...decoder(11, false),
      matches: (selector: string) => selector === spec.video[0],
    };
    const movie = { ...decoder(52), matches: (selector: string) => selector === spec.video[1] };
    const videos = [retired, movie];
    const root = {
      getClientRects: () => [{}],
      querySelectorAll: (selector: string) =>
        videos.filter((video) => selector.split(', ').some(video.matches)),
    };
    const original = Object.getOwnPropertyDescriptor(globalThis, 'document');
    Object.defineProperty(globalThis, 'document', {
      configurable: true,
      value: { querySelectorAll: () => [root] },
    });
    t.after(() => {
      if (original) Object.defineProperty(globalThis, 'document', original);
      else Reflect.deleteProperty(globalThis, 'document');
    });
    const service = html5Service(spec);
    assert.equal(service.video(), movie);
    service.controls(service.video).seek(90);
    assert.deepEqual([retired.currentTime, movie.currentTime], [11, 90]);
    retired.checkVisibility = () => true;
    assert.equal(service.video(), retired, 'specific decoder is preferred if both are visible');
    retired.checkVisibility = movie.checkVisibility = () => false;
    assert.equal(service.video(), retired, 'one still represents the content during a transition');
  });
}

for (const spec of Object.values(PLAYERS)) {
  test(`${spec.id}: an old mounted player does not hide the current video's ad`, (t) => {
    const old = decoder(11);
    const movie = decoder(52);
    // CSS-hidden elements can still have layout boxes. Include an old full
    // player and an old decoder under the live player during replacement.
    const retired = decoder(13, false, 800);
    const marker = { getClientRects: () => [{}], checkVisibility: () => true };
    let showingAd = true;
    let videos = [retired, movie];
    const root = {
      getClientRects: () => [{}],
      checkVisibility: () => true,
      querySelectorAll(selector: string) {
        if (selector === spec.ad) return showingAd ? [marker] : [];
        return selector === spec.video.join(', ') ? videos : [];
      },
    };
    const previous = {
      getClientRects: () => [{}],
      checkVisibility: () => false,
      querySelectorAll: (selector: string) => (selector === spec.video.join(', ') ? [old] : []),
    };
    let roots = [previous, root];
    const document = { querySelectorAll: () => roots };
    const original = Object.getOwnPropertyDescriptor(globalThis, 'document');
    Object.defineProperty(globalThis, 'document', { configurable: true, value: document });
    t.after(() => {
      if (original) Object.defineProperty(globalThis, 'document', original);
      else Reflect.deleteProperty(globalThis, 'document');
    });
    const service = html5Service(spec);
    const controls = service.controls(service.video);
    assert.equal(service.ad?.(), true);
    controls.seek(90);
    assert.deepEqual([old.currentTime, retired.currentTime, movie.currentTime], [11, 13, 52]);
    showingAd = false;
    assert.equal(service.ad?.(), false);
    controls.seek(90);
    assert.deepEqual([old.currentTime, retired.currentTime, movie.currentTime], [11, 13, 90]);
    // A service can intentionally hide its only decoder under its ad UI.
    roots = [root];
    videos = [retired];
    assert.equal(service.video(), retired);
    controls.seek(150);
    assert.equal(retired.currentTime, 150);
  });
}
