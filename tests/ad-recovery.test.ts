import assert from 'node:assert/strict';
import test, { type TestContext } from 'node:test';
import * as shared from '../packages/shared/src/index';
import type { Follow, PlayerWait } from '../apps/extension/src/messaging';
import { html5Service } from '../apps/extension/src/player/html5-player';
import { PlayerSync } from '../apps/extension/src/player/player-sync';
import { PLAYERS } from '../apps/extension/src/player/players';
import { youtubeService } from '../apps/extension/src/player/youtube';
import * as waits from '../apps/extension/src/player/waits';
import type { WatchTab } from '../apps/extension/src/sesh/watch-tab';
import { loadRuntime } from './helpers/runtime';

type Handler = (message?: { data: unknown }) => unknown;

const leaveTab = () => undefined;
const loadTab = async () => undefined;

const hrefs = {
  hulu: 'https://www.hulu.com/watch/0f1e2d3c-4b5a-4968-8776-655443322110',
  youtube: 'https://www.youtube.com/watch?v=aqz-KE-bpKQ',
};

const makeVideo = () =>
  Object.assign(new EventTarget(), {
    closest: () => null,
    paused: true,
    ended: false,
    currentTime: 0,
    currentSrc: 'blob:content',
    duration: 250,
    readyState: 1,
    muted: false,
    volume: 1,
    isConnected: true,
    id: 'content-video-player',
    className: '',
    visible: true,
    checkVisibility() {
      return this.visible;
    },
    async play() {
      this.paused = false;
    },
    pause() {
      this.paused = true;
    },
    getClientRects: () => [{}],
    getBoundingClientRect: () => ({ width: 640, height: 360 }),
  });

