import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import ts from 'typescript';
import * as shared from '../packages/shared/src/index';
import type { Follow } from '../apps/extension/src/messaging';
import { YouTubeContentGate } from '../apps/extension/src/player/youtube-content';
import { PlayerSync } from '../apps/extension/src/player/player-sync';
import { loadingShow } from '../apps/extension/src/player/waits';
import { isSeekGesture } from '../apps/extension/src/player/seek-gesture';
import type { WatchTab, watchPageAnswers } from '../apps/extension/src/sesh/watch-tab';

// Execute the production module with just browser I/O replaced. Deferred browser
// responses make the navigation/departure races deterministic without a browser.
function loadSource(
  path: string,
  imports: Record<string, unknown>,
  globals: Record<string, unknown> = {},
) {
  const exports = {};
  const { outputText } = ts.transpileModule(readFileSync(new URL(path, import.meta.url), 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  });
  vm.runInNewContext(outputText, {
    exports,
    require: (name: string) => {
      assert.ok(name in imports, `Unexpected import ${name}`);
      return imports[name];
    },
    Date,
    console,
    setTimeout,
    clearTimeout,
    ...globals,
  });
  return exports;
}
function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}
const room = shared.viewOf(
  shared.openRoom(
    'ABCD2345EF',
    {
      service: 'netflix',
      mediaId: '81234567',
      title: '',
      pos: 0,
      playing: false,
      control: 'everyone',
    },
    0,
  ),
  1,
  0,
);
const follow: Follow = { line: room.timeline, offset: 0, mayControl: true, alone: false };
const movie = 'https://www.netflix.com/watch/81234567';
const flush = () => new Promise<void>((done) => setImmediate(done));
function harness(url = movie) {
  let state = { tabId: 7 as number | null, room, notice: null as string | null };
  const messages: { name: string; data: unknown; tabId: number }[] = [];
  const navigations: string[] = [];
  const loaded: number[] = [];
  let closes = 0;
  let away = 0;
  let removed!: (id: number) => void;
  let updated!: (id: number, change: { url?: string; status?: string }) => void;
  let replaced!: (added: number, removed: number) => Promise<void>;
  const io = {
    read: async () => state,
    navigate: async (_url: string) => {},
    query: async (): Promise<{ id: number; url: string; pendingUrl?: string }[]> => [],
    get: async (_id: number) => ({ id: 7, url }),
    send: async (
      name: string,
      data: unknown,
      target: { tabId: number },
    ): Promise<boolean | void> => {
      messages.push({ name, data, ...target });
    },
  };
  const browser = {
    tabs: {
      onRemoved: {
        addListener(fn: typeof removed) {
          removed = fn;
        },
      },
      onUpdated: {
        addListener(fn: typeof updated) {
          updated = fn;
        },
      },
      onReplaced: {
        addListener(fn: typeof replaced) {
          replaced = fn;
        },
      },
      get: (id: number) => io.get(id),
      query: () => io.query(),
      update: async (_id: number, patch: { url: string }) => {
        await io.navigate(patch.url);
        url = patch.url;
        navigations.push(url);
        return { id: 7, url };
      },
    },
  };
  const module = loadSource('../apps/extension/src/sesh/watch-tab.ts', {
    'wxt/browser': { browser },
    '@watchsesh/shared': shared,
    '../storage/host': { hostOrigin: () => 'https://watchsesh.com' },
    '../messaging': { sendMessage: (...args: Parameters<typeof io.send>) => io.send(...args) },
    './state': {
      readSesh: () => io.read(),
      updateSesh: async (fn: (s: typeof state) => typeof state) => {
        state = fn(state);
      },
      withNotice: (s: typeof state, notice: string) => ({ ...s, notice }),
      withoutNotice: (s: typeof state, notice: string) =>
        s.notice === notice ? { ...s, notice: null } : s,
    },
  }) as { WatchTab: typeof WatchTab; watchPageAnswers: typeof watchPageAnswers };
  const tab = new module.WatchTab(
    () => {
      closes++;
    },
    async (id) => {
      loaded.push(id);
      if (id === state.tabId) await tab.follow(room, follow);
    },
    () => {
      away++;
    },
  );
  tab.listen();
  return {
    tab,
    answers: module.watchPageAnswers,
    io,
    messages,
    navigations,
    loaded,
    removed,
    get away() {
      return away;
    },
    get closes() {
      return closes;
    },
    updated,
    replaced,
    get state() {
      return state;
    },
  };
}

test('recovery does not take over a different title or a browsing tab', async () => {
  for (const url of ['https://www.netflix.com/watch/81234568', 'https://www.netflix.com/browse']) {
    const h = harness();
    h.io.get = async (id) => {
      if (id === 7) throw new Error('closed while the background slept');
      return { id, url };
    };
    h.io.query = async () => [{ id: 8, url }];
    await h.tab.follow(room, follow);
    assert.deepEqual(h.navigations, []);
    assert.deepEqual(h.messages, []);
    assert.equal(h.state.tabId, 7);
  }
});

test('recovery finds a single matching title among other tabs, including pending URLs', async () => {
  const h = harness();
  h.io.get = async (id) => {
    if (id === 7) throw new Error('closed while the background slept');
    return { id, url: movie };
  };
  h.io.query = async () => [
    { id: 8, url: movie, pendingUrl: 'https://www.netflix.com/browse' },
    { id: 9, url: 'https://www.netflix.com/watch/81234568' },
    { id: 10, url: movie },
  ];
  await h.tab.follow(room, follow);
  assert.equal(h.state.tabId, 10);
  assert.equal(h.messages.at(-1)?.tabId, 10);
  assert.equal(h.messages.at(-1)?.name, 'sync:follow');
  assert.deepEqual(h.navigations, []);
});

