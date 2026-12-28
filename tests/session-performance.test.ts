import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';
import ts from 'typescript';

// Run a full minute of timer callbacks without a browser, device or wall-clock delay.
function fixture(file: string, globals: object, imports: Record<string, unknown>) {
  const path = new URL('../apps/extension/src/' + file, import.meta.url);
  const { outputText } = ts.transpileModule(readFileSync(path, 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  });
  const api: Record<string, any> = {};
  vm.runInNewContext(outputText, {
    ...globals,
    exports: api,
    require(id: string) {
      assert.ok(Object.hasOwn(imports, id), id);
      return imports[id];
    },
  });
  return api;
}

test('the voice meter reuses one sample buffer and sleeps without tracks', () => {
  const buffers = new Set<Float32Array>();
  const timers = new Set<() => void>();
  let now = 0;
  let level = 0;
  const api = fixture(
    'call/speaking.ts',
    {
      performance: { now: () => now },
      MediaStream: class {
        constructor(private tracks: unknown[]) {}
        getTracks() {
          return this.tracks;
        }
      },
      AudioContext: class {
        async resume() {}
        async close() {}
        createMediaStreamSource(stream: MediaStream) {
          assert.equal(stream.getTracks().length, 1);
          return { connect() {}, disconnect() {} };
        }
        createAnalyser() {
          return {
            getFloatTimeDomainData(data: Float32Array) {
              buffers.add(data);
              data.fill(level);
            },
          };
        }
      },
      setInterval(fn: () => void, delay: number) {
        assert.equal(delay, 50);
        timers.add(fn);
        return fn;
      },
      clearInterval: (fn: () => void) => timers.delete(fn),
    },
    { 'svelte/reactivity': { SvelteSet: Set } },
  );
  const meter = new api['SpeakingMeter']();
  meter.watch('alex', {});
  meter.watch('sam', {});
  assert.equal(timers.size, 1);
  for (; now < 60_000; now += 50) {
    level = now === 500 ? 0.1 : 0;
    for (const tick of timers) tick();
    assert.equal(meter.active.has('alex'), now >= 500 && now < 800);
  }
  assert.equal(buffers.size, 1);
  meter.unwatch('alex');
  assert.equal(timers.size, 1);
  meter.unwatch('sam');
  assert.equal(timers.size, 0);
  meter.watch('alex', {});
  assert.equal(timers.size, 1);
  meter.stop();
  assert.equal(timers.size, 0);
});

test('arrival checks skip unchanged HTML5 titles but keep readiness and ad guards', () => {
  const video = Object.assign(new EventTarget(), {
    isConnected: true,
    readyState: 4,
    currentTime: 0,
    paused: true,
  });
  const handlers = new Map<string, (message: unknown) => void>();
  const arrived: string[] = [];
  let media = 'first';
  let checks = 0;
  let ad = false;
  let readySamples = 0;
  let decoderChanges = 0;
  let tick!: () => void;
  const api = fixture(
    'player/watch-page.ts',
    {
      URL,
      location: { href: 'https://player.test/' },
      document: { title: '', documentElement: {} },
      window: {},
      MutationObserver: class {
        observe() {}
      },
    },
    {
      '@watchsesh/shared': { SERVICES: { hulu: { mediaIn: () => media } } },
      'wxt/browser': {
        browser: { runtime: { connect: () => ({ onDisconnect: { addListener() {} } }) } },
      },
      '../messaging': {
        onMessage: (key: string, fn: (message: unknown) => void) => handlers.set(key, fn),
        sendMessage: async (key: string, value: { mediaId: string }) => {
          if (key === 'player:arrived') arrived.push(value.mediaId);
        },
      },
      '../utils/media-title': { showTitle: () => '' },
      './player-sync': {
        PlayerSync: class {
          follow() {}
          decoderChanged() {
            decoderChanges++;
          }
          tick() {}
        },
      },
      './waits': { watchWaits() {} },
      './seek-gesture': {},
    },
  );
  const page = {
    addEventListener() {},
    onInvalidated() {},
    setInterval(fn: () => void, delay: number) {
      if (delay === 250) tick = fn;
    },
  };
  const service = {
    id: 'hulu',
    video: () => video,
    controls() {},
    ad() {
      checks++;
      return ad;
    },
  };
  api['runWatchPage'](page, service);
  for (let i = 0; i < 240; i++) tick();
  assert.equal(checks, 0);
  handlers.get('sync:follow')!({ data: { line: { mediaId: media } } });
  // One readiness check per tick from notePlayed, none from checkArrival.
  for (let i = 0; i < 240; i++) tick();
  assert.equal(checks, 240);
  media = 'next';
  tick();
  assert.equal(arrived.length, 0);
  ad = true;
  video.dispatchEvent(new Event('durationchange'));
  assert.equal(decoderChanges, 0);
  video.dispatchEvent(new Event('loadedmetadata'));
  assert.equal(decoderChanges, 1);
  assert.equal(arrived.length, 0);
  ad = false;
  tick();
  tick();
  assert.deepEqual(arrived, ['next']);

  api['runWatchPage'](page, {
    ...service,
    ready() {
      readySamples++;
      return false;
    },
  });
  const before = readySamples;
  tick();
  assert.equal(readySamples, before + 1);
});