function fixture(t: TestContext, service: keyof typeof hrefs, playingBeforeAd: boolean) {
  t.mock.timers.enable({ apis: ['Date', 'setInterval', 'setTimeout'], now: 10_000 });
  const page = shared.servicePage(hrefs[service])!;
  let displayed = page.mediaId;
  let room = shared.openRoom(
    'QA234DEFGH',
    { service, mediaId: page.mediaId!, title: '', pos: 0, playing: true, control: 'everyone' },
    Date.now(),
  );
  for (const id of ['host', 'guest'])
    room = shared.step(room, { kind: 'join', id, name: id, key: id }, Date.now());

  let video: ReturnType<typeof makeVideo> | null = makeVideo();
  let replacement: ReturnType<typeof makeVideo> | null = null;
  let lookups = 0;
  video.readyState = playingBeforeAd ? 4 : 1;
  let ad = !playingBeforeAd;
  if (ad) video.currentSrc = 'blob:ad';
  const marker = { getClientRects: () => [{}], checkVisibility: () => true };
  const root = {
    checkVisibility: () => video?.visible ?? true,
    getClientRects: () => [{}],
    classList: { contains: (name: string) => ad && name === 'ad-showing' },
    querySelector: () => null,
    querySelectorAll(selector: string) {
      if (selector === PLAYERS.hulu.ad) return ad ? [marker] : [];
      if (!video || !PLAYERS.hulu.video.includes(selector)) return [];
      if (selector === PLAYERS.hulu.video[0] && !video.id) return [];
      lookups++;
      return replacement ? [video, replacement] : [video];
    },
  };
  const roots = [root];
  const location = new URL(hrefs[service]);
  const document = {
    documentElement: {},
    visibilityState: 'visible',
    querySelectorAll(selector: string) {
      if (selector === PLAYERS.hulu.player) return roots;
      const match = this.querySelector(selector);
      return match ? [match] : [];
    },
    querySelector(selector: string) {
      switch (selector) {
        case '#movie_player':
          return root;
        case '#movie_player video.html5-main-video':
          return video;
        case 'ytd-app':
          return {
            dispatchEvent: (event: CustomEvent) => {
              assert.equal(event.type, 'yt-navigate');
              displayed = event.detail.endpoint.watchEndpoint.videoId;
              location.href = shared.SERVICES.youtube.watchUrl(displayed!);
              tab.get('popstate')!();
            },
          };
        case 'ytd-watch-flexy':
          return { getAttribute: () => displayed };
        default:
          return null;
      }
    },
  };
  const globals = {
    location,
    document,
    window: {},
    MutationObserver: class {
      observe() {}
    },
  };
  for (const [key, value] of Object.entries(globals)) {
    const previous = Object.getOwnPropertyDescriptor(globalThis, key);
    Object.defineProperty(globalThis, key, { configurable: true, value });
    t.after(() => {
      if (previous) Object.defineProperty(globalThis, key, previous);
      else Reflect.deleteProperty(globalThis, key);
    });
  }
  const callbacks = new Map<string, Handler>();
  const tab = new Map<string, () => void>();
  const ticks: (() => void)[] = [];
  const deliver = () => {
    callbacks.get('sync:follow')!({
      data: {
        line: room.timeline,
        service,
        source: shared.playbackSource(room),
        offset: 0,
        mayControl: true,
        alone: false,
      },
    });
  };
  const { runWatchPage } = loadRuntime<typeof import('../apps/extension/src/player/watch-page')>(
    new URL('../apps/extension/src/player/watch-page.ts', import.meta.url),
    {
      'wxt/browser': {
        browser: { runtime: { connect: () => ({ onDisconnect: { addListener() {} } }) } },
      },
      '@watchsesh/shared': shared,
      '../utils/media-title': { showTitle: () => 'Movie' },
      '../messaging': {
        onMessage: (name: string, fn: Handler) => callbacks.set(name, fn),
        async sendMessage(name: string, data: PlayerWait) {
          if (name !== 'player:wait') return;
          const { wait } = data;
          room = shared.step(room, { kind: 'wait', id: 'guest', wait }, Date.now());
          deliver();
        },
      },
      './player-sync': { PlayerSync },
      './seek-gesture': {},
      './waits': waits,
    },
  );
  const adapter = service === 'youtube' ? youtubeService() : html5Service(PLAYERS.hulu);
  runWatchPage(
    {
      onInvalidated() {},
      addEventListener: (_: unknown, name: string, listener: () => void) => tab.set(name, listener),
      setInterval: (tick: () => void, ms: number) => {
        if (ms === 250) ticks.push(tick);
      },
    } as never,
    adapter,
  );
  deliver();

  const advance = () => {
    if (video && !video.paused && !ad && video.readyState >= 3) video.currentTime += 0.25;
    t.mock.timers.tick(250);
    for (const tick of ticks) tick();
  };
  if (playingBeforeAd) {
    advance();
    advance();
    ad = true;
  }
  advance();
  assert.equal(room.members[1]?.wait, 'ad');
  assert.equal(room.timeline.hold, true);
  return {
    get room() {
      return room;
    },
    advance,
    get lookups() {
      return lookups;
    },
    nestPlayer() {
      roots.push({ ...root });
      callbacks.get('sync:read')!();
    },
    switchPlayerAfterAd() {
      assert.ok(video);
      const next = makeVideo();
      next.id = '';
      next.className = 'content-video-player';
      next.currentTime = 50;
      next.readyState = 0;
      next.visible = false;
      roots.push({
        ...root,
        checkVisibility: () => next.visible,
        querySelectorAll: (selector) => (PLAYERS.hulu.video.includes(selector) ? [next] : []),
      });
      callbacks.get('sync:read')!();
      ad = false;
      video.visible = false;
      next.visible = true;
      return next;
    },
    switchVisibility(keepContentSelectors = true) {
      assert.ok(video);
      replacement = makeVideo();
      replacement.id = '';
      replacement.currentTime = 50;
      replacement.readyState = 4;
      replacement.visible = false;
      // Both decoders are already mounted before the provider swaps their styles.
      callbacks.get('sync:read')!();
      if (!keepContentSelectors) video.id = '';
      video.visible = false;
      replacement.visible = true;
      return replacement;
    },
    finishAd(remove: boolean) {
      ad = false;
      if (video) video.currentSrc = 'blob:content';
      if (remove && video) {
        video.isConnected = false;
        video = null;
        callbacks.get('sync:read')!();
      }
    },
    startWithoutData() {
      assert.ok(video);
      video.paused = false;
      video.readyState = 2;
    },
    available() {
      video ??= makeVideo();
      video.readyState = 3;
      callbacks.get('sync:read')!();
    },
    browse() {
      location.href = new URL('/', location.href).href;
      tab.get('popstate')!();
    },
    async switchTitleDuringAd() {
      const mediaId = 'dQw4w9WgXcQ';
      room = shared.step(
        room,
        {
          kind: 'intent',
          id: 'host',
          intent: { mediaId, pos: 0, playing: true, rolling: false, at: Date.now() },
        },
        Date.now(),
      );
      const view = shared.viewOf(room, 2, Date.now());
      const { WatchTab: Tab } = loadRuntime<{ WatchTab: typeof WatchTab }>(
        new URL('../apps/extension/src/sesh/watch-tab.ts', import.meta.url),
        {
          '@watchsesh/shared': shared,
          'wxt/browser': {
            browser: {
              tabs: {
                get: async () => ({ url: location.href }),
                update() {
                  throw Error('The native router must navigate the existing page.');
                },
              },
            },
          },
          '../messaging': {
            sendMessage: async (name: string, data: unknown) => callbacks.get(name)!({ data }),
          },
          './state': { readSesh: async () => ({ room: view, tabId: 7 }) },
        },
      );
      const watchTab = new Tab(leaveTab, loadTab);
      const follow: Follow = {
        line: view.timeline,
        source: shared.playbackSource(view),
        service,
        offset: 0,
        mayControl: true,
        alone: false,
      };
      await watchTab.follow(view, follow);
      assert.equal(shared.servicePage(location.href)?.mediaId, mediaId);
    },
    pause() {
      const { mediaId, pos } = room.timeline;
      room = shared.step(
        room,
        {
          kind: 'intent',
          id: 'host',
          intent: { mediaId, pos, playing: false, rolling: false, at: Date.now() },
        },
        Date.now(),
      );
      deliver();
    },
    expireWait() {
      t.mock.timers.tick(shared.WAIT_LIMIT.buffering);
      room = shared.step(room, { kind: 'tick' }, Date.now());
      deliver();
    },
    hide() {
      document.visibilityState = 'hidden';
    },
  };
}