test('recovery leaves a matching tab alone if it changes titles during lookup', async () => {
  const h = harness();
  h.io.get = async (id) => {
    if (id === 7) throw new Error('closed while the background slept');
    return { id, url: 'https://www.netflix.com/watch/81234568' };
  };
  h.io.query = async () => [{ id: 8, url: movie }];
  await h.tab.follow(room, follow);
  assert.equal(h.state.tabId, 7);
  assert.deepEqual(h.navigations, []);
  assert.deepEqual(h.messages, []);
});

test('recovery cannot replace a watch tab that was selected during lookup', async () => {
  const h = harness();
  h.io.get = async (id) => {
    if (id === 7) throw new Error('closed while the background slept');
    return { id, url: movie };
  };
  h.io.query = async () => {
    h.state.tabId = 9;
    return [{ id: 8, url: movie }];
  };
  await h.tab.follow(room, follow);
  assert.equal(h.state.tabId, 9);
  assert.deepEqual(h.navigations, []);
  assert.deepEqual(h.messages, []);
});

test('recovery leaves duplicate matching titles alone', async () => {
  const h = harness();
  h.io.get = async () => {
    throw new Error('closed while the background slept');
  };
  h.io.query = async () => [
    { id: 8, url: movie },
    { id: 9, url: movie },
  ];
  await h.tab.follow(room, follow);
  assert.equal(h.state.tabId, 7);
  assert.deepEqual(h.navigations, []);
  assert.deepEqual(h.messages, []);
});

test('invite navigation delivers the timeline on completion; reload and Safari replacement redeliver it', async () => {
  const h = harness('https://watchsesh.com/join#room=ABCD2345EF');
  await h.tab.follow(room, follow, true, 7);
  assert.deepEqual(h.navigations, [movie]);
  assert.equal(h.messages.length, 0);
  h.updated(7, { url: movie });
  h.updated(7, { status: 'complete' });
  await flush();
  assert.equal(h.messages.at(-1)?.name, 'sync:follow');
  h.messages.length = 0;
  h.updated(7, { status: 'complete' });
  await flush();
  assert.equal(h.messages.length, 1);
  h.replaced(8, 7);
  await flush();
  assert.equal(h.messages.at(-1)?.tabId, 8);
});

test('replacement processes a preloaded page even when its URL event preceded adoption', async () => {
  const h = harness();
  await h.tab.follow(room, follow);
  h.messages.length = 0;
  const elsewhere = 'https://example.test/draft';
  h.io.get = async (id) => ({ id, url: id === 8 ? elsewhere : movie });
  h.updated(8, { url: elsewhere, status: 'complete' });
  await flush();
  assert.equal(h.away, 0);
  h.replaced(8, 7);
  await flush();
  assert.equal(h.away, 1);
  assert.equal(h.state.notice, 'P05');
  assert.deepEqual(h.messages, []);
  // A pending departure can still be cancelled while the movie is active.
  h.io.get = async (id) => ({ id, url: movie, pendingUrl: elsewhere });
  h.replaced(9, 8);
  await flush();
  assert.equal(h.state.notice, null);
  assert.equal(h.messages.at(-1)?.tabId, 9);
  assert.deepEqual(h.navigations, []);
});

test('a replacement lookup failure cannot reuse the previous tab’s address', async () => {
  const h = harness();
  await h.tab.follow(room, follow);
  h.messages.length = 0;
  h.io.get = async () => {
    h.io.get = async (id) => ({ id, url: 'https://example.test/' });
    throw new Error('temporary lookup failure');
  };
  h.replaced(8, 7);
  await flush();
  assert.deepEqual(h.messages, []);
  assert.equal(h.away, 1);
  assert.equal(h.state.notice, 'P05');
});

test('a late lookup for the retired tab cannot deliver another timeline', async () => {
  const h = harness();
  await h.tab.follow(room, follow);
  h.messages.length = 0;
  const retired = deferred<{ id: number; url: string }>();
  h.io.get = async (id) => (id === 7 ? retired.promise : { id, url: 'https://example.test/' });
  const pending = h.tab.follow(room, follow);
  await flush();
  h.replaced(8, 7);
  await flush();
  retired.resolve({ id: 7, url: movie });
  await pending;
  assert.deepEqual(h.messages, []);
  assert.equal(h.state.notice, 'P05');
});

test('a slow replacement lookup cannot override a newer return to the service', async () => {
  const h = harness();
  await h.tab.follow(room, follow);
  const lookup = deferred<{ id: number; url: string }>();
  h.io.get = () => lookup.promise;
  h.replaced(8, 7);
  await flush();
  h.io.get = async (id) => ({ id, url: movie });
  h.updated(8, { url: movie });
  await flush();
  lookup.resolve({ id: 8, url: 'https://example.test/' });
  await flush();
  assert.equal(h.away, 0);
  assert.equal(h.state.notice, null);
  assert.equal(h.messages.at(-1)?.tabId, 8);
  assert.deepEqual(h.navigations, []);
});

test('an overlapping page load preserves the invite handoff only for its selected tab', async () => {
  for (const selected of [7, 8]) {
    const h = harness('about:blank');
    const joining = h.tab.follow(room, follow, true, selected);
    await Promise.all([joining, h.tab.follow(room, follow)]);
    assert.deepEqual(h.navigations, selected === 7 ? [movie] : []);
  }
});

test('a join steers its new tab even if the browser reports no address for it', async () => {
  const h = harness('');
  await h.tab.follow(room, follow);
  assert.deepEqual(h.navigations, []);
  await h.tab.follow(room, follow, true, 7);
  assert.deepEqual(h.navigations, [movie]);
});

test('old tab events awaiting storage cannot end or mark a replacement session', async () => {
  const h = harness();
  const pending = deferred<typeof h.state>();
  const previous = h.state;
  h.io.read = () => pending.promise;
  h.updated(7, { url: 'https://other.example/' });
  h.removed(7);
  h.tab.reset();
  pending.resolve(previous);
  await flush();
  assert.equal(h.closes, 0);
  assert.equal(h.state.notice, null);
});

