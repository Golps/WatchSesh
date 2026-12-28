import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  memberRetirements,
  roomRetirements,
  retireSession,
  cleanRetiredCalls,
  nextRetirement,
  clearRoomKeepingRetirements,
} from '../apps/server/src/call-retirement';

const env = { REALTIME_SFU_APP_ID: 'test-app', REALTIME_SFU_APP_TOKEN: 'test-secret' };
function memory() {
  const values = new Map<string, any>();
  const storage: any = {
    get: async (key: string) => values.get(key),
    put: async (key: string | Record<string, unknown>, value?: unknown) => {
      if (typeof key === 'string') values.set(key, value);
      else for (const [k, v] of Object.entries(key)) values.set(k, v);
    },
    list: async ({ prefix = '' } = {}) =>
      new Map([...values].filter(([key]) => key.startsWith(prefix))),
    delete: async (keys: string | string[]) => {
      for (const key of typeof keys === 'string' ? [keys] : keys) values.delete(key);
    },
    transaction: async (fn: (value: DurableObjectStorage) => Promise<unknown>) => fn(storage),
  };
  return { values, storage: storage as DurableObjectStorage };
}

test('retirement closes a removed member’s publications and subscriptions, not another member’s', async (t) => {
  const { values, storage } = memory();
  values.set('call-session:a', 'removed');
  values.set('call-session:b', 'other');
  const pending = await memberRetirements(storage, new Set(['removed']), 0);
  await storage.put(pending);
  const bodies: unknown[] = [];
  t.mock.method(globalThis, 'fetch', async (_url, init) => {
    if (init?.method !== 'PUT')
      return Response.json({
        tracks: [
          { mid: '0', status: 'active', location: 'local' },
          { mid: '1', status: 'active', location: 'remote' },
          { mid: '2', status: 'inactive' },
        ],
      });
    bodies.push(JSON.parse(String(init.body)));
    return Response.json({ tracks: [{ mid: '0' }, { mid: '1' }] });
  });
  assert.equal(await cleanRetiredCalls(storage, env, 1), null);
  assert.deepEqual(bodies, [{ tracks: [{ mid: '0' }, { mid: '1' }], force: true }]);
  assert.equal(values.has('call-session:a'), false);
  assert.equal(values.get('call-session:b'), 'other');
});

test('provider failures keep durable cleanup with backoff even after the room closes', async (t) => {
  const { values, storage } = memory();
  values.set('saved-room', { private: 'room' });
  await retireSession(storage, 'pending', 0);
  t.mock.method(globalThis, 'fetch', async () => new Response(null, { status: 503 }));
  const next = await cleanRetiredCalls(storage, env, 1);
  assert.ok(next && next > Date.now());
  await clearRoomKeepingRetirements(storage);
  assert.equal(values.has('saved-room'), false);
  assert.equal(await nextRetirement(storage), next);
});

test('a late allocation cannot be erased by an earlier in-flight cleanup', async (t) => {
  const { storage } = memory();
  await retireSession(storage, 'late', 0);
  let entered!: () => void;
  const started = new Promise<void>((resolve) => (entered = resolve));
  let release!: (response: Response) => void;
  t.mock.method(globalThis, 'fetch', async (_url, init) => {
    if (init?.method !== 'PUT') return Response.json({ tracks: [{ mid: '0', status: 'active' }] });
    entered();
    return new Promise<Response>((resolve) => (release = resolve));
  });
  const cleanup = cleanRetiredCalls(storage, env, 1);
  await started;
  await retireSession(storage, 'late', Date.now());
  release(Response.json({ tracks: [{ mid: '0' }] }));
  await cleanup;
  assert.notEqual(await nextRetirement(storage), null);
});

test('shutdown retires unadvertised allocations without resetting pending cleanup backoff', async () => {
  const { values, storage } = memory();
  values.set('call-session:unadvertised', 'viewer');
  values.set('call-session:already-pending', 'viewer');
  const previous = { at: 50_000, attempts: 4, generation: 'prior' };
  values.set('retired-call:already-pending', previous);
  const pending = await roomRetirements(storage, 10);
  assert.deepEqual(Object.keys(pending), ['retired-call:unadvertised']);
  await storage.put(pending);
  assert.equal(values.get('retired-call:already-pending'), previous);
  assert.equal(await nextRetirement(storage), 10);
  await clearRoomKeepingRetirements(storage);
  assert.ok(
    values.has('retired-call:unadvertised'),
    'Room closure must retain unadvertised-session cleanup',
  );
});