for (const [service, played] of [
  ['hulu', true],
  ['youtube', false],
] as const) {
  test(`${service}: a completed ad keeps the room held until content is playable`, (t) => {
    const page = fixture(t, service, played);
    const target = page.room.timeline.pos;
    page.finishAd(played);
    for (let i = 0; i < 12; i++) {
      page.advance();
      assert.equal(page.room.members[1]?.wait, 'buffering');
      assert.equal(page.room.timeline.rate, 0);
      assert.equal(page.room.timeline.pos, target);
    }
    page.available();
    page.advance();
    assert.equal(page.room.members[1]?.wait, null);
    assert.equal(page.room.timeline.rate, 1);
    assert.equal(page.room.timeline.pos, target);
  });
}

test('autoplay after a preroll needs data or a moving content clock', (t) => {
  const page = fixture(t, 'youtube', false);
  page.finishAd(false);
  page.startWithoutData();
  page.advance();
  assert.equal(page.room.members[1]?.wait, 'buffering');
  assert.equal(page.room.timeline.rate, 0);
  page.available();
  page.advance();
  assert.equal(page.room.members[1]?.wait, null);
  assert.equal(page.room.timeline.rate, 1);
});

for (const action of ['browse', 'hide'] as const) {
  test(`post-ad loading clears when the viewer leaves the active watch page (${action})`, (t) => {
    const page = fixture(t, 'hulu', true);
    page.finishAd(true);
    page.advance();
    assert.equal(page.room.members[1]?.wait, 'buffering');
    page[action]();
    page.advance();
    assert.equal(page.room.members[1]?.wait, null);
    assert.equal(page.room.timeline.rate, 1);
  });
}