test('leaving cancels a follow waiting for the browser and queued follows', async () => {
  const h = harness();
  const pendingGet = deferred<{ id: number; url: string }>();
  h.io.get = () => pendingGet.promise;
  const pending = h.tab.follow(room, follow);
  await flush();
  await h.tab.stop(7);
  h.io.get = async () => ({ id: 7, url: movie });
  pendingGet.resolve({ id: 7, url: movie });
  await pending;
  assert.deepEqual(
    h.messages.map((m) => m.name),
    ['sync:stop'],
  );
});

test('leave waits for an already sent follow before delivering stop', async () => {
  const h = harness();
  const pendingMessage = deferred<void>();
  h.io.send = async (name, data, target) => {
    if (name === 'sync:follow') await pendingMessage.promise;
    h.messages.push({ name, data, ...target });
  };
  const following = h.tab.follow(room, follow);
  await flush();
  const queued = h.tab.follow({ ...room, rev: room.rev + 1 }, follow);
  await flush();
  const stopped = h.tab.stop(7);
  await flush();
  assert.equal(h.messages.length, 0);
  pendingMessage.resolve();
  await Promise.all([following, queued, stopped]);
  assert.deepEqual(
    h.messages.map((m) => m.name),
    ['sync:follow', 'sync:stop'],
  );
});

// A browser can put a hidden tab to sleep. Its page answers nothing until it wakes.
test('a sleeping tab cannot hold up the sesh or keep anyone from leaving it', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  for (const url of [movie, 'https://www.youtube.com/watch?v=aqz-KE-bpKQ']) {
    const h = harness(url);
    h.io.send = (name, data, target) => {
      h.messages.push({ name, data, ...target });
      return new Promise(() => {});
    };
    const playing = url === movie ? room : { ...room, service: 'youtube' as const };
    let left = false;
    const following = h.tab.follow(playing, follow);
    const leaving = h.tab.stop(7).then(() => (left = true));
    for (let seconds = 0; seconds < 10; seconds += 1) {
      await flush();
      t.mock.timers.tick(1_000);
    }
    await flush();
    assert.equal(left, true, `still in the sesh on ${url}`);
    await Promise.all([following, leaving]);
    // The goodbye is there for the page when it wakes.
    assert.equal(h.messages.at(-1)?.name, 'sync:stop');
  }
});

test('a sleeping tab cannot block the join probe or a reconnect playback read', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const h = harness();
  const awake = deferred<void>();
  h.io.send = () => awake.promise;
  const reading = Promise.all([h.answers(7), h.tab.read(7)]);
  t.mock.timers.tick(3_000);
  assert.deepEqual(await Promise.race([reading, flush()]), [false, null]);

  awake.resolve();
  assert.equal(await h.answers(7), true);
});

test('a tab that falls asleep during a sesh gets the latest timeline when it wakes', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const h = harness();
  const awake = deferred<void>();
  h.io.send = async (name, data, target) => {
    h.messages.push({ name, data, ...target });
    await awake.promise;
  };
  const first = h.tab.follow(room, follow);
  await flush();
  t.mock.timers.tick(3_000);
  await first;
  const newer = { ...room, rev: room.rev + 1, timeline: { ...room.timeline, seq: 2, pos: 50 } };
  const second = h.tab.follow(newer, { ...follow, line: newer.timeline });
  await flush();
  awake.resolve();
  await second;
  assert.deepEqual(
    h.messages.map((m) => (m.data as Follow).line.pos),
    [0, 50],
  );
});

test('a delayed older revision cannot replace the newer target', async () => {
  const h = harness();
  const pendingGet = deferred<{ id: number; url: string }>();
  h.io.get = () => pendingGet.promise;
  const pending = h.tab.follow(room, follow);
  await flush();
  h.io.get = async () => ({ id: 7, url: movie });
  const newer = { ...room, rev: room.rev + 1, timeline: { ...room.timeline, seq: 2, pos: 50 } };
  await h.tab.follow(newer, { ...follow, line: newer.timeline });
  pendingGet.resolve({ id: 7, url: movie });
  await pending;
  await h.tab.follow(room, follow);
  assert.equal(h.messages.length, 1);
  assert.equal(h.messages[0]?.data?.line.pos, 50);
});

test('a fresh content script requests its timeline after installing the receiving listener', () => {
  const listeners = new Map<string, unknown>();
  const messages: string[] = [];
  const ctx = { onInvalidated() {}, addEventListener() {}, setInterval() {} };
  const module = loadSource(
    '../apps/extension/src/player/watch-page.ts',
    {
      'wxt/browser': {
        browser: {
          runtime: {
            getURL: () => 'safari-web-extension://test/',
            getManifest: () => ({ version: '0.2.0' }),
          },
        },
      },
      '@watchsesh/shared': shared,
      '../utils/media-title': { showTitle: () => '' },
      '../messaging': {
        onMessage: (name: string, fn: unknown) => {
          listeners.set(name, fn);
          return () => undefined;
        },
        sendMessage: async (name: string) => {
          assert.ok(listeners.has('sync:follow'));
          messages.push(name);
        },
      },
      './player-sync': { PlayerSync },
      './seek-gesture': { isSeekGesture },
      './waits': { loadingShow, watchWaits: () => () => undefined },
    },
    {
      document: { documentElement: {} },
      window: {},
      location: { href: movie },
      URL,
      MutationObserver: class {
        observe() {}
      },
    },
  ) as { runWatchPage: (ctx: unknown, service: unknown) => void };
  module.runWatchPage(ctx, { id: 'netflix', video: () => null, controls: () => ({}) });
  assert.deepEqual(messages, ['page:loaded']);
});

function decoder(currentTime: number, paused = false, readyState = 4) {
  return Object.assign(new EventTarget(), { isConnected: true, readyState, currentTime, paused });
}

