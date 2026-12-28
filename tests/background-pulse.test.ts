import assert from 'node:assert/strict';
import test, { type TestContext } from 'node:test';
import { servicePage } from '../packages/shared/src/services';
import { deferred, flush, loadRuntime } from './helpers/runtime';

const idle = { membership: null };
const joined = { membership: { code: 'QA234DEFGH' }, link: 'reconnecting' };
type State = typeof idle | typeof joined;

function start(
  t: TestContext,
  readSesh: () => Promise<State>,
  beforeAlarm?: (op: 'get' | 'create' | 'clear') => Promise<void> | void,
) {
  t.mock.timers.enable({ apis: ['setInterval', 'setTimeout'] });
  let changed!: (state: State) => void;
  let switched!: () => void;
  let wake!: (alarm: { name: string }) => void;
  let installed!: (event: { reason: string }) => Promise<void>;
  const tabs = {
    url: '',
    pendingUrl: '',
    status: 'complete',
    scheme: 'chrome-extension',
    reloads: [] as number[],
    activity: 0,
    async get() {
      return { url: this.url, pendingUrl: this.pendingUrl, status: this.status };
    },
    async reload(id: number) {
      this.reloads.push(id);
    },
  };
  const calls = { pulses: 0, resumes: 0, plans: 0, alarm: false };
  const browser = {
    tabs,
    runtime: {
      getURL: (path: string) => `${tabs.scheme}://extension${path}`,
      onInstalled: { addListener: (listener: typeof installed) => (installed = listener) },
      onConnect: { addListener() {} },
    },
    alarms: {
      onAlarm: { addListener: (listener: typeof wake) => (wake = listener) },
      async get() {
        calls.plans++;
        await beforeAlarm?.('get');
        return calls.alarm;
      },
      async create() {
        await beforeAlarm?.('create');
        calls.alarm = true;
      },
      async clear() {
        await beforeAlarm?.('clear');
        calls.alarm = false;
      },
    },
  };
  class Sesh {
    tab = { listen() {} };
    async resume() {
      calls.resumes++;
    }
    async pulse() {
      calls.pulses++;
    }
  }
  loadRuntime(new URL('../apps/extension/src/entrypoints/background.ts', import.meta.url), {
    'wxt/browser': { browser },
    'wxt/utils/define-background': { defineBackground: (init: () => void) => init() },
    '@watchsesh/shared': { servicePage },
    '../messaging': { onMessage() {} },
    '../storage/host': {
      onHostChange: (listener: typeof switched) => (switched = listener),
      async removeRetiredSettings() {},
    },
    '../storage/pairing': { configurePairing() {} },
    '../sesh/chat-log': {
      async appendActivity() {
        tabs.activity++;
      },
    },
    '../sesh/sesh': { Sesh },
    '../sesh/watch-tab': {},
    '../sesh/state': {
      readSesh,
      seshState: { watch: (listener: typeof changed) => (changed = listener) },
    },
    '../storage/overlay': {},
    '../storage/settings': {},
  });
  return { calls, changed, switched, wake, tabs, installed };
}

test('only a saved seat keeps the background pulsing, including while reconnecting', async (t) => {
  const { calls, changed, wake } = start(t, async () => idle);
  await flush();
  t.mock.timers.tick(3_600_000);
  assert.deepEqual(calls, { pulses: 0, resumes: 1, plans: 1, alarm: false });

  changed(joined);
  await flush();
  t.mock.timers.tick(9_999);
  // Playback and connection updates must not restart the interval.
  for (let i = 0; i < 100; i++) changed({ ...joined, link: 'live' });
  t.mock.timers.tick(1);
  await flush();
  assert.deepEqual(calls, { pulses: 1, resumes: 1, plans: 2, alarm: true });
  wake({ name: 'sesh-pulse' });
  t.mock.timers.tick(10_000);
  assert.equal(calls.pulses, 3);

  changed(idle);
  await flush();
  wake({ name: 'sesh-pulse' }); // A late alarm after leaving is harmless.
  t.mock.timers.tick(3_600_000);
  assert.equal(calls.pulses, 3);
  assert.equal(calls.alarm, false);
});

