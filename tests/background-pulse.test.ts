import assert from 'node:assert/strict';
import test, { type TestContext } from 'node:test';
import { deferred, flush, loadRuntime } from './helpers/runtime';

const idle = { membership: null };
const joined = { membership: { code: 'QA234DEFGH' }, link: 'reconnecting' };
type State = typeof idle | typeof joined;

function start(t: TestContext, readSesh: () => Promise<State>) {
  t.mock.timers.enable({ apis: ['setInterval', 'setTimeout'] });
  let changed!: (state: State) => void;
  let switched!: () => void;
  let wake!: (alarm: { name: string }) => void;
  const calls = { pulses: 0, resumes: 0, plans: 0, alarm: false };
  const browser = {
    runtime: { onInstalled: { addListener() {} }, onConnect: { addListener() {} } },
    alarms: {
      onAlarm: { addListener: (listener: typeof wake) => (wake = listener) },
      async get() {
        calls.plans++;
        return calls.alarm;
      },
      async create() {
        calls.alarm = true;
      },
      async clear() {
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
    '@watchsesh/shared': {},
    '../messaging': { onMessage() {} },
    '../storage/host': { onHostChange: (listener: typeof switched) => (switched = listener) },
    '../storage/pairing': { configurePairing() {} },
    '../sesh/chat-log': {},
    '../sesh/sesh': { Sesh },
    '../sesh/watch-tab': {},
    '../sesh/state': {
      readSesh,
      seshState: { watch: (listener: typeof changed) => (changed = listener) },
    },
    '../storage/overlay': {},
    '../storage/settings': {},
  });
  return { calls, changed, switched, wake };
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