for (const swap of ['detached', 'reused', 'overlapping'] as const) {
  test(`a previous player's pause cannot pause the room (${swap})`, (t) => {
    t.mock.timers.enable({ apis: ['Date'], now: 1000 });
    const old = decoder(35);
    let current: typeof old | null = old;
    let ad = false;
    let followPage!: (message: { data: Follow }) => void;
    let changed!: () => void;
    let frame!: () => void;
    let tick!: () => void;
    const intents: boolean[] = [];
    const page = loadSource(
      '../apps/extension/src/player/watch-page.ts',
      {
        'wxt/browser': {
          browser: { runtime: { connect: () => ({ onDisconnect: { addListener() {} } }) } },
        },
        '@watchsesh/shared': shared,
        '../utils/media-title': { showTitle: () => '' },
        '../messaging': {
          onMessage(name: string, fn: typeof followPage) {
            if (name === 'sync:follow') followPage = fn;
          },
          sendMessage: async (name: string, data: { playing: boolean }) => {
            if (name === 'player:intent') intents.push(data.playing);
          },
        },
        './player-sync': { PlayerSync },
        './seek-gesture': { isSeekGesture },
        './waits': { watchWaits() {} },
      },
      {
        document: { documentElement: {} },
        window: {},
        location: { href: movie },
        URL,
        MutationObserver: class {
          constructor(fn: () => void) {
            changed = fn;
          }
          observe() {}
        },
      },
    ) as { runWatchPage(ctx: unknown, service: unknown): void };
    page.runWatchPage(
      {
        onInvalidated() {},
        addEventListener() {},
        setInterval(fn: () => void, ms: number) {
          if (ms === 250) tick = fn;
        },
        requestAnimationFrame(fn: () => void) {
          frame = fn;
          return 1;
        },
      },
      { id: 'netflix', video: () => current, ad: () => ad, controls: () => ({}) },
    );
    followPage({ data: { ...follow, line: { ...follow.line, pos: 35, at: Date.now(), rate: 1 } } });

    // The provider can retire the old video before or after inserting the new one.
    old.isConnected = swap === 'overlapping';
    current = swap === 'reused' ? null : decoder(35);
    changed();
    old.paused = true;
    old.dispatchEvent(new Event('pause'));
    assert.deepEqual(intents, []);
    if (swap === 'reused') {
      old.isConnected = true;
      old.paused = false;
      current = old;
      changed();
    }
    frame();
    assert.ok(current);
    ad = true;
    current.paused = true;
    current.dispatchEvent(new Event('pause'));
    assert.deepEqual(intents, []);
    ad = false;
    current.paused = false;
    tick();
    current.paused = true;
    current.dispatchEvent(new Event('pause'));
    assert.deepEqual(intents, [false], 'a genuine pause on the current player still counts');
  });
}

test('YouTube sync read recovers missed metadata without accepting an old or ad clock', () => {
  const listeners = new Map<string, (...args: any[]) => any>();
  const windowEvents = new Map<string, () => void>();
  const video = decoder(0, false, 0);
  const loc = { href: 'https://www.youtube.com/watch?v=aqz-KE-bpKQ' };
  let sample = {
    media: 'aqz-KE-bpKQ',
    displayedMedia: 'aqz-KE-bpKQ',
    source: 'blob:first',
    duration: NaN,
    readyState: 0,
    ad: false,
    live: false,
  };
  const gate = new YouTubeContentGate();
  gate.loading();
  let waits: { loading(): boolean } | undefined;
  const ctx = {
    onInvalidated() {},
    addEventListener(_target: unknown, name: string, fn: () => void) {
      windowEvents.set(name, fn);
    },
    setInterval() {},
  };
  const module = loadSource(
    '../apps/extension/src/player/watch-page.ts',
    {
      'wxt/browser': {
        browser: {
          runtime: {
            getURL: () => 'safari-web-extension://test/',
            getManifest: () => ({ version: '0.1.0' }),
          },
        },
      },
      '@watchsesh/shared': shared,
      '../utils/media-title': { showTitle: () => 'Test video' },
      '../messaging': {
        onMessage: (name: string, fn: (...args: any[]) => any) => {
          listeners.set(name, fn);
          return () => undefined;
        },
        sendMessage: async () => undefined,
      },
      './player-sync': { PlayerSync },
      './seek-gesture': { isSeekGesture },
      './waits': {
        loadingShow,
        watchWaits: (options: any) => {
          waits = options;
          return () => undefined;
        },
      },
    },
    {
      document: { documentElement: {} },
      window: {},
      location: loc,
      URL,
      MutationObserver: class {
        observe() {}
      },
    },
  ) as { runWatchPage(ctx: unknown, service: unknown): void };
  module.runWatchPage(ctx, {
    id: 'youtube',
    video: () => video,
    controls: () => ({ play() {}, pause() {}, seek() {}, setRate() {} }),
    ready: () => gate.ready(sample),
  });
  const read = () => listeners.get('sync:read')!();
  assert.equal(read(), null);
  video.readyState = 4;
  video.currentTime = 10;
  sample = { ...sample, readyState: 4, duration: 634 };
  assert.equal(
    read()?.mediaId,
    'aqz-KE-bpKQ',
    'initial metadata was missed but loaded content is readable',
  );
  listeners.get('sync:follow')!({
    data: { ...follow, line: { ...follow.line, mediaId: sample.media } },
  });
  assert.equal(waits!.loading(), false, 'shared loading does not retain a stale event gate');
  loc.href = 'https://www.youtube.com/watch?v=dQw4w9WgXcQ';
  sample = { ...sample, media: 'dQw4w9WgXcQ', displayedMedia: 'dQw4w9WgXcQ' };
  windowEvents.get('wxt:locationchange')!();
  assert.equal(read(), null, 'old source is not the new video');
  sample = { ...sample, source: 'blob:second' };
  assert.equal(read()?.mediaId, 'dQw4w9WgXcQ', 'fresh decoded content recovers navigation');
  sample = { ...sample, ad: true, source: 'blob:ad', duration: 30 };
  assert.equal(read(), null);
  sample = { ...sample, ad: false };
  assert.equal(read(), null, 'clearing the ad flag cannot trust its clock');
  sample = { ...sample, source: 'blob:second', duration: 634 };
  assert.equal(read()?.mediaId, 'dQw4w9WgXcQ');
});

