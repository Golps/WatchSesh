import assert from 'node:assert/strict';
import { test } from 'node:test';
import { WatchSeshError } from '../packages/shared/src/index';
import * as policy from '../apps/extension/src/storage/host-policy';
import { deferred, loadRuntime } from './helpers/runtime';

const first = 'https://first.example';
const second = 'https://second.example';
const hostFile = new URL('../apps/extension/src/storage/host.ts', import.meta.url);
const stateFile = new URL('../apps/extension/src/sesh/state.ts', import.meta.url);
const chatFile = new URL('../apps/extension/src/sesh/chat-log.ts', import.meta.url);
type StorageKey = Parameters<typeof policy.scopedKey>[0];

function fixture(key: StorageKey) {
  const values = new Map<string, unknown>();
  values.set('local:watchsesh-paired-instance', { origin: first, calls: true });
  const firstKey = policy.scopedKey(key, first);
  let shouldDelay = true;
  const readStarted = deferred<void>();
  const finishRead = deferred<void>();
  const host = loadRuntime<typeof import('../apps/extension/src/storage/host')>(hostFile, {
    'wxt/browser': { browser: { permissions: { contains: async () => true } } },
    'wxt/utils/storage': {
      storage: {
        defineItem<T>(name: string, { fallback }: { fallback: T }) {
          return {
            async getValue() {
              const saved = (values.get(name) as T) ?? fallback;
              if (name === firstKey && shouldDelay) {
                shouldDelay = false;
                readStarted.resolve();
                await finishRead.promise;
              }
              return saved;
            },
            async setValue(value: T) {
              values.set(name, value);
            },
          };
        },
      },
    },
    '@watchsesh/shared': { WatchSeshError },
    './host-policy': policy,
  });
  return {
    host,
    values,
    firstKey,
    secondKey: policy.scopedKey(key, second),
    readStarted: readStarted.promise,
    finishRead: () => finishRead.resolve(),
    switchHost: () => host.changeHost(() => ({ origin: second, calls: true })),
  };
}

test('dismissing an old notice cannot overwrite the next host’s saved room', async () => {
  const f = fixture('local:sesh');
  const state = loadRuntime<typeof import('../apps/extension/src/sesh/state')>(stateFile, {
    '../storage/host': f.host,
  });
  const oldView = { ...state.emptySesh, ended: 'J09' };
  const saved = {
    ...state.emptySesh,
    link: 'reconnecting',
    membership: { code: 'QA234DEFGH', memberId: 'saved', token: 'fixture' },
    tabId: 17,
  };
  f.values.set(f.firstKey, oldView);
  f.values.set(f.secondKey, saved);

  const dismiss = state.updateSesh((view) => ({ ...view, ended: null }));
  await f.readStarted;
  const queued = state.updateSesh((view) => ({ ...view, notice: 'P05' }));
  await f.switchHost();
  f.finishRead();
  await Promise.all([dismiss, queued]);

  assert.deepEqual(await state.readSesh(), saved);
  assert.deepEqual(f.values.get(f.firstKey), oldView);
  await state.updateSesh((view) => ({ ...view, notice: 'P05' }));
  assert.deepEqual(await state.readSesh(), { ...saved, notice: 'P05' });
});

test('a delayed room activity write stays out of another host’s chat log', async () => {
  const f = fixture('local:watchsesh-chat');
  const chat = loadRuntime<typeof import('../apps/extension/src/sesh/chat-log')>(chatFile, {
    '../storage/host': f.host,
  });
  const oldLog = { code: 'QA234DEFGH', entries: [] };
  const saved = { code: 'QB234DEFGH', entries: [] };
  f.values.set(f.firstKey, oldLog);
  f.values.set(f.secondKey, saved);

  const written = chat.appendActivity(oldLog.code, ['You joined'], 1);
  await f.readStarted;
  await f.switchHost();
  f.finishRead();
  await written;

  assert.deepEqual(await chat.chatLog.getValue(), saved);
  assert.deepEqual(f.values.get(f.firstKey), oldLog);
  await chat.appendActivity(saved.code, ['You joined'], 2);
  assert.equal((await chat.chatLog.getValue()).entries[0]?.at, 2);
});