test('a manual pause survives post-ad buffering and recovery', (t) => {
  const page = fixture(t, 'hulu', true);
  page.finishAd(true);
  page.advance();
  assert.equal(page.room.members[1]?.wait, 'buffering');
  page.pause();
  page.available();
  page.advance();
  assert.equal(page.room.members[1]?.wait, null);
  assert.equal(page.room.timeline.rate, 0);
  assert.equal(page.room.timeline.hold, false);
});

test('a decoder that never returns after an ad cannot hold the room indefinitely', (t) => {
  const page = fixture(t, 'hulu', true);
  page.finishAd(true);
  page.advance();
  assert.equal(page.room.members[1]?.wait, 'buffering');
  page.expireWait();
  assert.equal(page.room.members[1]?.wait, null);
  assert.equal(page.room.members[1]?.waitSpent, true);
  assert.equal(page.room.timeline.rate, 1);
  page.advance();
  assert.equal(page.room.timeline.rate, 1);
});

test('a continuous ad marker tracks a title the room opens in YouTube', async (t) => {
  const page = fixture(t, 'youtube', false);
  await page.switchTitleDuringAd();
  page.advance();
  assert.equal(page.room.members[1]?.wait, 'ad');
  page.finishAd(true);
  page.advance();
  assert.equal(page.room.members[1]?.wait, 'buffering');
});

test('a paused Hulu player follows a CSS-only decoder switch without polling a lone video', (t) => {
  const page = fixture(t, 'hulu', true);
  page.finishAd(false);
  page.advance();
  page.pause();
  const before = page.lookups;
  for (let i = 0; i < 24; i++) page.advance();
  assert.equal(page.lookups, before);

  const replacement = page.switchVisibility();
  const mounted = page.lookups;
  for (let i = 0; i < 4; i++) page.advance();
  assert.equal(replacement.currentTime, page.room.timeline.pos);
  assert.equal(page.lookups, mounted + 1);
});

test('a visibility recheck cannot switch to an unmarked fallback video on Hulu', (t) => {
  const page = fixture(t, 'hulu', true);
  page.finishAd(false);
  page.advance();
  page.pause();
  const fallback = page.switchVisibility(false);
  for (let i = 0; i < 8; i++) page.advance();
  assert.equal(fallback.currentTime, 50);
});

test('Hulu waits for the newly visible player even when the retired one has buffered data', (t) => {
  const page = fixture(t, 'hulu', true);
  const position = page.room.timeline.pos;
  const next = page.switchPlayerAfterAd();
  page.advance();
  assert.equal(page.room.members[1]?.wait, 'buffering');
  assert.equal(page.room.timeline.hold, true);
  next.readyState = 4;
  next.dispatchEvent(new Event('loadedmetadata'));
  page.advance();
  assert.equal(page.room.members[1]?.wait, null);
  assert.equal(page.room.timeline.rate, 1);
  assert.equal(next.currentTime, position);
});

test('nested Hulu player selectors do not cause polling for the same decoder', (t) => {
  const page = fixture(t, 'hulu', true);
  page.finishAd(false);
  page.advance();
  page.pause();
  page.nestPlayer();
  const before = page.lookups;
  for (let i = 0; i < 24; i++) page.advance();
  assert.equal(page.lookups, before);

  const replacement = page.switchVisibility();
  for (let i = 0; i < 4; i++) page.advance();
  assert.equal(replacement.currentTime, page.room.timeline.pos);
});