test('the off-Netflix notice shows while away and goes once the tab is back', async () => {
  const h = harness();
  h.updated(7, { url: 'https://example.com/' });
  await flush();
  assert.equal(h.state.notice, 'P05');
  h.updated(7, { url: 'https://www.netflix.com/browse' });
  await flush();
  assert.equal(h.state.notice, null);
});

test('a missing tab with no replacement releases the saved wait on restore', async () => {
  const h = harness();
  h.io.get = async () => {
    throw new Error('No such tab');
  };
  await h.tab.follow(room, follow, true);
  assert.equal(h.away, 1);
  assert.deepEqual(h.navigations, []);
  assert.deepEqual(h.messages, []);
});

test('rejoining the same title checks the tab again after a departure', async () => {
  const h = harness();
  await h.tab.follow(room, follow);
  const url = 'https://example.com/draft';
  h.io.get = async () => ({ id: 7, url });
  h.updated(7, { url });
  await flush();
  h.state.notice = null; // A successful admission clears notices.
  await h.tab.follow(room, follow, true);
  assert.equal(h.state.notice, 'P05');
  assert.deepEqual(h.navigations, []);
});

const otherTitle = {
  service: 'netflix' as const,
  mediaId: '81234568',
  title: 'Next episode',
  pos: 0,
  playing: true,
};

test('a solo title confirmed by a late join never replaces a newer destination', async () => {
  const mediaId = otherTitle.mediaId;
  const next = { ...room, rev: room.rev + 1, timeline: { ...room.timeline, mediaId } };
  const solo = { ...follow, alone: true, line: next.timeline };
  const newer = '81234569';
  for (const page of ['browse', 'pending', 'another title']) {
    const h = harness();
    await h.tab.follow(room, follow);
    h.tab.chose(otherTitle);
    const browse = 'https://www.netflix.com/browse';
    const url = page === 'browse' ? browse : shared.SERVICES.netflix.watchUrl(newer);
    h.io.get = async (id) =>
      page === 'pending' ? { id, url: movie, pendingUrl: browse } : { id, url };
    if (page === 'another title') h.tab.chose({ ...otherTitle, mediaId: newer });
    h.tab.rejoined(next);
    h.messages.length = 0;
    await h.tab.follow(room, follow);
    assert.deepEqual(h.messages, [], 'a stale page load cannot deliver the previous episode');
    await h.tab.follow(next, solo, true);
    await h.tab.follow(next, solo);
    await h.tab.follow(next, solo);
    assert.deepEqual(h.navigations, [], page);
    assert.deepEqual(
      h.messages.map((m) => (m.data as Follow).resumeControlSeq),
      [0, undefined],
    );
  }
});

test('solo recovery expires if control changes before the first follow', async () => {
  const h = harness();
  const solo = { ...follow, alone: true };
  await h.tab.follow(room, solo);
  h.tab.chose(otherTitle);
  const url = shared.SERVICES.netflix.watchUrl(otherTitle.mediaId);
  h.io.get = async (id) => ({ id, url });
  h.tab.rejoined(room);
  h.messages.length = 0;
  await h.tab.follow({ ...room, rev: room.rev + 1, controlSeq: 2 }, solo);
  assert.deepEqual(h.navigations, [movie]);
  assert.ok(h.messages.every((m) => (m.data as Follow).resumeControlSeq === undefined));
});

test('an episode waiting to be offered gives way to a guest or a lost remote', async () => {
  for (const change of ['guest', 'control', 'left', 'none']) {
    const h = harness();
    await h.tab.follow(room, follow);
    h.tab.chose(otherTitle);
    const watch = shared.SERVICES.netflix.watchUrl(otherTitle.mediaId);
    const url = change === 'left' ? 'https://www.netflix.com/browse' : watch;
    h.io.get = async (id) => ({ id, url });
    h.tab.rejoined(room);
    h.messages.length = 0;
    const next = { ...room, rev: room.rev + 1 };
    const kept = change === 'none';
    const now = { ...follow, alone: kept, mayControl: change !== 'control' };
    await h.tab.follow(next, now);
    const offered = h.messages.filter((m) => 'resumeControlSeq' in (m.data as Follow));
    assert.equal(offered.length, kept ? 1 : 0, change);
    assert.equal(h.navigations.length, kept || change === 'left' ? 0 : 1, change);
  }
});

test('leaving an offline choice retires its correction before another visit', async () => {
  const h = harness();
  await h.tab.follow(room, follow);
  const url = 'https://www.netflix.com/watch/81234568';
  h.io.get = async (id) => ({ id, url });
  assert.equal(h.tab.chose(otherTitle), true);
  h.tab.rejoined();
  await h.tab.follow(room, follow);
  h.updated(7, { url: 'https://www.netflix.com/browse' });
  await flush();
  h.updated(7, { url });
  await flush();
  await h.tab.follow(room, follow, true);
  assert.deepEqual(h.navigations, []);
});

test('a page completion during or after rejoining finishes the same correction once', async () => {
  const url = 'https://www.netflix.com/watch/81234568';
  for (const overlap of [false, true]) {
    const h = harness();
    await h.tab.follow(room, follow);
    assert.equal(h.tab.chose(otherTitle), true);
    h.tab.rejoined();
    let loading = true;
    h.io.get = async (id) => ({ id, url, status: loading ? 'loading' : 'complete' });
    const join = h.tab.follow(room, follow, true);
    if (!overlap) await join;
    assert.deepEqual(h.navigations, []);
    loading = false;
    h.updated(7, { status: 'complete' });
    await join;
    await flush();
    await h.tab.follow(room, follow);
    assert.deepEqual(h.navigations, [movie]);
  }
});

