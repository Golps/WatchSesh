import assert from 'node:assert/strict';
import test, { type TestContext } from 'node:test';
import * as shared from '../packages/shared/src/index';
import type { Follow, PlayerWait, WaitReply } from '../apps/extension/src/messaging';
import { PlayerSync } from '../apps/extension/src/player/player-sync';
import { loadingShow, watchWaits } from '../apps/extension/src/player/waits';
import { deferred, flush, loadRuntime } from './helpers/runtime';

function session(
  t: TestContext,
  deliver: (wait: shared.Wait | null, mediaId: string | null) => Promise<WaitReply>,
  preloaded = false,
) {
  t.mock.timers.enable({ apis: ['Date', 'setInterval'], now: 10_000 });
  let ad = !preloaded;
  let adopted = false;
  let follow!: (message: { data: Follow }) => void;
  let room = shared.openRoom(
    'QA234DEFGH',
    {
      service: 'youtube',
      mediaId: 'aqz-KE-bpKQ',
      title: 'Video',
      pos: 0,
      playing: true,
      control: 'everyone',
    },
    Date.now(),
  );
  for (const id of ['host', 'guest'])
    room = shared.step(room, { kind: 'join', id, name: id, key: id }, Date.now());
  if (preloaded) room = shared.step(room, { kind: 'wait', id: 'guest', wait: 'ad' }, Date.now());
  const globals = {
    document: { documentElement: {}, visibilityState: 'visible' },
    window: {},
    location: new URL('https://www.youtube.com/watch?v=aqz-KE-bpKQ'),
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
  const { runWatchPage } = loadRuntime<typeof import('../apps/extension/src/player/watch-page')>(
    new URL('../apps/extension/src/player/watch-page.ts', import.meta.url),
    {
      'wxt/browser': {
        browser: { runtime: { connect: () => ({ onDisconnect: { addListener() {} } }) } },
      },
      '@watchsesh/shared': shared,
      '../utils/media-title': { showTitle: () => '' },
      '../messaging': {
        onMessage(name: string, callback: typeof follow) {
          if (name === 'sync:follow') follow = callback;
        },
        async sendMessage(name: string, data: PlayerWait) {
          if (name !== 'player:wait' || !adopted) return;
          const { wait, mediaId } = data;
          const reply = await deliver(wait, mediaId);
          if (!reply) room = shared.step(room, { kind: 'wait', id: 'guest', wait }, Date.now());
          return reply;
        },
      },
      './player-sync': { PlayerSync },
      './seek-gesture': {},
      './waits': { watchWaits, loadingShow },
    },
  );
  const ctx = {
    onInvalidated() {},
    addEventListener() {},
    setInterval(tick: () => void, interval: number) {
      if (interval === 10_000) setInterval(tick, interval);
    },
  };
  runWatchPage(ctx as never, {
    id: 'youtube',
    video: () => null,
    ad: () => ad,
    controls: () => ({ play() {}, pause() {}, seek() {}, setRate() {} }),
  });
  const sync = () => {
    adopted = true;
    follow({
      data: {
        line: room.timeline,
        service: 'youtube',
        offset: 0,
        mayControl: false,
        alone: false,
      },
    });
  };
  if (!preloaded) sync();
  return {
    sync,
    get room() {
      return room;
    },
    browseAway() {
      ad = false;
      globals.location.href = 'https://www.youtube.com/';
    },
    changeTitle(mediaId: string) {
      globals.location.searchParams.set('v', mediaId);
    },
    async advance(ms: number) {
      t.mock.timers.tick(ms);
      await flush();
    },
  };
}

test('a preloaded replacement reports its first clear once the room follows it', async (t) => {
  const writes: (shared.Wait | null)[] = [];
  const h = session(
    t,
    async (wait) => {
      writes.push(wait);
    },
    true,
  );
  await h.advance(1_000);
  assert.equal(h.room.timeline.hold, true);
  assert.deepEqual(writes, []);

  h.sync();
  await h.advance(250);
  assert.equal(h.room.timeline.hold, false);
  h.sync();
  await h.advance(10_000);
  assert.deepEqual(writes, [null]);
});

for (const missed of ['ad', null] as const) {
  test(`a temporarily unreachable background receives the current wait ${missed}`, async (t) => {
    let failed = false;
    const writes: (shared.Wait | null)[] = [];
    const h = session(t, async (wait) => {
      writes.push(wait);
      if (!failed && wait === missed) {
        failed = true;
        throw new Error('The waking background could not read storage.');
      }
    });
    await h.advance(250);
    assert.deepEqual(writes, ['ad']);
    if (missed === null) {
      h.browseAway();
      await h.advance(250);
      assert.deepEqual(writes, ['ad', null]);
    }
    await h.advance(1_250);
    assert.equal(h.room.members[1]!.wait, missed);
    assert.equal(h.room.timeline.hold, missed === 'ad');
    assert.deepEqual(writes, missed === null ? ['ad', null, null] : ['ad', 'ad']);
    await h.advance(5_000);
    assert.equal(writes.length, missed === null ? 3 : 2);
  });
}

test('rejecting a superseded wait never resends that wait', async (t) => {
  const ad = deferred<void>();
  const writes: (shared.Wait | null)[] = [];
  const h = session(t, async (wait) => {
    writes.push(wait);
    if (wait === 'ad') await ad.promise;
  });
  await h.advance(250);
  h.browseAway();
  await h.advance(250);
  ad.reject(new Error('The waking background could not read storage.'));
  await flush();
  await h.advance(2_000);
  assert.deepEqual(writes, ['ad', null]);
  assert.equal(h.room.members[1]!.wait, null);
});

test('a continuous ad is reported with the new SPA title', async (t) => {
  const waits: Array<[shared.Wait | null, string | null]> = [];
  const h = session(t, async (wait, mediaId) => {
    waits.push([wait, mediaId]);
  });
  await h.advance(250);
  h.changeTitle('dQw4w9WgXcQ');
  await h.advance(250);
  await h.advance(250);
  assert.deepEqual(waits, [
    ['ad', 'aqz-KE-bpKQ'],
    ['ad', 'dQw4w9WgXcQ'],
  ]);
});

for (const wait of ['ad', null] as const) {
  test(`a canceled title change delivers the current wait on a later page pulse (${wait})`, async (t) => {
    let pending = true;
    const writes: (shared.Wait | null)[] = [];
    const h = session(
      t,
      async (sample) => {
        writes.push(sample);
        return pending ? 'navigating' : undefined;
      },
      wait === null,
    );
    if (wait === null) h.sync();
    await h.advance(250);
    await h.advance(1_000);
    await h.advance(8_500);
    assert.deepEqual(writes, [wait, wait]);
    await h.advance(500);
    assert.deepEqual(writes, [wait, wait, wait]);
    assert.equal(h.room.timeline.hold, wait === null);
    pending = false;
    await h.advance(10_000);
    assert.equal(h.room.timeline.hold, wait === 'ad');
    await h.advance(20_000);
    assert.deepEqual(writes, [wait, wait, wait, wait]);
  });
}

test('a superseded navigation reply does not trigger another report', async (t) => {
  const late = deferred<'navigating'>();
  const writes: (shared.Wait | null)[] = [];
  const h = session(t, async (wait) => {
    writes.push(wait);
    if (wait !== 'ad') return;
    return writes.length === 1 ? 'navigating' : late.promise;
  });
  await h.advance(250);
  await h.advance(1_000);
  h.browseAway();
  await h.advance(250);
  late.resolve('navigating');
  await flush();
  await h.advance(20_000);
  assert.deepEqual(writes, ['ad', 'ad', null]);
});

test('ordinary delivery failures still stop after one retry', async (t) => {
  let attempts = 0;
  const h = session(t, async () => {
    attempts++;
    throw new Error('Background unavailable');
  });
  await h.advance(250);
  await h.advance(1_000);
  await h.advance(20_000);
  assert.equal(attempts, 2);
});