for (const failure of ['get', 'create'] as const) {
  test(`a live seat recovers its backup alarm after ${failure} fails`, async (t) => {
    let reads = 0;
    let failures = 0;
    const read = async () => {
      reads++;
      return { ...joined, link: 'live' };
    };
    const { calls } = start(t, read, (op) => {
      if (op === failure && failures++ < 2) throw new Error('alarm API temporarily unavailable');
    });
    await flush();
    assert.deepEqual(calls, { pulses: 0, resumes: 1, plans: 1, alarm: false });
    for (let n = 0; n < 3; n++) {
      t.mock.timers.tick(10_000);
      await flush();
    }
    assert.deepEqual(calls, { pulses: 3, resumes: 1, plans: 3, alarm: true });
    assert.equal(reads, 3, 'heartbeats stop rereading storage once the alarm is set');
  });
}

test('leaving during a retry cannot rearm the pulse alarm', async (t) => {
  const pendingRead = deferred<State>();
  let reads = 0;
  const { calls, changed } = start(
    t,
    async () => (++reads === 1 ? joined : pendingRead.promise),
    (op) => {
      if (op === 'create') throw new Error('alarm API temporarily unavailable');
    },
  );
  await flush();
  t.mock.timers.tick(10_000);
  await flush();
  assert.equal(reads, 2);
  changed(idle);
  pendingRead.resolve(joined);
  await flush();
  t.mock.timers.tick(60_000);
  assert.deepEqual(calls, { pulses: 1, resumes: 1, plans: 2, alarm: false });
});

test('a stale startup read cannot revive a seat after a quick join and leave', async (t) => {
  const startup = deferred<State>();
  const { calls, changed } = start(t, () => startup.promise);
  changed(joined);
  changed(idle);
  startup.resolve(joined);
  await flush();
  t.mock.timers.tick(10_000);
  assert.equal(calls.pulses, 0);
  assert.equal(calls.alarm, false);
});

test('re-read a saved seat on host activation and recover from a failed startup read', async (t) => {
  let state: State = joined;
  let reads = 0;
  const { calls, switched } = start(t, async () => {
    if (++reads === 1) throw new Error('storage unavailable');
    return state;
  });
  await flush();
  t.mock.timers.tick(10_000);
  await flush();
  t.mock.timers.tick(10_000);
  assert.equal(calls.pulses, 1);
  assert.equal(calls.alarm, true);
  state = idle;
  switched();
  await flush();
  t.mock.timers.tick(10_000);
  assert.equal(calls.pulses, 1);
  assert.equal(calls.alarm, false);
  state = joined;
  switched();
  await flush();
  t.mock.timers.tick(10_000);
  assert.equal(calls.pulses, 2);
});

test('an extension update only reloads a tab still on its room service', async (t) => {
  const { installed, tabs } = start(t, async () => ({
    ...joined,
    tabId: 7,
    room: { service: 'netflix', timeline: { mediaId: '81234567' } },
  }));
  for (const url of [
    'https://example.com/draft',
    'https://www.youtube.com/watch?v=abcdefghijk',
    'https://www.netflix.com/account',
    'https://www.netflix.com/watch/80000001',
  ]) {
    tabs.url = url;
    await installed({ reason: 'update' });
  }
  tabs.url = 'https://www.netflix.com/watch/81234567';
  tabs.pendingUrl = 'https://example.com/draft';
  await installed({ reason: 'update' });
  assert.deepEqual(tabs.reloads, []);
  assert.equal(tabs.activity, 0);
  tabs.pendingUrl = '';
  await installed({ reason: 'update' });
  assert.deepEqual(tabs.reloads, [7]);
  assert.equal(tabs.activity, 1);
  tabs.reload = async () => {
    throw new Error('tab closed');
  };
  await installed({ reason: 'update' });
  assert.equal(tabs.activity, 1);
});

test('an extension update preserves loading tabs with an unknown destination', async (t) => {
  const { installed, tabs } = start(t, async () => ({
    ...joined,
    tabId: 7,
    room: { service: 'netflix', timeline: { mediaId: '81234567' } },
  }));
  tabs.url = 'https://www.netflix.com/watch/81234567';
  tabs.status = 'loading';
  for (const scheme of ['moz-extension', 'safari-web-extension']) {
    tabs.scheme = scheme;
    await installed({ reason: 'update' });
  }
  assert.deepEqual(tabs.reloads, []);
  assert.equal(tabs.activity, 0);
  tabs.status = 'complete';
  await installed({ reason: 'update' });
  assert.deepEqual(tabs.reloads, [7]);
});