test('rejoining after a choice leaves a different destination or pending navigation alone', async () => {
  const url = 'https://www.netflix.com/watch/81234568';
  for (const destination of [
    { url: 'https://www.netflix.com/browse' },
    { url: 'https://www.netflix.com/watch/81234569' },
    { url: 'https://example.com/draft' },
    { url, pendingUrl: 'https://www.netflix.com/browse' },
    { url, status: 'loading' },
  ]) {
    const h = harness();
    await h.tab.follow(room, follow);
    assert.equal(h.tab.chose(otherTitle), true);
    h.tab.rejoined();
    h.io.get = async (id) => ({ id, ...destination });
    await h.tab.follow(room, follow, true);
    await h.tab.follow(room, follow);
    assert.deepEqual(h.navigations, []);
  }
});

test('a failed rejoin correction can only retry on the interrupted title', async () => {
  const url = 'https://www.netflix.com/watch/81234568';
  for (const destination of [url, 'https://www.netflix.com/browse']) {
    const h = harness();
    await h.tab.follow(room, follow);
    h.io.get = async (id) => ({ id, url });
    h.tab.chose(otherTitle);
    h.tab.rejoined();
    h.io.navigate = async () => {
      throw new Error('tab busy');
    };
    await assert.rejects(h.tab.follow(room, follow, true), { code: 'P04' });
    h.io.navigate = async () => {};
    h.io.get = async (id) => ({ id, url: destination });
    await h.tab.follow(room, follow);
    assert.deepEqual(h.navigations, destination === url ? [movie] : []);
  }
});

test('a title change leaves an unrelated site alone and clears any player wait', async () => {
  const h = harness();
  await h.tab.follow(room, follow);
  const url = 'https://example.com/draft';
  h.io.get = async () => ({ id: 7, url });
  h.updated(7, { url });
  await flush();
  assert.equal(h.away, 1);
  const next = { ...room, rev: 2, timeline: { ...room.timeline, mediaId: '81122334' } };
  await h.tab.follow(next, { ...follow, line: next.timeline });
  assert.deepEqual(h.navigations, []);
  assert.equal(h.state.notice, 'P05');
  h.io.get = async () => ({ id: 7, url: movie });
  await h.tab.follow(next, { ...follow, line: next.timeline });
  assert.deepEqual(h.navigations, ['https://www.netflix.com/watch/81122334']);
});

test('a restored seat cannot take over an invite until an explicit return', async () => {
  const h = harness('https://watchsesh.com/join#room=ABCD2345EF');
  await h.tab.follow(room, follow, true);
  await h.tab.follow(room, follow);
  assert.deepEqual(h.navigations, []);
  assert.equal(h.state.notice, 'P05');
  await h.tab.steerBack(room, follow, 7);
  assert.deepEqual(h.navigations, [movie]);
});

test('the invite handoff cannot outlive its page or leak to the next episode', async () => {
  const draft = 'https://example.com/draft';
  const h = harness(draft);
  await h.tab.follow(room, follow, true, 7);
  assert.deepEqual(h.navigations, []);
  h.io.get = async () => ({ id: 7, url: movie });
  await h.tab.follow(room, follow);
  await h.tab.follow(room, follow, true, 7);
  h.io.get = async () => ({ id: 7, url: movie, pendingUrl: 'https://watchsesh.com/' });
  const next = { ...room, rev: 2, timeline: { ...room.timeline, mediaId: '81122334' } };
  await h.tab.follow(next, { ...follow, line: next.timeline });
  assert.deepEqual(h.navigations, []);
});

test('a tab loaded before WatchSesh was installed or updated is told apart', async () => {
  const h = harness();
  assert.equal(await h.answers(7), true);
  h.io.send = async () => {
    throw new Error('Could not establish connection. Receiving end does not exist.');
  };
  assert.equal(await h.answers(7), false);
});

const youtubeRoom = shared.viewOf(
  shared.openRoom(
    'ABCD2345EF',
    {
      service: 'youtube',
      mediaId: 'dQw4w9WgXcQ',
      title: '',
      pos: 0,
      playing: false,
      control: 'everyone',
    },
    0,
  ),
  1,
  0,
);
const youtubeFollow: Follow = { ...follow, line: youtubeRoom.timeline };

test('rejoining YouTube cannot replace a new destination while the router answers', async () => {
  const h = harness('https://www.youtube.com/watch?v=dQw4w9WgXcQ');
  await h.tab.follow(youtubeRoom, youtubeFollow);
  const mediaId = 'aqz-KE-bpKQ';
  assert.equal(h.tab.chose({ ...otherTitle, service: 'youtube', mediaId }), true);
  h.tab.rejoined();
  h.io.get = async (id) => ({ id, url: 'https://www.youtube.com/watch?v=' + mediaId });
  const route = deferred<boolean>();
  h.io.send = async (name) => (name === 'sync:navigate' ? route.promise : undefined);
  const rejoining = h.tab.follow(youtubeRoom, youtubeFollow, true);
  await flush();
  const overlap = h.tab.follow(youtubeRoom, youtubeFollow);
  await flush();
  h.io.get = async (id) => ({ id, url: 'https://www.youtube.com/feed/subscriptions' });
  route.resolve(false);
  await Promise.all([rejoining, overlap]);
  await h.tab.follow(youtubeRoom, youtubeFollow);
  assert.deepEqual(h.navigations, []);
});

test('a new YouTube title can take control during interrupted-choice recovery', async () => {
  const h = harness('https://www.youtube.com/watch?v=dQw4w9WgXcQ');
  h.state.room = youtubeRoom;
  await h.tab.follow(youtubeRoom, youtubeFollow);
  const state = { ...otherTitle, service: 'youtube' as const, mediaId: 'aqz-KE-bpKQ' };
  assert.equal(h.tab.chose(state), true);
  h.tab.rejoined();
  h.io.get = async (id) => ({ id, url: shared.SERVICES.youtube.watchUrl(state.mediaId) });
  const route = deferred<boolean>();
  h.io.send = async (name) => (name === 'sync:navigate' ? route.promise : undefined);
  const rejoining = h.tab.follow(youtubeRoom, youtubeFollow, true);
  await flush();
  state.mediaId = 'M7lc1UVf-VE';
  h.updated(7, { url: shared.SERVICES.youtube.watchUrl(state.mediaId) });
  await flush();
  assert.equal(h.tab.chose(state), true);
  route.resolve(false);
  await rejoining;
  assert.deepEqual(h.navigations, []);
});

