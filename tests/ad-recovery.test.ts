import assert from 'node:assert/strict';
import test, { type TestContext } from 'node:test';
import * as shared from '../packages/shared/src/index';
import type { Follow } from '../apps/extension/src/messaging';
import { html5Service } from '../apps/extension/src/player/html5-player';
import { PlayerSync } from '../apps/extension/src/player/player-sync';
import { PLAYERS } from '../apps/extension/src/player/players';
import { youtubeService } from '../apps/extension/src/player/youtube';
import * as waits from '../apps/extension/src/player/waits';
import { loadRuntime } from './helpers/runtime';

const hrefs = {
  hulu: 'https://www.hulu.com/watch/0f1e2d3c-4b5a-4968-8776-655443322110',
  youtube: 'https://www.youtube.com/watch?v=aqz-KE-bpKQ',
};

const makeVideo = () =>
  Object.assign(new EventTarget(), {
    paused: true,
    ended: false,
    currentTime: 0,
    currentSrc: 'blob:content',
    duration: 250,
    readyState: 1,
    muted: false,
    volume: 1,
    isConnected: true,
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
  let room = shared.openRoom(
    'QA234DEFGH',
    { service, mediaId: page.mediaId!, title: '', pos: 0, playing: true, control: 'everyone' },
    Date.now(),
  );
  for (const id of ['host', 'guest'])
    room = shared.step(room, { kind: 'join', id, name: id, key: id }, Date.now());

  let video: ReturnType<typeof makeVideo> | null = makeVideo();
  video.readyState = playingBeforeAd ? 4 : 1;
  let ad = !playingBeforeAd;
  if (ad) video.currentSrc = 'blob:ad';
  const marker = { getClientRects: () => [{}], checkVisibility: () => true };
  const root = {
    getClientRects: () => [{}],
    classList: { contains: (name: string) => ad && name === 'ad-showing' },
    querySelector: () => null,
    querySelectorAll(selector: string) {
      if (selector === PLAYERS.hulu.ad) return ad ? [marker] : [];
      return video && PLAYERS.hulu.video.includes(selector) ? [video] : [];
    },
  };
  const location = new URL(hrefs[service]);
  const document = {
    documentElement: {},
    visibilityState: 'visible',
    querySelectorAll: (selector: string) => (selector === PLAYERS.hulu.player ? [root] : []),
    querySelector(selector: string) {
      switch (selector) {
        case '#movie_player':
          return root;
        case '#movie_player video.html5-main-video':
          return video;
        case 'ytd-watch-flexy':
          return { getAttribute: () => page.mediaId };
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
  const callbacks = new Map<string, (arg?: { data: Follow }) => void>();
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
        onMessage: (name: string, fn: (arg?: { data: Follow }) => void) => callbacks.set(name, fn),
        async sendMessage(name: string, wait: shared.Wait | null) {
          if (name !== 'player:wait') return;
          room = shared.step(room, { kind: 'wait', id: 'guest', wait }, Date.now());
          deliver();
        },
      },
      './player-sync': { PlayerSync },
      './seek-gesture': {},
      './waits': waits,
    },
  );
  runWatchPage(
    {
      onInvalidated() {},
      addEventListener: (_: unknown, name: string, listener: () => void) => tab.set(name, listener),
      setInterval: (tick: () => void, ms: number) => {
        if (ms === 250) ticks.push(tick);
      },
    } as never,
    service === 'youtube' ? youtubeService() : html5Service(PLAYERS.hulu),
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