test('following another YouTube video uses native routing to retain the call document', async () => {
  const h = harness('https://www.youtube.com/watch?v=aqz-KE-bpKQ');
  const send = h.io.send;
  h.io.send = async (name, data, target) => {
    await send(name, data, target);
    return name === 'sync:navigate';
  };
  await h.tab.follow(youtubeRoom, youtubeFollow);
  assert.deepEqual(h.navigations, []);
  assert.deepEqual(
    h.messages.map((message) => message.name),
    ['sync:navigate', 'sync:follow'],
  );
});

test('open-only native routing does not deliver a timeline before the clock is ready', async () => {
  const h = harness('https://www.youtube.com/watch?v=aqz-KE-bpKQ');
  const send = h.io.send;
  h.io.send = async (name, data, target) => {
    await send(name, data, target);
    return name === 'sync:navigate';
  };
  await h.tab.follow(youtubeRoom, youtubeFollow, true);
  assert.deepEqual(
    h.messages.map((message) => message.name),
    ['sync:navigate'],
  );
});

for (const success of [true, false]) {
  test('newer follows wait for a pending native route, success=' + success, async () => {
    const h = harness('https://www.youtube.com/watch?v=aqz-KE-bpKQ');
    const route = deferred<boolean>();
    const send = h.io.send;
    h.io.send = async (name, data, target) => {
      await send(name, data, target);
      return name === 'sync:navigate' ? route.promise : undefined;
    };
    const first = h.tab.follow(youtubeRoom, youtubeFollow);
    await flush();
    const next = { ...youtubeRoom, rev: 2, timeline: { ...youtubeRoom.timeline, seq: 2 } };
    const latest = h.tab.follow(next, { ...youtubeFollow, line: next.timeline });
    await flush();
    assert.deepEqual(
      h.messages.map((message) => message.name),
      ['sync:navigate'],
    );
    route.resolve(success);
    await Promise.all([first, latest]);
    if (success) {
      assert.equal(h.messages.length, 2);
      assert.equal((h.messages[1]!.data as Follow).line.seq, 2);
      assert.deepEqual(h.navigations, []);
    } else {
      assert.equal(h.messages.length, 1);
      assert.deepEqual(h.navigations, ['https://www.youtube.com/watch?v=dQw4w9WgXcQ']);
    }
  });
}

test('a failed native route cannot overwrite a site opened while it was pending', async () => {
  const h = harness('https://www.youtube.com/watch?v=aqz-KE-bpKQ');
  const routed = deferred<boolean>();
  h.io.send = async (name) => (name === 'sync:navigate' ? routed.promise : undefined);
  const following = h.tab.follow(youtubeRoom, youtubeFollow);
  await flush();
  h.io.get = async () => ({ id: 7, url: 'https://example.com/draft' });
  routed.resolve(false);
  await following;
  assert.deepEqual(h.navigations, []);
});

test('an unavailable native route still navigates normally', async () => {
  const h = harness('https://www.youtube.com/watch?v=aqz-KE-bpKQ');
  await h.tab.follow(youtubeRoom, youtubeFollow);
  assert.deepEqual(h.navigations, ['https://www.youtube.com/watch?v=dQw4w9WgXcQ']);
});

test('leaving during native routing cancels the pending hard navigation', async () => {
  const h = harness('https://www.youtube.com/watch?v=aqz-KE-bpKQ');
  const routed = deferred<boolean>();
  h.io.send = async (name) => (name === 'sync:navigate' ? routed.promise : undefined);
  const following = h.tab.follow(youtubeRoom, youtubeFollow);
  await flush();
  await h.tab.stop(7);
  routed.resolve(false);
  await following;
  assert.deepEqual(h.navigations, []);
});

test('a rejected video navigation reports P04 and the next follow retries it', async () => {
  const h = harness('https://watchsesh.com/');
  h.io.navigate = async () => {
    throw new Error('Tab unavailable');
  };
  await assert.rejects(h.tab.follow(room, follow, true, 7), { code: 'P04' });
  h.io.navigate = async () => {};
  await h.tab.follow(room, follow, true, 7);
  assert.deepEqual(h.navigations, [movie]);
});

test('a different service in the watch tab cannot report a title or hold the room for ads', () => {
  const video = decoder(0, true);
  const messages: string[] = [];
  const arrivals: Record<string, unknown>[] = [];
  const location = { href: 'https://www.youtube.com/watch?v=abcdefghijk' };
  let moved!: () => void;
  let read!: () => unknown;
  let deliver!: (message: { data: Follow }) => void;
  let waits: { ad(): boolean } | undefined;
  let ad = false;
  const page = loadSource(
    '../apps/extension/src/player/watch-page.ts',
    {
      'wxt/browser': {
        browser: { runtime: { connect: () => ({ onDisconnect: { addListener() {} } }) } },
      },
      '@watchsesh/shared': shared,
      '../utils/media-title': { showTitle: () => 'Another video' },
      '../messaging': {
        onMessage(name: string, fn: (input?: unknown) => unknown) {
          if (name === 'sync:read') read = fn;
          if (name === 'sync:follow') deliver = fn;
        },
        sendMessage: async (name: string, data: Record<string, unknown>) => {
          if (name === 'player:arrived') arrivals.push(data);
          messages.push(name);
        },
      },
      './player-sync': { PlayerSync },
      './seek-gesture': { isSeekGesture },
      './waits': { watchWaits: (options: typeof waits) => (waits = options) },
    },
    {
      document: { documentElement: {} },
      window: {},
      location,
      URL,
      MutationObserver: class {
        observe() {}
      },
    },
  ) as { runWatchPage(ctx: unknown, service: unknown): void };
  page.runWatchPage(
    {
      onInvalidated() {},
      addEventListener(_target: unknown, name: string, fn: () => void) {
        if (name === 'wxt:locationchange') moved = fn;
      },
      setInterval() {},
    },
    { id: 'youtube', video: () => video, ad: () => ad, controls: () => ({}) },
  );
  deliver({ data: { ...youtubeFollow, service: 'primevideo' } });
  ad = true;
  assert.equal(typeof waits, 'undefined');
  assert.deepEqual(messages, ['page:loaded']);

  ad = false;
  deliver({ data: { ...youtubeFollow, service: 'youtube' } });
  assert.ok(waits);
  assert.deepEqual(messages, ['page:loaded', 'player:arrived']);
  const solo = { ...youtubeFollow, service: 'youtube' as const, alone: true };
  deliver({ data: { ...solo, alone: false, resumeControlSeq: 7 } });
  assert.equal(messages.length, 2, 'never retry in a group');
  deliver({ data: { ...solo, resumeControlSeq: 7 } });
  deliver({ data: solo });
  assert.deepEqual(messages, ['page:loaded', 'player:arrived', 'player:arrived']);
  assert.equal(arrivals[0]!.replaySeq, undefined);
  assert.equal(arrivals[1]!.replaySeq, youtubeFollow.line.seq);
  assert.equal(arrivals[1]!.replayControlSeq, 7);
  ad = true;
  assert.equal(waits.ad(), true);

  // A retained miniplayer can still show an ad while browsing elsewhere.
  const watch = location.href;
  location.href = 'https://www.youtube.com/results?search_query=movie';
  moved();
  assert.equal(waits.ad(), false);
  ad = false;
  assert.equal(read(), null);
  location.href = watch;
  moved();
  assert.ok(read(), 'the same video remains usable without another metadata event');
  // This episode was open during admission, but no frame was readable
  // until after a guest had time to join and change the clock.
  ad = true;
  deliver({ data: { ...solo, resumeControlSeq: 8 } });
  assert.equal(arrivals.length, 2);
  ad = false;
  deliver({ data: { ...solo, alone: false, line: { ...solo.line, seq: solo.line.seq + 1 } } });
  assert.equal(arrivals.length, 3);
  assert.equal(arrivals[2]!.replaySeq, solo.line.seq);
  assert.equal(arrivals[2]!.replayControlSeq, 8);
  location.href = 'https://www.youtube.com/watch?v=aqz-KE-bpKQ';
  moved();
  assert.equal(read(), null, 'a new title still needs its own metadata');
});

test('Netflix reports an existing stop once the tab follows a Netflix room', () => {
  let check!: () => void;
  let following = false;
  let reason: shared.StreamStop | null = 'screens';
  const messages: string[] = [];
  const { netflixService } = loadSource(
    '../apps/extension/src/player/netflix.ts',
    {
      '@watchsesh/shared': shared,
      '../messaging': {
        sendMessage: async (name: string, stop: string) => messages.push(`${name} ${stop}`),
      },
      './netflix-cadmium': {},
      './netflix-stops': { readWatchPageText: () => '', classifyStreamStop: () => reason },
    },
    { URL, location: { href: movie }, document: { querySelector: () => null } },
  ) as typeof import('../apps/extension/src/player/netflix');
  const page = netflixService();
  const ctx = { setInterval: (fn: () => void) => (check = fn) };
  page.install!(ctx as never, () => following);
  check();
  assert.equal(page.stopped!(), true);
  assert.deepEqual(messages, []);
  following = true;
  check();
  check();
  assert.deepEqual(messages, ['player:stopped screens']);
  reason = null;
  check();
  assert.equal(page.stopped!(), false);
  following = false;
  reason = 'idle';
  check();
  assert.deepEqual(messages, ['player:stopped screens']);
});

function visibleDecoder() {
  return Object.assign(new EventTarget(), {
    currentTime: 0,
    readyState: 4,
    paused: false,
    muted: false,
    volume: 1,
    isConnected: true,
  });
}

test('a visibility change drops the retired decoder event', (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: 10_000 });
  const previous = visibleDecoder();
  let current = previous;
  let deliver!: (message: { data: Follow }) => void;
  const states: boolean[] = [];
  const { runWatchPage } = loadSource(
    '../apps/extension/src/player/watch-page.ts',
    {
      'wxt/browser': {
        browser: { runtime: { connect: () => ({ onDisconnect: { addListener() {} } }) } },
      },
      '@watchsesh/shared': shared,
      '../utils/media-title': { showTitle: () => '' },
      '../messaging': {
        onMessage(name: string, fn: typeof deliver) {
          if (name === 'sync:follow') deliver = fn;
        },
        async sendMessage(name: string, args: shared.Intent) {
          if (name === 'player:intent') states.push(args.playing);
        },
      },
      './player-sync': { PlayerSync },
      './seek-gesture': {},
      './waits': { watchWaits: () => () => undefined },
    },
    {
      document: { documentElement: {}, visibilityState: 'visible' },
      window: {},
      location: new URL(movie),
      URL,
      MutationObserver: class {
        observe() {}
      },
    },
  ) as typeof import('../apps/extension/src/player/watch-page');
  const ctx = { onInvalidated() {}, addEventListener() {}, setInterval() {} };
  runWatchPage(ctx as never, {
    id: 'netflix',
    video: () => current as unknown as HTMLVideoElement,
    controls: () => ({ play() {}, pause() {}, seek() {}, setRate() {} }),
  });
  const line = { ...room.timeline, rate: 1 as const, pos: 0, at: Date.now() };
  deliver({ data: { ...follow, line } });
  t.mock.timers.tick(1_000);
  current = visibleDecoder();
  current.currentTime = previous.currentTime = 1;
  previous.paused = true;
  previous.dispatchEvent(new Event('pause'));
  assert.deepEqual(states, []);
  current.paused = true;
  current.dispatchEvent(new Event('pause'));
  assert.deepEqual(states, [false]);
});
